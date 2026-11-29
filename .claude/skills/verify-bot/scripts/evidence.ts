/**
 * Evidence helpers.
 *
 *   start <feature>                      -> creates artifacts/<run>-<feature>/, prints {"dir","since"}
 *   check --dir D --since ISO --type message --text T --expect REGEX
 *   check --dir D --since ISO --type postback --data D --expect REGEX
 *
 * `check` waits up to 10 s for the webhook log entry, verifies the bot's reply, writes D/log-entry.json,
 * and prints the reply text so it can be compared with what the phone shows. Exit 0 = pass.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BOT_ROOT, PROFILE, errorText, maskUserId, sleep } from "./common.js";
import { checkReply, findLogEntry, parseArgs, type LogEntry, type LogQuery } from "./lib.js";

function stamp(date: Date): string {
  return date.toISOString().replace(/[-:]/g, "").replace(/\..*/, "").replace("T", "-");
}

function start(feature: string): void {
  const now = new Date();
  const dir = join(BOT_ROOT, "artifacts", `${stamp(now)}-${feature}`);
  mkdirSync(dir, { recursive: true });
  console.info(JSON.stringify({ dir: dir.replaceAll("\\", "/"), since: now.toISOString() }));
}

function readLog(): string[] {
  try {
    return readFileSync(PROFILE.bot.logPath, "utf8").split("\n").filter(Boolean);
  } catch {
    return []; // the bot creates the log on its first event
  }
}

async function check(args: Record<string, string | true>): Promise<void> {
  const str = (key: string) => (typeof args[key] === "string" ? (args[key] as string) : undefined);
  const dir = str("dir");
  const since = str("since");
  const type = str("type");
  const expect = str("expect");
  if (!dir || !since || !expect || (type !== "message" && type !== "postback")) {
    throw new Error("usage: check --dir D --since ISO --type message|postback (--text T | --data D) --expect REGEX");
  }
  const query: LogQuery = { since, type, text: str("text"), postbackData: str("data") };

  let entry: LogEntry | undefined;
  for (let i = 0; i < 10 && !entry; i++) {
    entry = findLogEntry(readLog(), query);
    if (!entry) await sleep(1000);
  }
  if (!entry) throw new Error(`no ${type} log entry since ${since} matching ${JSON.stringify(query)}`);

  const masked = JSON.parse(maskUserId(JSON.stringify(entry))) as Record<string, unknown>;
  const verdict = checkReply(entry, new RegExp(expect));
  writeFileSync(join(dir, "log-entry.json"), JSON.stringify({ query, entry: masked, verdict }, null, 2));
  console.info(JSON.stringify({ verdict, reply: entry.reply ?? null, entry: masked }));
  if (!verdict.ok) process.exit(1);
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  if (command === "start" && rest[0]) return start(rest[0]);
  if (command === "check") return check(parseArgs(rest));
  throw new Error("usage: evidence.ts start <feature> | check ...");
}

main().catch((error: unknown) => {
  console.error(`evidence failed: ${errorText(error)}`);
  process.exit(1);
});
