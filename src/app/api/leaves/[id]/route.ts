import { NextRequest, NextResponse } from "next/server";
import { Role } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireSession, jsonError } from "@/lib/api";
import { canViewAllLeaves, isAdmin } from "@/lib/rbac";
import { deleteLeaveRequest, LeaveValidationError } from "@/lib/leave/service";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, ctx: Ctx) {
  const { user, error } = await requireSession();
  if (error) return error;
  const { id } = await ctx.params;

  const request = await prisma.leaveRequest.findUnique({
    where: { id },
    include: {
      employee: { include: { department: true, manager: true } },
      leaveType: true,
      approvedBy: true,
      rejectedBy: true,
    },
  });
  if (!request) return jsonError("Not found", 404);

  if (!canViewAllLeaves(user.role)) {
    if (user.role === Role.MANAGER && user.employeeId) {
      if (request.employee.managerId !== user.employeeId) {
        return jsonError("Forbidden", 403);
      }
    } else if (request.employeeId !== user.employeeId) {
      return jsonError("Forbidden", 403);
    }
  }

  return NextResponse.json(request);
}

/** Hard-delete leave request and restore balances (admin/HR). */
export async function DELETE(_req: NextRequest, ctx: Ctx) {
  const { user, error } = await requireSession([Role.SUPER_ADMIN, Role.HR_ADMIN]);
  if (error) return error;
  if (!isAdmin(user.role)) return jsonError("Forbidden", 403);

  const { id } = await ctx.params;
  try {
    const result = await deleteLeaveRequest({
      requestId: id,
      actorId: user.id,
      actorLabel: user.name,
    });
    return NextResponse.json(result);
  } catch (e) {
    if (e instanceof LeaveValidationError) return jsonError(e.message);
    throw e;
  }
}
