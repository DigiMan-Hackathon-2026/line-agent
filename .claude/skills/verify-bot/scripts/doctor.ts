/**
 * Doctor: read-only "is this instance worth driving?" check. Changes nothing.
 *
 *   npx tsx .claude/skills/verify-bot/scripts/doctor.ts
 *
 * Exit codes: 0 ready, 1 fix something (see FAIL rows), 10 a human must act (unlock/connect phone),
 * 20 environment differs from profile.md -> rerun create-line-verification-skill (do not patch this skill).
 */
import {
  PORT, PROFILE, adb, errorText, httpsStatusViaPublicDns, isOwned, lineClient, listeningPid, parentPid, readState, sleep,
} from "./common.js";
import { compareProfile, missingPostbacks } from "./lib.js";

type Status = "PASS" | "WARN" | "FAIL" | "HUMAN" | "REGEN";
interface Row { check: string; status: Status; detail: string }

const rows: Row[] = [];
const add = (check: string, status: Status, detail: string) => rows.push({ check, status, detail });
const { match, bot } = PROFILE;
const LINE_PACKAGE = "jp.naver.line.android";

function deviceStates(): Map<string, string> {
  const lines = adb("devices").split("\n").slice(1).filter((l) => l.trim());
  return new Map(lines.map((l) => l.trim().split(/\s+/) as [string, string]));
}

/** Returns false when the profile device is not usable right now. */
function checkConnection(): boolean {
  const devices = deviceStates();
  const state = devices.get(match.deviceId);
  if (state === "device") {
    add("device", "PASS", `${match.deviceId} connected`);
    return true;
  }
  if (state) add("device", "HUMAN", `${match.deviceId} is "${state}" (accept USB debugging on the phone)`);
  else if ([...devices.values()].includes("device")) add("device", "REGEN", `profile device ${match.deviceId} absent, another device connected`);
  else add("device", "HUMAN", `no device connected (connect ${match.deviceModel} by USB)`);
  return false;
}

function checkDevice(): void {
  if (!checkConnection()) return;
  const shell = (...args: string[]) => adb("-s", match.deviceId, "shell", ...args);

  const lineVersion = shell("dumpsys", "package", LINE_PACKAGE).match(/versionName=(\S+)/)?.[1] ?? "(not installed)";
  const mismatches = compareProfile(
    { platform: match.platform, deviceId: match.deviceId, lineVersion: match.lineVersion },
    { platform: process.platform, deviceId: match.deviceId, lineVersion },
  );
  add("profile", mismatches.length ? "REGEN" : "PASS", mismatches.join("; ") || "matches profile.md");

  const locked = /isKeyguardShowing=true/.test(shell("dumpsys", "window"));
  const asleep = /mWakefulness=Asleep/.test(shell("dumpsys", "power"));
  add("screen", locked || asleep ? "HUMAN" : "PASS", locked ? "phone is locked: unlock it" : asleep ? "screen is off: turn it on" : "awake and unlocked");

  const scales = ["window_animation_scale", "transition_animation_scale", "animator_duration_scale"]
    .map((key) => shell("settings", "get", "global", key).trim());
  add("animations", scales.every((s) => s === "0" || s === "0.0") ? "PASS" : "WARN", scales.join(","));
}

/** A just-created quick tunnel can drop one request (seen right after Launch), so try up to 3 times. */
async function tunnelStatus(url: string): Promise<number> {
  for (let attempt = 1; ; attempt++) {
    const status = await httpsStatusViaPublicDns(url).catch(() => 0);
    if (status === 200 || attempt === 3) return status;
    await sleep(3000);
  }
}

async function checkInstance(): Promise<string | undefined> {
  const state = readState();
  if (!state) {
    add("instance", "FAIL", "not launched (run launch.ts)");
    return undefined;
  }
  const owner = listeningPid(PORT);
  const ownedByUs = owner !== undefined && (owner === state.serverPid || parentPid(owner) === state.serverPid);
  const ownerNote = owner === undefined ? "nobody listens" : owner === state.serverPid ? "same PID" : `child node PID ${owner}`;
  add("server", isOwned(state.serverPid, "server") && ownedByUs ? "PASS" : "FAIL",
    `tsx PID ${state.serverPid}, port ${PORT} listener: ${ownedByUs ? ownerNote : `PID ${owner ?? "none"} is NOT ours`}`);

  const local = await fetch(`http://localhost:${PORT}${bot.healthPath}`).then((r) => r.status).catch(() => 0);
  add("healthz", local === 200 ? "PASS" : "FAIL", `local ${local}`);
  const remote = await tunnelStatus(`${state.tunnelUrl}${bot.healthPath}`);
  add("tunnel", isOwned(state.tunnelPid, "tunnel") && remote === 200 ? "PASS" : "FAIL", `PID ${state.tunnelPid}, ${state.tunnelUrl} -> ${remote}`);
  return `${state.tunnelUrl}${bot.webhookPath}`;
}

async function checkRichMenu(client: ReturnType<typeof lineClient>): Promise<void> {
  if (bot.richMenuPostbacks.length === 0) return;
  const { richMenuId } = await client.getDefaultRichMenuId().catch(() => ({ richMenuId: "" }));
  if (!richMenuId) {
    add("richmenu", "FAIL", "no default rich menu (run the bot's rich menu setup)");
    return;
  }
  const menu = await client.getRichMenu(richMenuId);
  const missing = missingPostbacks(menu.areas, bot.richMenuPostbacks);
  add("richmenu", missing.length ? "FAIL" : "PASS", `default ${menu.name} (${richMenuId})${missing.length ? ` lacks ${missing.join(", ")}` : ""}`);
}

async function checkChannel(expectedEndpoint: string | undefined): Promise<void> {
  const client = lineClient();
  const { displayName } = await client.getBotInfo();
  add("botName", displayName === match.botName ? "PASS" : "REGEN", `channel bot "${displayName}", profile "${match.botName}"`);

  const info = await client.getWebhookEndpoint();
  const endpointOk = expectedEndpoint === undefined || info.endpoint === expectedEndpoint;
  add("webhook", info.active && endpointOk ? "PASS" : info.active ? "FAIL" : "HUMAN",
    `${info.endpoint} active=${info.active}${info.active ? "" : ' (turn on "Use webhook" in the console)'}`);

  await checkRichMenu(client);

  const quota = await client.getMessageQuota();
  const used = await client.getMessageQuotaConsumption();
  add("quota", "PASS", `push used ${used.totalUsage}/${quota.value ?? quota.type} (reply is used for tests)`);
}

async function main(): Promise<void> {
  try {
    checkDevice();
  } catch (error) {
    add("device", "FAIL", `adb error: ${errorText(error)}`);
  }
  const endpoint = await checkInstance().catch((error: unknown) => {
    add("instance", "FAIL", `check failed: ${errorText(error)}`);
    return undefined;
  });
  await checkChannel(endpoint).catch((error: unknown) => add("channel", "FAIL", errorText(error)));

  for (const row of rows) console.info(`${row.status.padEnd(5)} ${row.check.padEnd(10)} ${row.detail}`);
  const has = (s: Status) => rows.some((r) => r.status === s);
  process.exit(has("REGEN") ? 20 : has("FAIL") ? 1 : has("HUMAN") ? 10 : 0);
}

void main();
