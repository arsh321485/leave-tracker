import {
  AuditAction,
  EmployeeStatus,
  LeaveDuration,
  LeaveRequestStatus,
  Prisma,
} from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { writeAuditLog } from "@/lib/audit";
import { calculateLeaveDays } from "@/lib/leave/working-days";
import { remainingBalance } from "@/lib/utils";
import { leaveDateWindowError } from "@/lib/leave/date-rules";
import { isUnlimitedLeaveCode } from "@/lib/leave/constants";
import {
  isHalfDayDuration,
  leaveSlotsConflict,
  normalizeLeaveDuration,
} from "@/lib/leave/duration";
import {
  parseBalanceSplit,
  type BalanceSplitPart,
} from "@/lib/leave/pool";

export class LeaveValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LeaveValidationError";
  }
}

async function applyPendingSplit(
  tx: Prisma.TransactionClient,
  employeeId: string,
  year: number,
  split: BalanceSplitPart[],
  direction: "increment" | "decrement"
) {
  for (const part of split) {
    const bal = await tx.leaveBalance.findUnique({
      where: {
        employeeId_leaveTypeId_year: {
          employeeId,
          leaveTypeId: part.leaveTypeId,
          year,
        },
      },
    });
    if (!bal) {
      if (direction === "decrement") continue;
      await tx.leaveBalance.create({
        data: {
          employeeId,
          leaveTypeId: part.leaveTypeId,
          year,
          allocated: 0,
          used: 0,
          pending: part.days,
          carryForward: 0,
        },
      });
      continue;
    }
    if (direction === "increment") {
      await tx.leaveBalance.update({
        where: { id: bal.id },
        data: { pending: { increment: part.days } },
      });
    } else {
      await tx.leaveBalance.update({
        where: { id: bal.id },
        data: { pending: Math.max(0, bal.pending - part.days) },
      });
    }
  }
}

async function applyUsedFromSplit(
  tx: Prisma.TransactionClient,
  employeeId: string,
  year: number,
  split: BalanceSplitPart[],
  mode: "approve" | "unapprove"
) {
  for (const part of split) {
    const bal = await tx.leaveBalance.findUnique({
      where: {
        employeeId_leaveTypeId_year: {
          employeeId,
          leaveTypeId: part.leaveTypeId,
          year,
        },
      },
    });
    if (!bal) continue;
    if (mode === "approve") {
      await tx.leaveBalance.update({
        where: { id: bal.id },
        data: {
          pending: Math.max(0, bal.pending - part.days),
          used: { increment: part.days },
        },
      });
    } else {
      await tx.leaveBalance.update({
        where: { id: bal.id },
        data: { used: Math.max(0, bal.used - part.days) },
      });
    }
  }
}

