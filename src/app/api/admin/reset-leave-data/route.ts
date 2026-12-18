import { NextResponse } from "next/server";
import { Role, AuditAction } from "@prisma/client";
import { requireSession, jsonError } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { writeAuditLog } from "@/lib/audit";
import {
  YEARLY_LEAVE_ALLOCATIONS,
  REMOVED_LEAVE_TYPE_CODES,
  ACTIVE_LEAVE_TYPE_CODES,
  activeLeaveTypeWhere,
} from "@/lib/leave/constants";

/**
 * Clear leave requests and reset balances for active employees.
 * Does NOT delete employees.
 *
 * Allocations: Casual 20, Sick 10 (Unpaid / Half Day unlimited — 0 allocated).
 */
export async function POST() {
  const { user, error } = await requireSession([Role.SUPER_ADMIN, Role.HR_ADMIN]);
  if (error) return error;

  const year = new Date().getFullYear();

  try {
    const result = await prisma.$transaction(async (tx) => {
      const deletedRequests = await tx.leaveRequest.deleteMany();
      const deletedCompOff = await tx.compOffCredit.deleteMany();
      await tx.optionalHolidaySelection.deleteMany();
      await tx.slackIdempotency.deleteMany();

      // Deactivate removed types; activate company types
      await tx.leaveType.updateMany({
        where: { code: { in: [...REMOVED_LEAVE_TYPE_CODES] } },
        data: { isActive: false },
      });
      await tx.leaveType.updateMany({
        where: { code: { in: [...ACTIVE_LEAVE_TYPE_CODES] } },
        data: { isActive: true },
      });

      const leaveTypes = await tx.leaveType.findMany({
        where: activeLeaveTypeWhere(),
        include: { policy: true },
      });

      for (const lt of leaveTypes) {
        const allocation = YEARLY_LEAVE_ALLOCATIONS[lt.code] ?? 0;
        if (lt.policy) {
          await tx.leavePolicy.update({
            where: { id: lt.policy.id },
            data: {
              annualAllocation: allocation,
              monthlyQuota: null,
              expiresMonthly: false,
              requiresEligibility: false,
              carryForwardEnabled: false,
            },
          });
        }
      }

      await tx.leaveBalance.deleteMany({ where: { year } });

      const employees = await tx.employee.findMany({
        where: { status: "ACTIVE" },
        select: { id: true },
      });

      const balanceTypes = leaveTypes.filter(
        (t) => t.code === "CASUAL" || t.code === "SICK"
      );

      const balanceRows = [];
      for (const emp of employees) {
        for (const t of balanceTypes) {
          balanceRows.push({
            employeeId: emp.id,
            leaveTypeId: t.id,
            year,
            allocated: YEARLY_LEAVE_ALLOCATIONS[t.code] ?? 0,
            used: 0,
            pending: 0,
            carryForward: 0,
          });
        }
      }

      if (balanceRows.length) {
        await tx.leaveBalance.createMany({ data: balanceRows });
      }

      return {
        deletedRequests: deletedRequests.count,
        deletedCompOffCredits: deletedCompOff.count,
        employeesUpdated: employees.length,
        balancesCreated: balanceRows.length,
      };
    });

    await writeAuditLog({
      actorId: user.id,
      actorLabel: user.name,
      action: AuditAction.BALANCE_UPDATED,
      objectType: "LeaveBalance",
      metadata: {
        action: "reset_company_leave_balances",
        year,
        allocations: YEARLY_LEAVE_ALLOCATIONS,
        ...result,
      },
    });

    logger.info({ actor: user.email, ...result }, "Leave data reset");

    return NextResponse.json({
      ok: true,
      year,
      allocations: YEARLY_LEAVE_ALLOCATIONS,
      ...result,
      message: `Cleared ${result.deletedRequests} request(s). Assigned Casual 20 + Sick 10 for ${result.employeesUpdated} employee(s). Unpaid & Half Day remain unlimited.`,
    });
  } catch (e) {
    logger.error({ err: e }, "Reset leave data failed");
    return jsonError(e instanceof Error ? e.message : "Operation failed", 500);
  }
}
