import { getSlackClient } from "@/lib/slack/client";
import { prisma } from "@/lib/prisma";
import { normalizeSlackId } from "@/lib/slack/ids";
import { ensureBalancesForEmployees } from "@/lib/leave/balances";
import { getRemovedEmails } from "@/lib/slack/removed-employees";
import { planSlackSync, type SlackMember } from "@/lib/slack/sync-plan";

export type SlackUserRow = {
  slackUserId: string;
  slackName: string;
  email: string | null;
  employeeId: string | null;
  employeeName: string | null;
  mappingStatus: "Mapped" | "Unmapped" | "Removed";
};

export type SlackSyncResult = {
  users: SlackUserRow[];
  /** Names of employees added from Slack. */
  created: string[];
  /** Names of employees whose Slack account was linked or corrected. */
  relinked: string[];
};

async function listSlackMembers(): Promise<SlackMember[]> {
  const client = getSlackClient();
  const members: SlackMember[] = [];
  let cursor: string | undefined;

  do {
    const res = await client.users.list({ limit: 200, cursor });
    for (const u of res.members || []) {
      if (!u.id || u.deleted || u.is_bot || u.id === "USLACKBOT") continue;
      members.push({
        slackUserId: u.id,
        slackName: u.profile?.display_name || u.real_name || u.name || u.id,
        fullName: u.profile?.real_name || u.real_name || u.profile?.display_name || u.name || u.id,
        email: u.profile?.email?.trim().toLowerCase() || null,
        isExternal: Boolean(
          u.is_restricted ||
            u.is_ultra_restricted ||
            // Returned by Slack for Slack Connect users, but missing from the SDK type
            (u as { is_stranger?: boolean }).is_stranger
        ),
      });
    }
    cursor = res.response_metadata?.next_cursor || undefined;
  } while (cursor);

  return members;
}

/**
 * Link every Slack member to their employee record (by email) and add missing employees.
 * With `apply: false` nothing is written; the result shows what would change.
 */
export async function syncSlackUsers({ apply = true } = {}): Promise<SlackSyncResult> {
  const employeeSelect = { id: true, name: true, email: true, slackUserId: true, slackName: true };
  const [members, employees, removedEmails] = await Promise.all([
    listSlackMembers(),
    prisma.employee.findMany({ select: employeeSelect }),
    getRemovedEmails(),
  ]);
  const plan = planSlackSync(members, employees, removedEmails);
  const removedIds = new Set(plan.removed.map((m) => m.slackUserId));

  if (apply) {
    // Release first: slackUserId is unique, so an ID must be free before it is reassigned.
    await prisma.$transaction([
      prisma.employee.updateMany({
        where: { id: { in: plan.release.map((e) => e.id) } },
        data: { slackUserId: null, slackName: null },
      }),
      ...plan.link.map(({ employee, member }) =>
        prisma.employee.update({
          where: { id: employee.id },
          data: { slackUserId: member.slackUserId, slackName: member.slackName },
        })
      ),
      prisma.employee.createMany({
        data: plan.create.map((m) => ({
          name: m.fullName,
          email: m.email!,
          slackUserId: m.slackUserId,
          slackName: m.slackName,
        })),
        skipDuplicates: true,
      }),
    ]);

    if (plan.create.length) {
      const added = await prisma.employee.findMany({
        where: { slackUserId: { in: plan.create.map((m) => m.slackUserId) } },
        select: employeeSelect,
      });
      for (const e of added) plan.matches.set(e.slackUserId!, e);
      await ensureBalancesForEmployees(added.map((e) => e.id));
    }
  }

  return {
    users: members.map((m) => {
      const employee = plan.matches.get(m.slackUserId);
      return {
        slackUserId: m.slackUserId,
        slackName: m.slackName,
        email: m.email,
        employeeId: employee?.id ?? null,
        employeeName: employee?.name ?? null,
        mappingStatus: employee
          ? "Mapped"
          : removedIds.has(m.slackUserId)
            ? "Removed"
            : "Unmapped",
      };
    }),
    created: plan.create.map((m) => m.fullName),
    relinked: plan.link
      .filter(({ employee, member }) => employee.slackUserId !== member.slackUserId)
      .map(({ employee }) => employee.name),
  };
}

export async function mapSlackUser(employeeId: string, slackUserId: string, slackName?: string) {
  const normalizedId = normalizeSlackId(slackUserId);
  if (!normalizedId) {
    throw new Error("Invalid Slack User ID");
  }
  const existing = await prisma.employee.findFirst({
    where: { slackUserId: normalizedId, NOT: { id: employeeId } },
  });
  if (existing) {
    throw new Error(`Slack user already mapped to ${existing.name}`);
  }
  return prisma.employee.update({
    where: { id: employeeId },
    data: { slackUserId: normalizedId, slackName: slackName || undefined },
  });
}