export async function validateLeaveRequest(input: {
  employeeId: string;
  leaveTypeId: string;
  startDate: string | Date;
  endDate: string | Date;
  duration: LeaveDuration;
  reason: string;
  excludeRequestId?: string;
}) {
  const employee = await prisma.employee.findUnique({
    where: { id: input.employeeId },
    include: { manager: true },
  });
  if (!employee) throw new LeaveValidationError("Employee does not exist.");
  if (employee.status !== EmployeeStatus.ACTIVE) {
    throw new LeaveValidationError("Employee is not active.");
  }
  if (!employee.managerId) {
    throw new LeaveValidationError("Employee does not have a valid manager assigned.");
  }

  if (!input.startDate || !input.endDate) {
    throw new LeaveValidationError("Start date and end date are required.");
  }

  const dateErr = leaveDateWindowError(input.startDate, input.endDate);
  if (dateErr) throw new LeaveValidationError(dateErr);

  const start = new Date(
    typeof input.startDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input.startDate)
      ? `${input.startDate}T00:00:00.000Z`
      : input.startDate
  );
  const end = new Date(
    typeof input.endDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input.endDate)
      ? `${input.endDate}T00:00:00.000Z`
      : input.endDate
  );
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    throw new LeaveValidationError("Invalid start or end date.");
  }
  if (start > end) {
    throw new LeaveValidationError("Start date must be on or before end date.");
  }

  const leaveType = await prisma.leaveType.findUnique({
    where: { id: input.leaveTypeId },
    include: { policy: true },
  });
  if (!leaveType || !leaveType.isActive) {
    throw new LeaveValidationError("Leave type does not exist or is inactive.");
  }
  if (leaveType.code === "HALF_DAY") {
    throw new LeaveValidationError(
      "Half Day is no longer a leave type. Choose Casual, Sick, or Unpaid and select First Half or Second Half."
    );
  }

  const duration = normalizeLeaveDuration(input.duration);

  if (isHalfDayDuration(duration)) {
    if (start.toISOString().slice(0, 10) !== end.toISOString().slice(0, 10)) {
      throw new LeaveValidationError(
        "Half-day leave must be for a single day. Set From and To to the same date."
      );
    }
    if (leaveType.policy && leaveType.policy.allowHalfDay === false) {
      throw new LeaveValidationError(`Half-day is not allowed for ${leaveType.name}.`);
    }
  }

  if (!input.reason?.trim()) {
    throw new LeaveValidationError("Reason is required.");
  }

  const days = await calculateLeaveDays(start, end, duration);
  if (days <= 0) {
    throw new LeaveValidationError(
      "Requested period has no working days (weekends/holidays only)."
    );
  }

  if (leaveType.policy?.maxConsecutiveDays && days > leaveType.policy.maxConsecutiveDays) {
    throw new LeaveValidationError(
      `Maximum consecutive days for ${leaveType.name} is ${leaveType.policy.maxConsecutiveDays}.`
    );
  }

  const conflicting = await prisma.leaveRequest.findMany({
    where: {
      employeeId: input.employeeId,
      status: { in: [LeaveRequestStatus.PENDING, LeaveRequestStatus.APPROVED] },
      ...(input.excludeRequestId ? { id: { not: input.excludeRequestId } } : {}),
    },
  });

  for (const c of conflicting) {
    if (
      leaveSlotsConflict(
        { start, end, duration },
        { start: c.startDate, end: c.endDate, duration: c.duration }
      )
    ) {
      throw new LeaveValidationError(
        `Leave overlaps with an existing ${c.status.toLowerCase()} request (${c.startDate.toISOString().slice(0, 10)} to ${c.endDate.toISOString().slice(0, 10)}).`
      );
    }
  }

  const year = start.getUTCFullYear();
  const unlimited = isUnlimitedLeaveCode(leaveType.code);

  if (unlimited) {
    return {
      employee,
      leaveType,
      days,
      balance: null as null,
      year,
      monthly: false as const,
      balanceSplit: null as BalanceSplitPart[] | null,
      duration,
    };
  }

  let balance = await prisma.leaveBalance.findUnique({
    where: {
      employeeId_leaveTypeId_year: {
        employeeId: input.employeeId,
        leaveTypeId: leaveType.id,
        year,
      },
    },
  });

  if (!balance) {
    const allocated = leaveType.policy?.annualAllocation ?? 0;
    balance = await prisma.leaveBalance.create({
      data: {
        employeeId: input.employeeId,
        leaveTypeId: leaveType.id,
        year,
        allocated,
        used: 0,
        pending: 0,
        carryForward: 0,
      },
    });
  }

  const remaining = remainingBalance(balance);
  if (days > remaining) {
    throw new LeaveValidationError(
      `You have only ${remaining} ${leaveType.name} day(s) left, but you requested ${days}.`
    );
  }

  return {
    employee,
    leaveType,
    days,
    balance,
    year,
    monthly: false as const,
    balanceSplit: null as BalanceSplitPart[] | null,
    duration,
  };
}

