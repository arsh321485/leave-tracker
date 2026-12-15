import { config } from "dotenv";
config();
import { WebClient } from "@slack/web-api";

async function main() {
  const token = process.env.SLACK_BOT_TOKEN?.trim();
  console.log("token_set:", Boolean(token), "prefix:", token?.slice(0, 10) || "(empty)");
  if (!token) process.exit(1);

  const client = new WebClient(token);
  try {
    const auth = await client.auth.test();
    console.log("auth.test:", { ok: auth.ok, team: auth.team, user: auth.user });
  } catch (e: unknown) {
    const err = e as { data?: { error?: string }; message?: string };
    console.log("auth.test FAIL:", err.data?.error || err.message);
    process.exit(1);
  }

  try {
    const users = await client.users.list({ limit: 5 });
    console.log("users.list ok, members:", users.members?.length ?? 0);
  } catch (e: unknown) {
    const err = e as { data?: { error?: string }; message?: string };
    console.log("users.list FAIL:", err.data?.error || err.message);
    process.exit(1);
  }
}

main();
