import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  checkReply,
  compareProfile,
  findLogEntry,
  isOwnedImage,
  missingPostbacks,
  parseArgs,
  parseProfile,
  parseTunnelUrl,
  richMenuTapPoint,
} from "./lib.js";

describe("parseTunnelUrl", () => {
  it("extracts the quick tunnel URL from cloudflared output", () => {
    const log = "INF |  https://matthew-ethical-parker-unable.trycloudflare.com  |\nINF Registered";
    assert.equal(parseTunnelUrl(log), "https://matthew-ethical-parker-unable.trycloudflare.com");
  });

  it("returns undefined before the URL is printed", () => {
    assert.equal(parseTunnelUrl("INF Starting tunnel"), undefined);
  });
});

describe("richMenuTapPoint", () => {
  const view = { x: 0, y: 1679, width: 1080, height: 364 };
  const size = { width: 2500, height: 843 };

  it("maps a full-size area to the center of the image view", () => {
    const area = { x: 0, y: 0, width: 2500, height: 843 };
    assert.deepEqual(richMenuTapPoint(area, size, view), { x: 540, y: 1861 });
  });

  it("maps a right-half area proportionally", () => {
    const area = { x: 1250, y: 0, width: 1250, height: 843 };
    assert.deepEqual(richMenuTapPoint(area, size, view), { x: 810, y: 1861 });
  });
});

describe("findLogEntry", () => {
  const lines = [
    JSON.stringify({ receivedAt: "2026-11-26T22:04:57.737Z", type: "message", text: "hello", reply: "old" }),
    JSON.stringify({ receivedAt: "2026-11-26T22:10:00.000Z", type: "postback", postbackData: "action=ping", reply: "pong" }),
    JSON.stringify({ receivedAt: "2026-11-26T22:10:05.000Z", type: "message", text: "hello", reply: "new" }),
    "not json",
  ];

  it("finds the first matching entry at or after `since`", () => {
    const entry = findLogEntry(lines, { since: "2026-11-26T22:05:00Z", type: "message", text: "hello" });
    assert.equal(entry?.reply, "new");
  });

  it("matches postback data", () => {
    const entry = findLogEntry(lines, { since: "2026-11-26T22:05:00Z", type: "postback", postbackData: "action=ping" });
    assert.equal(entry?.reply, "pong");
  });

  it("ignores entries before `since`", () => {
    assert.equal(findLogEntry(lines, { since: "2026-11-26T23:00:00Z", type: "message", text: "hello" }), undefined);
  });
});

describe("checkReply", () => {
  const pattern = /^Hello from bot! \d{4}-\d{2}-\d{2}T/;

  it("passes when a reply matching the pattern was sent without error", () => {
    assert.deepEqual(checkReply({ reply: "Hello from bot! 2026-11-26T22:04:57.737Z" }, pattern), { ok: true });
  });

  it("fails on a reply error", () => {
    const result = checkReply({ reply: "Hello from bot! 2026-11-26T22:04:57.737Z", error: "400" }, pattern);
    assert.equal(result.ok, false);
  });

  it("fails on a duplicate skip or missing reply", () => {
    assert.equal(checkReply({ skipped: "duplicate" }, pattern).ok, false);
    assert.equal(checkReply({}, pattern).ok, false);
  });

  it("fails when the reply does not match", () => {
    assert.equal(checkReply({ reply: "Hi from bot! 2026-11-26T22:04:57.737Z" }, pattern).ok, false);
  });
});

describe("compareProfile", () => {
  const profile = { platform: "win32", deviceId: "R3KYB00KQJP", lineVersion: "26.19.0" };

  it("reports no mismatches for the same environment", () => {
    assert.deepEqual(compareProfile(profile, { ...profile }), []);
  });

  it("lists every field that differs", () => {
    const current = { platform: "darwin", deviceId: "R3KYB00KQJP", lineVersion: "26.20.0" };
    assert.deepEqual(compareProfile(profile, current), [
      "platform: profile=win32 current=darwin",
      "lineVersion: profile=26.19.0 current=26.20.0",
    ]);
  });
});

describe("parseArgs", () => {
  it("reads --key value pairs and bare flags", () => {
    assert.deepEqual(parseArgs(["--dir", "a b", "--json", "--since", "2026"]), { dir: "a b", json: true, since: "2026" });
  });

  it("ignores positional tokens", () => {
    assert.deepEqual(parseArgs(["start", "--x", "1"]), { x: "1" });
  });
});

describe("parseProfile", () => {
  const profile = {
    match: { platform: "win32", deviceId: "R3KYB00KQJP", deviceModel: "SM-S931N", lineVersion: "26.19.0", botName: "devtest" },
    bot: {
      serverEntry: "src/server.ts", port: 3000, healthPath: "/healthz", webhookPath: "/webhook",
      logPath: "logs/webhook.jsonl", tokenEnv: "LINE_CHANNEL_ACCESS_TOKEN", richMenuPostbacks: ["action=ping"],
    },
  };
  const md = (json: unknown) => `# profile\n\n\`\`\`json\n${JSON.stringify(json, null, 2)}\n\`\`\`\n`;

  it("reads the fenced json block", () => {
    assert.deepEqual(parseProfile(md(profile)), profile);
  });

  it("accepts CRLF line endings", () => {
    assert.deepEqual(parseProfile(md(profile).replaceAll("\n", "\r\n")), profile);
  });

  it("names a missing field", () => {
    const broken = { ...profile, bot: { ...profile.bot, port: "3000" } };
    assert.throws(() => parseProfile(md(broken)), /bot\.port/);
  });

  it("fails without a json block", () => {
    assert.throws(() => parseProfile("# profile\n"), /json block/);
  });
});

describe("isOwnedImage", () => {
  it("matches the image names this skill starts", () => {
    assert.equal(isOwnedImage("node.exe", "server"), true);
    assert.equal(isOwnedImage("node", "server"), true);
    assert.equal(isOwnedImage("cloudflared.exe", "tunnel"), true);
  });

  it("rejects a reused PID that belongs to another program", () => {
    assert.equal(isOwnedImage("chrome.exe", "server"), false);
    assert.equal(isOwnedImage("node.exe", "tunnel"), false);
    assert.equal(isOwnedImage(undefined, "server"), false);
  });
});

describe("missingPostbacks", () => {
  const areas = [
    { action: { type: "postback", data: "action=ping" } },
    { action: { type: "uri", uri: "https://example.com" } },
  ];

  it("returns nothing when every required postback is in the menu", () => {
    assert.deepEqual(missingPostbacks(areas, ["action=ping"]), []);
  });

  it("lists required postback data the menu lacks", () => {
    assert.deepEqual(missingPostbacks(areas, ["action=ping", "action=help"]), ["action=help"]);
  });
});