export async function createLeaveRequest(input: {
  employeeId: string;
  leaveTypeId: string;
  startDate: string | Date;
  endDate: string | Date;
  duration: LeaveDuration;
  reason: string;
  actorId?: string | null;
  actorLabel?: string | null;
}) {
  const validated = await validateLeaveRequest(input);

  const request = await prisma.$transaction(async (tx) => {
    const created = await tx.leaveRequest.create({
      data: {
        employeeId: input.employeeId,
        leaveTypeId: validated.leaveType!.id,
        startDate: new Date(
          typeof input.startDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input.startDate)
            ? `${input.startDate}T00:00:00.000Z`
            : input.startDate
        ),
        endDate: new Date(
          typeof input.endDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input.endDate)
            ? `${input.endDate}T00:00:00.000Z`
            : input.endDate
        ),
        duration: validated.duration ?? input.duration,
        days: validated.days,
        reason: input.reason.trim(),
        status: LeaveRequestStatus.PENDING,
        balanceSplit: validated.balanceSplit
          ? (validated.balanceSplit as unknown as Prisma.InputJsonValue)
          : Prisma.JsonNull,
      },
      include: {
        employee: { include: { manager: true } },
        leaveType: true,
      },
    });

    if (validated.balanceSplit?.length) {
      await applyPendingSplit(
        tx,
        input.employeeId,
        validated.year,
        validated.balanceSplit,
        "increment"
      );
      await writeAuditLog(
        {
          actorId: input.actorId,
          actorLabel: input.actorLabel,
          action: AuditAction.BALANCE_UPDATED,
          objectType: "LeaveBalance",
          metadata: {
            pendingSplit: validated.balanceSplit,
          },
        },
        tx
      );
    } else if (validated.balance) {
      await tx.leaveBalance.update({
        where: { id: validated.balance.id },
        data: { pending: { increment: validated.days } },
      });

      await writeAuditLog(
        {
          actorId: input.actorId,
          actorLabel: input.actorLabel,
          action: AuditAction.BALANCE_UPDATED,
          objectType: "LeaveBalance",
          objectId: validated.balance.id,
          metadata: { pendingIncrement: validated.days },
        },
        tx
      );
    }

    await writeAuditLog(
      {
        actorId: input.actorId,
        actorLabel: input.actorLabel,
        action: AuditAction.LEAVE_CREATED,
        objectType: "LeaveRequest",
        objectId: created.id,
        newValue: {
          status: created.status,
          days: created.days,
          leaveTypeId: created.leaveTypeId,
          balanceSplit: validated.balanceSplit,
        },
      },
      tx
    );

    return created;
  });

  return request;
}

export async function approveLeaveRequest(input: {
  requestId: string;
  approverEmployeeId?: string | null;
  actorId?: string | null;
  actorLabel?: string | null;
  asAdmin?: boolean;
}) {
  return prisma.$transaction(async (tx) => {
    const request = await tx.leaveRequest.findUnique({
      where: { id: input.requestId },
      include: {
        employee: { include: { manager: true } },
        leaveType: true,
      },
    });
    if (!request) throw new LeaveValidationError("Leave request not found.");
    if (request.status !== LeaveRequestStatus.PENDING) {
      throw new LeaveValidationError("Leave request is no longer pending.");
    }
    if (
      !input.asAdmin &&
      (!input.approverEmployeeId ||
        request.employee.managerId !== input.approverEmployeeId)
    ) {
      throw new LeaveValidationError("You are not authorized to approve this request.");
    }

    const leaveTypeWithPolicy = await tx.leaveType.findUnique({
      where: { id: request.leaveTypeId },
      include: { policy: true },
    });
    const isMonthly = leaveTypeWithPolicy?.policy?.monthlyQuota != null;
    const split = parseBalanceSplit(request.balanceSplit);

    const year = request.startDate.getUTCFullYear();
    let balance = isMonthly || split
      ? null
      : await tx.leaveBalance.findUnique({
          where: {
            employeeId_leaveTypeId_year: {
              employeeId: request.employeeId,
              leaveTypeId: request.leaveTypeId,
              year,
            },
          },
        });

    if (!isMonthly && !split && !balance) {
      balance = await tx.leaveBalance.create({
        data: {
          employeeId: request.employeeId,
          leaveTypeId: request.leaveTypeId,
          year,
          allocated: leaveTypeWithPolicy?.policy?.annualAllocation ?? 0,
          used: 0,
          pending: request.days,
          carryForward: 0,
        },
      });
    }

    const updated = await tx.leaveRequest.update({
      where: { id: request.id },
      data: {
        status: LeaveRequestStatus.APPROVED,
        approvedById: input.approverEmployeeId || null,
        approvedAt: new Date(),
      },
      include: {
        employee: true,
        leaveType: true,
        approvedBy: true,
      },
    });

    if (split?.length) {
      await applyUsedFromSplit(tx, request.employeeId, year, split, "approve");
    } else if (balance) {
      const newPending = Math.max(0, balance.pending - request.days);
      await tx.leaveBalance.update({
        where: { id: balance.id },
        data: {
          pending: newPending,
          used: { increment: request.days },
        },
      });
    }

    await writeAuditLog(
      {
        actorId: input.actorId,
        actorLabel: input.actorLabel,
        action: AuditAction.LEAVE_APPROVED,
        objectType: "LeaveRequest",
        objectId: request.id,
        oldValue: { status: "PENDING" },
        newValue: { status: "APPROVED" },
      },
      tx
    );

    return { request: updated, balanceId: balance?.id ?? null };
  });
}

