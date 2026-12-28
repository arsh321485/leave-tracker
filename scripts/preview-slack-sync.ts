/**
 * Show what "Sync Slack Users" would change, without writing anything.
 * Usage: npx tsx --env-file=.env scripts/preview-slack-sync.ts
 */
import { prisma } from "../src/lib/prisma";
import { syncSlackUsers } from "../src/lib/slack/sync";

syncSlackUsers({ apply: false })
  .then(({ users, created, relinked }) => {
    const unmapped = users
      .filter((u) => u.mappingStatus === "Unmapped")
      .map((u) => `${u.slackName} <${u.email ?? "no email"}>`);
    console.log(JSON.stringify({ total: users.length, relinked, created, unmapped }, null, 2));
  })
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
