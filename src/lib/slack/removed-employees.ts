import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

/**
 * Deleted employees can still have an active Slack account. Remember their email so
 * Slack sync does not add them back. Stored in AppSetting, one row per person.
 */
const PREFIX = "slack_sync_removed:";
const keyFor = (email: string) => PREFIX + email.trim().toLowerCase();

export async function getRemovedEmails(): Promise<Set<string>> {
  const rows = await prisma.appSetting.findMany({
    where: { key: { startsWith: PREFIX } },
    select: { key: true },
  });
  return new Set(rows.map((r) => r.key.slice(PREFIX.length)));
}

export async function markEmployeeRemoved(
  employee: { email: string },
  client: Prisma.TransactionClient = prisma
) {
  const key = keyFor(employee.email);
  const value = new Date().toISOString();
  await client.appSetting.upsert({ where: { key }, update: { value }, create: { key, value } });
}

/** Call when HR adds the person again by hand. */
export async function clearEmployeeRemoved(email: string) {
  await prisma.appSetting.deleteMany({ where: { key: keyFor(email) } });
}