export async function rejectLeaveRequest(input: {
  requestId: string;
  rejectorEmployeeId?: string | null;
  reason: string;
  actorId?: string | null;
  actorLabel?: string | null;
  asAdmin?: boolean;
}) {
  if (!input.reason?.trim()) {
    throw new LeaveValidationError("Rejection reason is required.");
  }

  return prisma.$transaction(async (tx) => {
    const request = await tx.leaveRequest.findUnique({
      where: { id: input.requestId },
      include: { employee: true, leaveType: true },
    });
    if (!request) throw new LeaveValidationError("Leave request not found.");
    if (request.status !== LeaveRequestStatus.PENDING) {
      throw new LeaveValidationError("Leave request is no longer pending.");
    }
    if (
      !input.asAdmin &&
      (!input.rejectorEmployeeId ||
        request.employee.managerId !== input.rejectorEmployeeId)
    ) {
      throw new LeaveValidationError("You are not authorized to reject this request.");
    }

    const year = request.startDate.getUTCFullYear();
    const split = parseBalanceSplit(request.balanceSplit);
    const balance = split
      ? null
      : await tx.leaveBalance.findUnique({
          where: {
            employeeId_leaveTypeId_year: {
              employeeId: request.employeeId,
              leaveTypeId: request.leaveTypeId,
              year,
            },
          },
        });

    const updated = await tx.leaveRequest.update({
      where: { id: request.id },
      data: {
        status: LeaveRequestStatus.REJECTED,
        rejectedById: input.rejectorEmployeeId || null,
        rejectedAt: new Date(),
        rejectionReason: input.reason.trim(),
      },
      include: {
        employee: true,
        leaveType: true,
        rejectedBy: true,
      },
    });

    if (split?.length) {
      await applyPendingSplit(tx, request.employeeId, year, split, "decrement");
    } else if (balance) {
      await tx.leaveBalance.update({
        where: { id: balance.id },
        data: { pending: { decrement: request.days } },
      });
    }

    await writeAuditLog(
      {
        actorId: input.actorId,
        actorLabel: input.actorLabel,
        action: AuditAction.LEAVE_REJECTED,
        objectType: "LeaveRequest",
        objectId: request.id,
        oldValue: { status: "PENDING" },
        newValue: { status: "REJECTED", rejectionReason: input.reason.trim() },
      },
      tx
    );

    return { request: updated };
  });
}

export async function cancelLeaveRequest(input: {
  requestId: string;
  actorEmployeeId?: string | null;
  actorId?: string | null;
  actorLabel?: string | null;
  asAdmin?: boolean;
}) {
  return prisma.$transaction(async (tx) => {
    const request = await tx.leaveRequest.findUnique({
      where: { id: input.requestId },
      include: { employee: true, leaveType: true },
    });
    if (!request) throw new LeaveValidationError("Leave request not found.");
    if (
      request.status !== LeaveRequestStatus.PENDING &&
      request.status !== LeaveRequestStatus.APPROVED
    ) {
      throw new LeaveValidationError("Only pending or approved leave can be cancelled.");
    }

    if (
      !input.asAdmin &&
      input.actorEmployeeId &&
      request.employeeId !== input.actorEmployeeId &&
      request.employee.managerId !== input.actorEmployeeId
    ) {
      throw new LeaveValidationError("You are not authorized to cancel this request.");
    }

    const year = request.startDate.getUTCFullYear();
    const split = parseBalanceSplit(request.balanceSplit);
    const balance = split
      ? null
      : await tx.leaveBalance.findUnique({
          where: {
            employeeId_leaveTypeId_year: {
              employeeId: request.employeeId,
              leaveTypeId: request.leaveTypeId,
              year,
            },
          },
        });

    const updated = await tx.leaveRequest.update({
      where: { id: request.id },
      data: { status: LeaveRequestStatus.CANCELLED },
      include: { employee: true, leaveType: true },
    });

    if (split?.length) {
      if (request.status === LeaveRequestStatus.PENDING) {
        await applyPendingSplit(tx, request.employeeId, year, split, "decrement");
      } else if (request.status === LeaveRequestStatus.APPROVED) {
        await applyUsedFromSplit(tx, request.employeeId, year, split, "unapprove");
      }
    } else if (balance) {
      if (request.status === LeaveRequestStatus.PENDING) {
        await tx.leaveBalance.update({
          where: { id: balance.id },
          data: { pending: { decrement: request.days } },
        });
      } else if (request.status === LeaveRequestStatus.APPROVED) {
        await tx.leaveBalance.update({
          where: { id: balance.id },
          data: { used: { decrement: request.days } },
        });
      }
    }

    await writeAuditLog(
      {
        actorId: input.actorId,
        actorLabel: input.actorLabel,
        action: AuditAction.LEAVE_CANCELLED,
        objectType: "LeaveRequest",
        objectId: request.id,
        oldValue: { status: request.status },
        newValue: { status: "CANCELLED" },
      },
      tx
    );

    return { request: updated };
  });
}

