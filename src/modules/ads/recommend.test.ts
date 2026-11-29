import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { FlexComponent, LineMessage } from "../line-agent/line/types";
import { activeSponsors, parseSponsors, recommendMessage, type Sponsor } from "./recommend";

const sponsor = (overrides: Partial<Sponsor> = {}): Sponsor => ({
  id: "demo-insurance",
  category: "insurance",
  name: { ja: "デモ旅行保険", ko: "데모 여행자보험" },
  copy: { ja: "旅行中の通院も補償", ko: "여행 중 병원비도 보장" },
  url: "https://example.com/insurance",
  period: { start: "2026-11-01", end: "2026-11-30" },
  ...overrides,
});
const clinic = sponsor({
  id: "demo-clinic", category: "clinic", foreignRegistration: "demo",
  name: { ja: "デモ美容クリニック", ko: "데모 피부과의원" }, url: "https://example.com/clinic",
});

function uris(message: LineMessage) {
  const walk = (node: FlexComponent): string[] => node.type === "box" ? node.contents.flatMap(walk)
    : node.type === "button" && node.action.type === "uri" ? [node.action.uri] : [];
  return message.type === "flex" && message.contents.type === "bubble" ? walk(message.contents.body!) : [];
}

describe("parseSponsors", () => {
  it("accepts a clinic only with a registration source", () => {
    expect(parseSponsors([sponsor(), clinic])).toHaveLength(2);
    expect(() => parseSponsors([{ ...clinic, foreignRegistration: undefined }])).toThrow(/demo-clinic/u);
  });

  it("accepts the shipped demo file, a registered clinic included", () => {
    const demo = parseSponsors(JSON.parse(readFileSync("data/ansim/sponsors.demo.json", "utf8")));
    expect(demo.map(({ category }) => category)).toEqual(["clinic", "insurance", "interpreter", "pharmacy"]);
  });

  it("rejects links that are not https", () => {
    expect(() => parseSponsors([sponsor({ url: "http://example.com" })])).toThrow(/demo-insurance/u);
  });
});

describe("activeSponsors", () => {
  it("keeps sponsors whose contract covers the day in Korea and Japan time", () => {
    const ended = sponsor({ id: "ended", period: { start: "2026-10-01", end: "2026-10-31" } });
    // 2026-11-30 15:30 UTC is already 2026-12-01 in UTC+9.
    expect(activeSponsors([sponsor(), ended], "2026-11-29T00:00:00Z").map(({ id }) => id)).toEqual(["demo-insurance"]);
    expect(activeSponsors([sponsor()], "2026-11-30T15:30:00Z")).toEqual([]);
  });
});

describe("recommendMessage", () => {
  it("labels every recommendation as an ad and links each sponsor", () => {
    const message = recommendMessage([clinic, sponsor()], true);
    const text = JSON.stringify(message);
    expect(text).toContain("広告 · 광고");
    expect(text).toContain("デモ · 시연");
    expect(text).toContain("広告費は確認結果に影響しません");
    expect(text).toContain("등록 확인: 시연 데이터");
    expect(uris(message)).toEqual(["https://example.com/clinic", "https://example.com/insurance"]);
  });

  it("lists the sponsors in plain text when cards are off", () => {
    const message = recommendMessage([sponsor()], false);
    expect(message.type === "text" && message.text).toMatch(/^広告 · 광고[\s\S]*デモ旅行保険[\s\S]*https:\/\/example\.com\/insurance/u);
  });

  it("says there is nothing to recommend when no contract is active", () => {
    const message = recommendMessage([], true);
    expect(message.type === "text" && message.text).toMatch(/^今おすすめできる広告はありません。/u);
  });
});
