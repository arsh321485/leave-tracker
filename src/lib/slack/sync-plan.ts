export type SlackMember = {
  slackUserId: string;
  slackName: string;
  fullName: string;
  email: string | null;
  /** Guests and Slack Connect users from other companies are never auto-added as employees. */
  isExternal: boolean;
};

export type EmployeeLink = {
  id: string;
  name: string;
  email: string;
  slackUserId: string | null;
  slackName: string | null;
};

export type SlackSyncPlan = {
  /** Slack user ID → the employee it should end up linked to. */
  matches: Map<string, EmployeeLink>;
  /** Employees holding a Slack ID that belongs to someone else. */
  release: EmployeeLink[];
  /** Employees whose Slack ID or Slack name must change. */
  link: { employee: EmployeeLink; member: SlackMember }[];
  /** Slack members with no employee record. */
  create: SlackMember[];
  /** Slack members deleted from the directory; they are not added again. */
  removed: SlackMember[];
};

/**
 * Decide who each Slack account belongs to. A matching email always wins, so a wrong
 * manual link is corrected. Manual links are kept when no email match contradicts them.
 */
export function planSlackSync(
  members: SlackMember[],
  employees: EmployeeLink[],
  removedEmails: ReadonlySet<string> = new Set()
): SlackSyncPlan {
  const byEmail = new Map(employees.map((e) => [e.email.trim().toLowerCase(), e]));
  const bySlackId = new Map(
    employees.flatMap((e) => (e.slackUserId ? [[e.slackUserId.toUpperCase(), e] as const] : []))
  );

  const matches = new Map<string, EmployeeLink>();
  const claimed = new Set<string>();

  for (const m of members) {
    const employee = m.email ? byEmail.get(m.email) : undefined;
    if (employee && !claimed.has(employee.id)) {
      matches.set(m.slackUserId, employee);
      claimed.add(employee.id);
    }
  }

  const create: SlackMember[] = [];
  const removed: SlackMember[] = [];
  for (const m of members) {
    if (matches.has(m.slackUserId)) continue;
    const holder = bySlackId.get(m.slackUserId.toUpperCase());
    if (holder && !claimed.has(holder.id)) {
      matches.set(m.slackUserId, holder);
      claimed.add(holder.id);
    } else if (m.email && removedEmails.has(m.email)) {
      removed.push(m);
    } else if (m.email && !m.isExternal) {
      create.push(m);
    }
  }

  const release = members.flatMap((m) => {
    const holder = bySlackId.get(m.slackUserId.toUpperCase());
    return holder && matches.get(m.slackUserId)?.id !== holder.id ? [holder] : [];
  });

  const link = members.flatMap((member) => {
    const employee = matches.get(member.slackUserId);
    if (!employee) return [];
    const changed =
      employee.slackUserId !== member.slackUserId || employee.slackName !== member.slackName;
    return changed ? [{ employee, member }] : [];
  });

  return { matches, release, link, create, removed };
}
