import { NextResponse } from "next/server";
import { AuditAction, Role } from "@prisma/client";
import { requireSession, jsonError } from "@/lib/api";
import { writeAuditLog } from "@/lib/audit";
import { syncSlackUsers } from "@/lib/slack/sync";
import { logger } from "@/lib/logger";
import { slackErrorCode } from "@/lib/slack/client";

function slackSyncErrorMessage(e: unknown) {
  if (!process.env.SLACK_BOT_TOKEN?.trim()) {
    return "SLACK_BOT_TOKEN is missing on this server (set it in Vercel env and redeploy).";
  }
  const code = slackErrorCode(e);
  if (code === "invalid_auth" || code === "not_authed" || code === "token_revoked") {
    return `Slack token invalid (${code}). Reinstall the app and update SLACK_BOT_TOKEN on Vercel.`;
  }
  if (code === "missing_scope") {
    return "Slack missing scope. Add users:read (and users:read.email), reinstall app, then retry.";
  }
  if (code === "account_inactive" || code === "team_access_not_granted") {
    return `Slack workspace access issue (${code}). Reinstall the Leave Tracker app.`;
  }
  const msg = e instanceof Error ? e.message : "Unknown error";
  if (msg.includes("SLACK_BOT_TOKEN")) {
    return "SLACK_BOT_TOKEN is not configured on this server.";
  }
  return `Slack sync failed${code ? ` (${code})` : ""}: ${msg}`.slice(0, 200);
}

export async function POST() {
  const { user, error } = await requireSession([Role.SUPER_ADMIN, Role.HR_ADMIN]);
  if (error) return error;

  try {
    const { users, created, relinked } = await syncSlackUsers();
    if (created.length || relinked.length) {
      await writeAuditLog({
        actorId: user.id,
        actorLabel: user.name,
        action: AuditAction.EMPLOYEE_UPDATED,
        objectType: "Employee",
        newValue: { created, relinked },
        metadata: { source: "slack-sync" },
      });
    }
    return NextResponse.json({ count: users.length, users, created, relinked });
  } catch (e) {
    logger.error({ err: e }, "Slack sync failed");
    return jsonError(slackSyncErrorMessage(e), 500);
  }
}

/** Read-only preview; only POST writes. */
export async function GET() {
  const { error } = await requireSession([Role.SUPER_ADMIN, Role.HR_ADMIN]);
  if (error) return error;
  try {
    const { users } = await syncSlackUsers({ apply: false });
    return NextResponse.json(users);
  } catch (e) {
    logger.error({ err: e }, "Slack sync failed");
    return jsonError(slackSyncErrorMessage(e), 500);
  }
}
