import { describe, expect, it, vi } from "vitest";
import { afterEach } from "vitest";
import { LineMessagingClient, RecordingLineGateway } from "../line-agent/line/client";
import { adBroadcaster, dailyAdBroadcast, parseBroadcastTime, retryKeyFor } from "./broadcast";
import type { Sponsor } from "./recommend";

afterEach(() => vi.unstubAllGlobals());

const sponsor: Sponsor = {
  id: "demo-insurance", category: "insurance",
  name: { ja: "デモ旅行保険", ko: "데모 여행자보험" }, copy: { ja: "通院も補償", ko: "병원비도 보장" },
  url: "https://example.com/insurance", period: { start: "2026-11-01", end: "2026-11-30" },
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

describe("parseBroadcastTime", () => {
  it("defaults to noon, reads HH:MM, and turns off with off", () => {
    expect(parseBroadcastTime(undefined)).toEqual({ hour: 12, minute: 0 });
    expect(parseBroadcastTime("09:30")).toEqual({ hour: 9, minute: 30 });
    expect(parseBroadcastTime("off")).toBeNull();
    expect(() => parseBroadcastTime("25:00")).toThrow();
  });
});

describe("retryKeyFor", () => {
  it("gives the same UUID for the same send and a new one for another", () => {
    expect(retryKeyFor("day:2026-11-29")).toMatch(uuid);
    expect(retryKeyFor("day:2026-11-29")).toBe(retryKeyFor("day:2026-11-29"));
    expect(retryKeyFor("day:2026-11-30")).not.toBe(retryKeyFor("day:2026-11-29"));
  });
});

describe("adBroadcaster", () => {
  it("broadcasts the sponsored card with the retry key", async () => {
    const line = new RecordingLineGateway();
    await adBroadcaster({ line, sponsors: async () => [sponsor], clock: () => "2026-11-29T03:00:00Z", flex: true })("key-1");
    expect(line.sent).toHaveLength(1);
    expect(line.sent[0]).toMatchObject({ to: "*", via: "broadcast" });
    expect(JSON.stringify(line.sent[0]?.message)).toContain("広告 · 광고");
  });

  it("sends nothing when no contract is active", async () => {
    const line = new RecordingLineGateway();
    await expect(adBroadcaster({ line, sponsors: async () => [], clock: () => "2026-11-29T03:00:00Z", flex: true })("key-1")).rejects.toThrow();
    expect(line.sent).toEqual([]);
  });
});

describe("dailyAdBroadcast", () => {
  const noon = { hour: 12, minute: 0 };

  it("sends once per day in the five minutes after the set time (UTC+9)", async () => {
    const send = vi.fn(async () => undefined);
    const daily = dailyAdBroadcast(noon, send);
    await daily.tick("2026-11-29T02:59:00Z"); // 11:59
    await daily.tick("2026-11-29T03:00:30Z"); // 12:00
    await daily.tick("2026-11-29T03:03:00Z"); // 12:03, already sent today
    await daily.tick("2026-11-30T03:06:00Z"); // next day 12:06, window passed
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(retryKeyFor("ansim-ad-broadcast:2026-11-29"));
  });

  it("does not send late when the server starts after the window", async () => {
    const send = vi.fn(async () => undefined);
    await dailyAdBroadcast(noon, send).tick("2026-11-29T06:00:00Z"); // 15:00
    expect(send).not.toHaveBeenCalled();
  });

  it("retries a failed send with the same key inside the window", async () => {
    const send = vi.fn().mockRejectedValueOnce(new Error("down")).mockResolvedValue(undefined);
    const daily = dailyAdBroadcast(noon, send);
    await daily.tick("2026-11-29T03:00:00Z");
    await daily.tick("2026-11-29T03:01:00Z");
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[0]).toEqual(send.mock.calls[1]);
  });
});

describe("LineMessagingClient.broadcast", () => {
  it("posts to the broadcast endpoint with the retry key and accepts 409 as already sent", async () => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 409 }));
    vi.stubGlobal("fetch", fetchMock);
    await new LineMessagingClient("token").broadcast([{ type: "text", text: "ad" }], "key-1");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.line.me/v2/bot/message/broadcast");
    expect((init.headers as Record<string, string>)["X-Line-Retry-Key"]).toBe("key-1");
    expect(JSON.parse(String(init.body))).toEqual({ messages: [{ type: "text", text: "ad" }] });
  });

  it("throws on a refused broadcast", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 400 })));
    await expect(new LineMessagingClient("token").broadcast([{ type: "text", text: "ad" }], "key-1")).rejects.toThrow(/400/u);
  });
});
