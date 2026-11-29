/**
 * Shared I/O for verify-bot scripts. Every environment value comes from ../profile.md (generation-time
 * specialization); OS-specific process control lives in ./proc.ts, generated for this OS only.
 */
import { messagingApi } from "@line/bot-sdk";
import { execFileSync } from "node:child_process";
import { Resolver } from "node:dns/promises";
import { get } from "node:https";
import { existsSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isOwnedImage, parseProfile, type Profile } from "./lib.js";
import { imageName, killTree } from "./proc.js";

export { listeningPid, parentPid } from "./proc.js";

export const SKILL_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const BOT_ROOT = resolve(SKILL_DIR, "../../..");
export const STATE_DIR = join(BOT_ROOT, ".verify-bot");
export const STATE_FILE = join(STATE_DIR, "run.json");
export const TSX_CLI = join(BOT_ROOT, "node_modules/tsx/dist/cli.mjs");
export const PROFILE: Profile = parseProfile(readFileSync(join(SKILL_DIR, "profile.md"), "utf8"));
export const PORT = PROFILE.bot.port;

// The bot's .env and log path are relative to the bot root.
process.chdir(BOT_ROOT);

export interface RunState {
  serverPid: number;
  tunnelPid: number;
  tunnelUrl: string;
  startedAt: string;
}

export function readState(): RunState | undefined {
  return existsSync(STATE_FILE) ? (JSON.parse(readFileSync(STATE_FILE, "utf8")) as RunState) : undefined;
}

export function writeState(state: RunState): void {
  mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}

export function clearState(): void {
  rmSync(STATE_FILE, { force: true });
}

export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export type Role = "server" | "tunnel";

/** Alive AND still the program this skill started (a stale run.json PID may have been reused). */
export function isOwned(pid: number, role: Role): boolean {
  return isAlive(pid) && isOwnedImage(imageName(pid), role);
}

/** Stops a PID this skill started. Never throws; returns what happened for the log. */
export function stopOwned(pid: number, role: Role): string {
  if (!isAlive(pid)) return "not running";
  if (!isOwned(pid, role)) return `PID reused by ${imageName(pid) ?? "another process"}; NOT killed`;
  try {
    killTree(pid);
    return "stopped";
  } catch (error) {
    return `kill failed: ${errorText(error)}`;
  }
}

export function adb(...args: string[]): string {
  return execFileSync("adb", args, { encoding: "utf8" }).replace(/\r/g, "");
}

/** Messaging API client with the token from the bot's .env. The token is never printed. */
export function lineClient(): messagingApi.MessagingApiClient {
  if (existsSync(".env")) process.loadEnvFile(".env");
  const channelAccessToken = process.env[PROFILE.bot.tokenEnv]?.trim();
  if (!channelAccessToken) throw new Error(`${PROFILE.bot.tokenEnv} is not set in .env`);
  return new messagingApi.MessagingApiClient({ channelAccessToken });
}

/**
 * GET status of an https URL, resolving the host via 1.1.1.1 instead of the OS resolver.
 * The OS resolver can cache the NXDOMAIN of a just-created trycloudflare host for minutes.
 */
export async function httpsStatusViaPublicDns(url: string, timeoutMs = 5000): Promise<number> {
  const resolver = new Resolver({ timeout: timeoutMs, tries: 1 });
  resolver.setServers(["1.1.1.1", "1.0.0.1"]);
  const { hostname } = new URL(url);
  const [address] = await resolver.resolve4(hostname);
  if (!address) throw new Error(`no A record for ${hostname}`);

  return new Promise((done, fail) => {
    const req = get(url, {
      timeout: timeoutMs,
      lookup: (_host, options, callback) => {
        if (typeof options === "object" && options.all) callback(null, [{ address, family: 4 }]);
        else callback(null, address, 4);
      },
    }, (res) => {
      res.resume();
      done(res.statusCode ?? 0);
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", fail);
  });
}

export function maskUserId(text: string): string {
  return text.replace(/U[0-9a-f]{28}([0-9a-f]{4})/g, "U…$1");
}

export function sleep(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
}

export function errorText(error: unknown): string {
  const body = error && typeof error === "object" && "body" in error ? ` ${String(error.body)}` : "";
  return `${error instanceof Error ? error.message : String(error)}${body}`;
}
