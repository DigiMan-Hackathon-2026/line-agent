import { beforeEach, describe, expect, it } from "vitest";
import { clearLineUsageCache, lineDate, monthInKst, project, readLineUsage } from "./usage";

// 2026-11-29 04:30 in Seoul.
const nowMs = Date.parse("2026-11-28T19:30:00.000Z");

function fake(routes: Record<string, unknown>, calls: string[] = []): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input).replace("https://api.line.me/v2/bot", "");
    calls.push(url);
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer token-123456");
    if (!(url in routes)) return new Response("{}", { status: 403 });
    return Response.json(routes[url]);
  }) as typeof fetch;
}

beforeEach(() => clearLineUsageCache());

describe("LINE usage dates", () => {
  it("uses the UTC+9 calendar for days and the monthly reset", () => {
    expect(lineDate(nowMs)).toBe("20261129");
    expect(monthInKst(nowMs)).toEqual({ elapsedDays: 29, daysInMonth: 30, resetsOn: "2026-12-01" });
    expect(monthInKst(Date.parse("2026-12-31T16:00:00.000Z")).resetsOn).toBe("2027-02-01"); // already Jan 1 in Seoul
    expect(project(29, nowMs)).toBe(30);
    expect(project(null, nowMs)).toBeNull();
  });
});

describe("reading LINE usage", () => {
  const ready = (success: number) => ({ status: "ready", success });

  it("combines quota, consumption and the last days, and keeps ready days", async () => {
    const routes: Record<string, unknown> = {
      "/message/quota": { type: "limited", value: 500 },
      "/message/quota/consumption": { totalUsage: 4 },
      "/insight/followers?date=20261128": { status: "ready", followers: 12, targetedReaches: 11, blocks: 1 },
    };
    for (const date of ["20261128", "20261127"]) {
      routes[`/message/delivery/reply?date=${date}`] = ready(date === "20261128" ? 30 : 5);
      routes[`/message/delivery/push?date=${date}`] = ready(date === "20261128" ? 3 : 0);
      routes[`/message/delivery/multicast?date=${date}`] = ready(0);
      routes[`/message/delivery/broadcast?date=${date}`] = ready(0);
    }
    const calls: string[] = [];
    const usage = await readLineUsage("token-123456", { nowMs, fetcher: fake(routes, calls), days: 2 });
    expect(usage).toMatchObject({ limit: 500, limitType: "limited", used: 4, projected: 4, resetsOn: "2026-12-01", errors: [] });
    expect(usage.days.map((day) => [day.date, day.counts.reply, day.counts.push, day.ready])).toEqual([
      ["20261128", 30, 3, true],
      ["20261127", 5, 0, true],
    ]);
    expect(usage.followers).toMatchObject({ followers: 12, blocks: 1 });

    // Within a minute the whole answer is reused; later only quota and insight are asked again.
    await readLineUsage("token-123456", { nowMs: nowMs + 30_000, fetcher: fake(routes, calls), days: 2 });
    const before = calls.length;
    await readLineUsage("token-123456", { nowMs: nowMs + 120_000, fetcher: fake(routes, calls), days: 2 });
    expect(calls.slice(before).sort()).toEqual(["/insight/followers?date=20261128", "/message/quota", "/message/quota/consumption"]);
  });

  it("shows what it could not read and does not keep unfinished days", async () => {
    const routes: Record<string, unknown> = {
      "/message/quota": { type: "none" },
      "/message/delivery/reply?date=20261128": { status: "unready" },
      "/message/delivery/push?date=20261128": ready(0),
      "/message/delivery/multicast?date=20261128": ready(0),
      "/message/delivery/broadcast?date=20261128": ready(0),
    };
    const usage = await readLineUsage("token-123456", { nowMs, fetcher: fake(routes), days: 1 });
    expect(usage).toMatchObject({ limit: null, limitType: "none", used: null, followers: null });
    expect(usage.errors).toEqual(["/message/quota/consumption HTTP 403"]); // insight refusals are expected and hidden
    expect(usage.days[0]).toMatchObject({ ready: false, counts: { reply: null, push: 0 } });
  });
});
