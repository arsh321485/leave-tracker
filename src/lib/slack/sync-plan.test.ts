import { describe, expect, it } from "vitest";
import { planSlackSync, type EmployeeLink, type SlackMember } from "@/lib/slack/sync-plan";

const member = (id: string, name: string, extra: Partial<SlackMember> = {}): SlackMember => ({
  slackUserId: id,
  slackName: name,
  fullName: name,
  email: `${name}@x.org`,
  isExternal: false,
  ...extra,
});
const employee = (name: string, slackUserId: string | null, slackName = name): EmployeeLink => ({
  id: `emp-${name}`,
  name,
  email: `${name}@x.org`,
  slackUserId,
  slackName,
});

describe("planSlackSync", () => {
  it("moves a wrongly linked employee to their own account and adds the other person", () => {
    const arsh = employee("arsh", "U2", "shivraj");
    const plan = planSlackSync([member("U1", "arsh"), member("U2", "shivraj")], [arsh]);
    expect(plan.release).toEqual([arsh]);
    expect(plan.link.map((l) => [l.employee.id, l.member.slackUserId])).toEqual([
      ["emp-arsh", "U1"],
    ]);
    expect(plan.create.map((m) => m.slackUserId)).toEqual(["U2"]);
  });

  it("untangles two employees with swapped accounts", () => {
    const plan = planSlackSync(
      [member("U1", "a"), member("U2", "b")],
      [employee("a", "U2"), employee("b", "U1")]
    );
    expect(plan.release).toHaveLength(2);
    expect(plan.matches.get("U1")?.id).toBe("emp-a");
    expect(plan.matches.get("U2")?.id).toBe("emp-b");
    expect(plan.create).toEqual([]);
  });

  it("releases an account from an employee when its email owner exists", () => {
    const plan = planSlackSync(
      [member("U1", "a")],
      [employee("a", null), employee("b", "U1")]
    );
    expect(plan.release.map((e) => e.id)).toEqual(["emp-b"]);
    expect(plan.matches.get("U1")?.id).toBe("emp-a");
  });

  it("keeps a manual link when the emails simply differ", () => {
    const plan = planSlackSync(
      [member("U1", "a", { email: "personal@mail.com" })],
      [employee("a", "U1")]
    );
    expect(plan.release).toEqual([]);
    expect(plan.link).toEqual([]);
    expect(plan.create).toEqual([]);
  });

  it("does not add back someone deleted from the directory", () => {
    const plan = planSlackSync([member("U1", "a"), member("U2", "b")], [], new Set(["a@x.org"]));
    expect(plan.removed.map((m) => m.slackUserId)).toEqual(["U1"]);
    expect(plan.create.map((m) => m.slackUserId)).toEqual(["U2"]);
  });

  it("links a deleted person again once HR re-adds them", () => {
    const plan = planSlackSync([member("U1", "a")], [employee("a", null)], new Set(["a@x.org"]));
    expect(plan.matches.get("U1")?.id).toBe("emp-a");
    expect(plan.removed).toEqual([]);
  });

  it("does not create guests or members without an email", () => {
    const plan = planSlackSync(
      [member("U1", "guest", { isExternal: true }), member("U2", "x", { email: null })],
      []
    );
    expect(plan.create).toEqual([]);
  });
});
