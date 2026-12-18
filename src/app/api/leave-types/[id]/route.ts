import { NextRequest, NextResponse } from "next/server";
import { Role, AuditAction } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireSession, jsonError } from "@/lib/api";
import { writeAuditLog } from "@/lib/audit";
import { ACTIVE_LEAVE_TYPE_CODES } from "@/lib/leave/constants";

type Ctx = { params: Promise<{ id: string }> };
const schema = z.object({
  name: z.string().min(1).optional(),
  isActive: z.boolean().optional(),
});

export async function PUT(req: NextRequest, ctx: Ctx) {
  const { user, error } = await requireSession([Role.SUPER_ADMIN, Role.HR_ADMIN]);
  if (error) return error;
  const { id } = await ctx.params;
  const body = schema.parse(await req.json());
  const type = await prisma.leaveType.update({
    where: { id },
    data: body,
    include: { policy: true },
  });
  await writeAuditLog({
    actorId: user.id,
    actorLabel: user.name,
    action: AuditAction.LEAVE_TYPE_UPDATED,
    objectType: "LeaveType",
    objectId: id,
    newValue: body,
  });
  return NextResponse.json(type);
}

export async function DELETE(_req: NextRequest, ctx: Ctx) {
  const { user, error } = await requireSession([Role.SUPER_ADMIN, Role.HR_ADMIN]);
  if (error) return error;
  const { id } = await ctx.params;

  const existing = await prisma.leaveType.findUnique({ where: { id } });
  if (!existing) return jsonError("Leave type not found", 404);
  if ((ACTIVE_LEAVE_TYPE_CODES as readonly string[]).includes(existing.code)) {
    return jsonError("Cannot delete standard leave types. Deactivate instead.");
  }

  try {
    await prisma.leaveType.delete({ where: { id } });
    await writeAuditLog({
      actorId: user.id,
      actorLabel: user.name,
      action: AuditAction.LEAVE_TYPE_UPDATED,
      objectType: "LeaveType",
      objectId: id,
      oldValue: { code: existing.code, name: existing.name },
      newValue: { deleted: true },
    });
    return NextResponse.json({ ok: true });
  } catch {
    return jsonError(
      "Cannot delete — leave requests or balances still reference this type. Deactivate it instead."
    );
  }
}
