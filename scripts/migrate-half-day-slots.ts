import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  try {
    await prisma.$executeRawUnsafe(
      `ALTER TYPE "LeaveDuration" ADD VALUE IF NOT EXISTS 'FIRST_HALF'`
    );
    console.log("FIRST_HALF ok");
  } catch (e) {
    console.error("FIRST_HALF", e instanceof Error ? e.message : e);
  }

  try {
    await prisma.$executeRawUnsafe(
      `ALTER TYPE "LeaveDuration" ADD VALUE IF NOT EXISTS 'SECOND_HALF'`
    );
    console.log("SECOND_HALF ok");
  } catch (e) {
    console.error("SECOND_HALF", e instanceof Error ? e.message : e);
  }

  const deactivated = await prisma.leaveType.updateMany({
    where: { code: "HALF_DAY" },
    data: { isActive: false },
  });
  console.log("HALF_DAY deactivated:", deactivated.count);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
