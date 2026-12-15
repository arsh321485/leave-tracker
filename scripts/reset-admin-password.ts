import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const prisma = new PrismaClient();

async function main() {
  const email = "admin@secureitlab.com";
  const password = "Admin@123";
  const passwordHash = await bcrypt.hash(password, 10);

  const user = await prisma.user.upsert({
    where: { email },
    update: {
      passwordHash,
      name: "Super Admin",
      role: "SUPER_ADMIN",
    },
    create: {
      email,
      name: "Super Admin",
      passwordHash,
      role: "SUPER_ADMIN",
    },
  });

  const ok = await bcrypt.compare(password, user.passwordHash);
  console.log(
    JSON.stringify(
      {
        email: user.email,
        role: user.role,
        id: user.id,
        passwordMatchesAdmin123: ok,
      },
      null,
      2
    )
  );
}

main()
  .catch((e) => {
    console.error("RESET_FAILED", e instanceof Error ? e.message : e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
