/**
 * One-shot: activate company leave types, clear requests, reset Casual 20 / Sick 10.
 * Usage: npx tsx scripts/reset-leave-balances.ts
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

const YEARLY: Record<string, number> = {
  CASUAL: 20,
  SICK: 10,
  UNPAID: 0,
  HALF_DAY: 0,
};

const ACTIVE = ["CASUAL", "SICK", "UNPAID", "HALF_DAY"] as const;
const REMOVED = ["ANNUAL", "COMP_OFF", "MENSTRUATION", "EARNED", "OPTIONAL"] as const;

async function ensureTypes() {
  const defs = [
    { code: "CASUAL", name: "Casual Leave", allocation: 20, maxDays: 10 },
    { code: "SICK", name: "Sick Leave", allocation: 10, maxDays: 10 },
    { code: "UNPAID", name: "Unpaid Leave", allocation: 0, maxDays: 30 },
    { code: "HALF_DAY", name: "Half Day", allocation: 0, maxDays: 1 },
  ];

  for (const lt of defs) {
    const type = await prisma.leaveType.upsert({
      where: { code: lt.code },
      update: { name: lt.name, isActive: true },
      create: { code: lt.code, name: lt.name, isActive: true },
    });
    await prisma.leavePolicy.upsert({
      where: { leaveTypeId: type.id },
      update: {
        annualAllocation: lt.allocation,
        monthlyQuota: null,
        expiresMonthly: false,
        requiresEligibility: false,
        carryForwardEnabled: false,
        maxConsecutiveDays: lt.maxDays,
        requiresManagerApproval: true,
        allowHalfDay: lt.code !== "HALF_DAY",
      },
      create: {
        leaveTypeId: type.id,
        annualAllocation: lt.allocation,
        carryForwardEnabled: false,
        carryForwardLimit: 0,
        maxConsecutiveDays: lt.maxDays,
        requiresManagerApproval: true,
        allowHalfDay: lt.code !== "HALF_DAY",
        allowDuringProbation: lt.code === "SICK" || lt.code === "UNPAID",
        monthlyQuota: null,
        expiresMonthly: false,
        requiresEligibility: false,
      },
    });
  }
}

async function main() {
  const year = new Date().getFullYear();

  await ensureTypes();

  await prisma.leaveType.updateMany({
    where: { code: { in: [...REMOVED] } },
    data: { isActive: false },
  });
  await prisma.leaveType.updateMany({
    where: { code: { in: [...ACTIVE] } },
    data: { isActive: true },
  });

  const deletedRequests = await prisma.leaveRequest.deleteMany();
  const deletedCompOff = await prisma.compOffCredit.deleteMany();
  await prisma.optionalHolidaySelection.deleteMany();
  await prisma.slackIdempotency.deleteMany();

  await prisma.leaveBalance.deleteMany({ where: { year } });

  const leaveTypes = await prisma.leaveType.findMany({
    where: { isActive: true, code: { in: ["CASUAL", "SICK"] } },
  });

  const employees = await prisma.employee.findMany({
    where: { status: "ACTIVE" },
    select: { id: true, name: true },
  });

  const balanceRows = [];
  for (const emp of employees) {
    for (const t of leaveTypes) {
      balanceRows.push({
        employeeId: emp.id,
        leaveTypeId: t.id,
        year,
        allocated: YEARLY[t.code] ?? 0,
        used: 0,
        pending: 0,
        carryForward: 0,
      });
    }
  }

  if (balanceRows.length) {
    await prisma.leaveBalance.createMany({ data: balanceRows });
  }

  console.log(
    JSON.stringify(
      {
        ok: true,
        year,
        deletedRequests: deletedRequests.count,
        deletedCompOffCredits: deletedCompOff.count,
        employeesUpdated: employees.length,
        balancesCreated: balanceRows.length,
        allocations: YEARLY,
      },
      null,
      2
    )
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
