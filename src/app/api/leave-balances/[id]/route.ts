import { NextRequest, NextResponse } from "next/server";
import { Role, AuditAction } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireSession, jsonError } from "@/lib/api";
import { remainingBalance } from "@/lib/utils";
import { writeAuditLog } from "@/lib/audit";

type Ctx = { params: Promise<{ id: string }> };

const schema = z.object({
  allocated: z.number().min(0).optional(),
  used: z.number().min(0).optional(),
  pending: z.number().min(0).optional(),
  carryForward: z.number().min(0).optional(),
});

export async function PUT(req: NextRequest, ctx: Ctx) {
  const { user, error } = await requireSession([Role.SUPER_ADMIN, Role.HR_ADMIN]);
  if (error) return error;

  const { id } = await ctx.params;
  const body = schema.parse(await req.json());

  const existing = await prisma.leaveBalance.findUnique({
    where: { id },
    include: { employee: true, leaveType: true },
  });
  if (!existing) return jsonError("Balance not found", 404);

  const updated = await prisma.leaveBalance.update({
    where: { id },
    data: body,
    include: { employee: true, leaveType: true },
  });

  await writeAuditLog({
    actorId: user.id,
    actorLabel: user.name,
    action: AuditAction.BALANCE_UPDATED,
    objectType: "LeaveBalance",
    objectId: id,
    oldValue: {
      allocated: existing.allocated,
      used: existing.used,
      pending: existing.pending,
      carryForward: existing.carryForward,
    },
    newValue: body,
  });

  return NextResponse.json({ ...updated, remaining: remainingBalance(updated) });
}
