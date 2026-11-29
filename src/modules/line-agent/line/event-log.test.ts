import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { appendJsonLine, withEventLog, type EventLogEntry } from "./event-log";
import { RecordingLineGateway, type LineGateway } from "./client";
import type { LineEvent, LineMessage } from "./types";

const at = "2026-11-28T03:00:00.000Z";
const source = { type: "user" as const, userId: "U0000000000000000000000000000beef" };
const textEvent = (text: string, replyToken = "token-1"): LineEvent => ({
  type: "message", webhookEventId: "evt-1", timestamp: 0, replyToken, source, message: { type: "text", id: "m1", text },
});

function logged(handle: (line: LineGateway, event: LineEvent) => Promise<void>, line: LineGateway = new RecordingLineGateway()) {
  const entries: EventLogEntry[] = [];
  const handler = withEventLog(line, (wrapped) => ({ handleEvent: (event) => handle(wrapped, event) }), (entry) => entries.push(entry), () => at);
  return { handler, entries };
}

describe("withEventLog", () => {
  it("writes one entry with the text it received and the reply it sent", async () => {
    const reply: LineMessage[] = [{ type: "text", text: "first" }, { type: "text", text: "second" }];
    const { handler, entries } = logged((line, event) => line.reply("replyToken" in event ? event.replyToken : "", reply));
    await handler.handleEvent(textEvent("使い方"));
    expect(entries).toEqual([{ receivedAt: at, type: "message", text: "使い方", reply: "first\n\nsecond" }]);
  });

  it("still delivers the reply through the real gateway", async () => {
    const line = new RecordingLineGateway(() => at);
    const { handler } = logged((wrapped) => wrapped.reply("token-1", [{ type: "text", text: "hi" }]), line);
    await handler.handleEvent(textEvent("hello"));
    expect(line.sent.map(({ message }) => message)).toEqual([{ type: "text", text: "hi" }]);
  });

  it("records a failed reply as an error and rethrows it", async () => {
    const failing: LineGateway = { reply: () => Promise.reject(new Error("LINE reply failed (400)")), push: async () => undefined };
    const { handler, entries } = logged((line) => line.reply("token-1", [{ type: "text", text: "hi" }]), failing);
    await expect(handler.handleEvent(textEvent("hello"))).rejects.toThrow("LINE reply failed (400)");
    expect(entries).toEqual([{ receivedAt: at, type: "message", text: "hello", error: "LINE reply failed (400)" }]);
  });

  it("marks an event the handler did not answer as skipped", async () => {
    const { handler, entries } = logged(async () => undefined);
    await handler.handleEvent(textEvent("duplicate"));
    expect(entries).toEqual([{ receivedAt: at, type: "message", text: "duplicate", skipped: "no reply" }]);
  });

  it("logs postback data and never the user id", async () => {
    const { handler, entries } = logged(async () => undefined);
    await handler.handleEvent({ type: "postback", webhookEventId: "evt-2", timestamp: 0, replyToken: "t", source, postback: { data: "action=ping" } });
    expect(entries[0]).toMatchObject({ type: "postback", postbackData: "action=ping" });
    expect(JSON.stringify(entries)).not.toContain(source.userId);
  });

  it("keeps the replies of concurrent events apart", async () => {
    const { handler, entries } = logged(async (line, event) => {
      if (event.type !== "message" || event.message.type !== "text") return;
      await new Promise((resolve) => setTimeout(resolve, event.message.type === "text" && event.message.text === "slow" ? 20 : 0));
      await line.reply(event.replyToken, [{ type: "text", text: `re:${event.message.text}` }]);
    });
    await Promise.all([handler.handleEvent(textEvent("slow", "a")), handler.handleEvent(textEvent("fast", "b"))]);
    expect(entries.map(({ text, reply }) => [text, reply])).toEqual([["fast", "re:fast"], ["slow", "re:slow"]]);
  });
});

describe("appendJsonLine", () => {
  it("creates the folder and appends one JSON object per line", () => {
    const path = join(mkdtempSync(join(tmpdir(), "event-log-")), "logs", "webhook.jsonl");
    const append = appendJsonLine(path);
    append({ receivedAt: at, type: "message", text: "a", reply: "b" });
    append({ receivedAt: at, type: "follow", skipped: "no reply" });
    const lines = readFileSync(path, "utf8").trimEnd().split("\n").map((line) => JSON.parse(line));
    expect(lines).toEqual([{ receivedAt: at, type: "message", text: "a", reply: "b" }, { receivedAt: at, type: "follow", skipped: "no reply" }]);
  });
});
