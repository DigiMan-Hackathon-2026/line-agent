/** Pure helpers for the verify-bot scripts. No I/O here so they stay unit-testable. */

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LogEntry {
  receivedAt?: string;
  type?: string;
  text?: string;
  postbackData?: string;
  reply?: string;
  skipped?: string;
  error?: string;
  [key: string]: unknown;
}

export interface LogQuery {
  since: string;
  type: "message" | "postback";
  text?: string;
  postbackData?: string;
}

export function parseTunnelUrl(output: string): string | undefined {
  return output.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/)?.[0];
}

/** Center of a rich menu area, mapped from rich-menu pixels to screen pixels of the image view. */
export function richMenuTapPoint(
  area: Rect,
  menuSize: { width: number; height: number },
  view: Rect,
): { x: number; y: number } {
  const scaleX = view.width / menuSize.width;
  const scaleY = view.height / menuSize.height;
  return {
    x: Math.round(view.x + (area.x + area.width / 2) * scaleX),
    y: Math.round(view.y + (area.y + area.height / 2) * scaleY),
  };
}

function parseLine(line: string): LogEntry | undefined {
  try {
    return JSON.parse(line) as LogEntry;
  } catch {
    return undefined;
  }
}

/** First webhook log entry at or after `since` that matches the query. */
export function findLogEntry(lines: readonly string[], query: LogQuery): LogEntry | undefined {
  const since = Date.parse(query.since);
  return lines
    .map(parseLine)
    .find(
      (entry) =>
        entry !== undefined &&
        entry.receivedAt !== undefined &&
        Date.parse(entry.receivedAt) >= since &&
        entry.type === query.type &&
        (query.text === undefined || entry.text === query.text) &&
        (query.postbackData === undefined || entry.postbackData === query.postbackData),
    );
}

export function checkReply(entry: LogEntry, expected: RegExp): { ok: true } | { ok: false; reason: string } {
  if (entry.skipped) return { ok: false, reason: `event skipped (${entry.skipped})` };
  if (entry.error) return { ok: false, reason: `reply failed: ${entry.error}` };
  if (!entry.reply) return { ok: false, reason: "bot sent no reply" };
  if (!expected.test(entry.reply)) return { ok: false, reason: `reply "${entry.reply}" does not match ${expected}` };
  return { ok: true };
}

/** Lists fields whose current value differs from the generation-time profile. */
export function compareProfile(
  profile: Readonly<Record<string, string>>,
  current: Readonly<Record<string, string>>,
): string[] {
  return Object.keys(profile)
    .filter((key) => profile[key] !== current[key])
    .map((key) => `${key}: profile=${profile[key]} current=${current[key] ?? "(none)"}`);
}

export interface Profile {
  match: { platform: string; deviceId: string; deviceModel: string; lineVersion: string; botName: string };
  bot: {
    serverEntry: string;
    port: number;
    healthPath: string;
    webhookPath: string;
    logPath: string;
    tokenEnv: string;
    richMenuPostbacks: string[];
  };
}

const PROFILE_FIELDS: Record<string, "string" | "number" | "string[]"> = {
  "match.platform": "string",
  "match.deviceId": "string",
  "match.deviceModel": "string",
  "match.lineVersion": "string",
  "match.botName": "string",
  "bot.serverEntry": "string",
  "bot.port": "number",
  "bot.healthPath": "string",
  "bot.webhookPath": "string",
  "bot.logPath": "string",
  "bot.tokenEnv": "string",
  "bot.richMenuPostbacks": "string[]",
};

function hasType(value: unknown, type: "string" | "number" | "string[]"): boolean {
  if (type === "string[]") return Array.isArray(value) && value.every((v) => typeof v === "string");
  return typeof value === type;
}

/** The generation-time profile: the fenced json block in profile.md, checked field by field. */
export function parseProfile(markdown: string): Profile {
  const json = markdown.replace(/\r\n/g, "\n").match(/```json\n([\s\S]*?)\n```/)?.[1];
  if (!json) throw new Error("profile.md has no ```json block");
  const data = JSON.parse(json) as Record<string, Record<string, unknown> | undefined>;
  const bad = Object.entries(PROFILE_FIELDS)
    .filter(([path, type]) => {
      const [section, key] = path.split(".") as [string, string];
      return !hasType(data[section]?.[key], type);
    })
    .map(([path, type]) => `${path} (${type})`);
  if (bad.length) throw new Error(`profile.md json block is missing or has wrong types: ${bad.join(", ")}`);
  return data as unknown as Profile;
}

/** Minimal `--key value` / `--flag` parser for the helper scripts. */
export function parseArgs(argv: readonly string[]): Record<string, string | true> {
  const result: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!;
    if (!token.startsWith("--")) continue;
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith("--")) {
      result[token.slice(2)] = next;
      i++;
    } else {
      result[token.slice(2)] = true;
    }
  }
  return result;
}

const OWNED_IMAGES = { server: /^node(\.exe)?$/i, tunnel: /^cloudflared(\.exe)?$/i } as const;

/** True when a PID's image is what this skill starts in that role, so a reused PID is never killed. */
export function isOwnedImage(image: string | undefined, role: keyof typeof OWNED_IMAGES): boolean {
  return image !== undefined && OWNED_IMAGES[role].test(image);
}

interface MenuArea {
  action?: { type?: string; data?: string };
}

/** Postback data from `required` that no area of the rich menu sends. */
export function missingPostbacks(areas: readonly MenuArea[], required: readonly string[]): string[] {
  const sent = new Set(areas.filter((a) => a.action?.type === "postback").map((a) => a.action?.data));
  return required.filter((data) => !sent.has(data));
}