/** Hard-delete a leave request and restore balances (admin/HR). */
export async function deleteLeaveRequest(input: {
  requestId: string;
  actorId?: string | null;
  actorLabel?: string | null;
}) {
  return prisma.$transaction(async (tx) => {
    const request = await tx.leaveRequest.findUnique({
      where: { id: input.requestId },
      include: { leaveType: true, employee: true },
    });
    if (!request) throw new LeaveValidationError("Leave request not found.");

    const year = request.startDate.getUTCFullYear();
    const split = parseBalanceSplit(request.balanceSplit);
    const balance = split
      ? null
      : await tx.leaveBalance.findUnique({
          where: {
            employeeId_leaveTypeId_year: {
              employeeId: request.employeeId,
              leaveTypeId: request.leaveTypeId,
              year,
            },
          },
        });

    if (split?.length) {
      if (request.status === LeaveRequestStatus.PENDING) {
        await applyPendingSplit(tx, request.employeeId, year, split, "decrement");
      } else if (request.status === LeaveRequestStatus.APPROVED) {
        await applyUsedFromSplit(tx, request.employeeId, year, split, "unapprove");
      }
    } else if (balance) {
      if (request.status === LeaveRequestStatus.PENDING) {
        await tx.leaveBalance.update({
          where: { id: balance.id },
          data: { pending: Math.max(0, balance.pending - request.days) },
        });
      } else if (request.status === LeaveRequestStatus.APPROVED) {
        await tx.leaveBalance.update({
          where: { id: balance.id },
          data: { used: Math.max(0, balance.used - request.days) },
        });
      }
    }

    await tx.leaveRequest.delete({ where: { id: request.id } });

    await writeAuditLog(
      {
        actorId: input.actorId,
        actorLabel: input.actorLabel,
        action: AuditAction.LEAVE_CANCELLED,
        objectType: "LeaveRequest",
        objectId: request.id,
        oldValue: {
          status: request.status,
          employeeId: request.employeeId,
          days: request.days,
          leaveType: request.leaveType.name,
        },
        newValue: { deleted: true },
      },
      tx
    );

    return { ok: true, id: request.id };
  });
}

export async function selectOptionalHoliday(input: {
  employeeId: string;
  holidayId: string;
  actorId?: string | null;
  actorLabel?: string | null;
}) {
  return prisma.$transaction(async (tx) => {
    const holiday = await tx.holiday.findUnique({
      where: { id: input.holidayId },
      include: { _count: { select: { selections: true } } },
    });
    if (!holiday || holiday.status !== "ACTIVE") {
      throw new LeaveValidationError("Holiday not found or inactive.");
    }
    if (!holiday.isOptional) {
      throw new LeaveValidationError("This holiday is not optional.");
    }
    if (
      holiday.maxRequests != null &&
      holiday._count.selections >= holiday.maxRequests
    ) {
      throw new LeaveValidationError("No slots remaining for this optional holiday.");
    }

    try {
      const selection = await tx.optionalHolidaySelection.create({
        data: {
          employeeId: input.employeeId,
          holidayId: input.holidayId,
        },
      });
      await writeAuditLog(
        {
          actorId: input.actorId,
          actorLabel: input.actorLabel,
          action: AuditAction.OPTIONAL_HOLIDAY_SELECTED,
          objectType: "Holiday",
          objectId: holiday.id,
          metadata: { employeeId: input.employeeId },
        },
        tx
      );
      return selection;
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        throw new LeaveValidationError("You have already selected this optional holiday.");
      }
      throw e;
    }
  });
}
