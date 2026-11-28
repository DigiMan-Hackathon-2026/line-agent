import { describe, expect, it } from "vitest";
import { readCheckTargets, runChecks } from "./checks";
import { parseMonitorStatus, readMonitor, recentRequests, type MonitorEvent } from "./monitor";

const id = "0b7f6c1e-1111-4222-8333-944455556666";
const other = "1b7f6c1e-1111-4222-8333-944455556666";

function event(overrides: Partial<MonitorEvent>): MonitorEvent {
  return { id, at: "2026-11-29T05:00:00.000Z", stage: "download", outcome: "ok", ms: 120, ...overrides };
}

function fakeFetch(routes: Record<string, () => Response | Promise<Response>>): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = String(input);
    const route = routes[url];
    if (!route) throw new TypeError("fetch failed");
    return route();
  }) as typeof fetch;
}

describe("monitor status", () => {
  it("keeps valid fields and drops the rest", () => {
    const parsed = parseMonitorStatus({
      probes: [{ label: "로컬 앱 웹훅", ok: true, at: "2026-11-29T05:00:00.000Z", failures: 0 }, { ok: true }, "x"],
      metrics: { requests: 4, failures: 1, replyFailures: 0, retryPercent: 25, p95: 2100 },
      stages: [{ stage: "ocr", count: 3, errors: 1, p50: 800, p95: 1200 }, { stage: "<script>", count: 1 }],
      events: [event({}), { id, stage: "ocr", outcome: "ok", at: "not a date", ms: 1 }],
    });
    expect(parsed?.probes).toHaveLength(1);
    expect(parsed?.stages).toEqual([{ stage: "ocr", count: 3, errors: 1, p50: 800, p95: 1200 }]);
    expect(parsed?.events).toHaveLength(1);
    expect(parsed?.metrics.retryPercent).toBe(25);
    expect(parseMonitorStatus({ probes: [] })).toBeNull();
    // An older monitor without per-stage numbers still parses.
    expect(parseMonitorStatus({ probes: [], metrics: {}, events: [] })?.stages).toBeNull();
  });

  it("groups stage events into requests, newest first", () => {
    const requests = recentRequests(
      [
        event({ stage: "total", outcome: "retry", ms: 2400, at: "2026-11-29T05:00:03.000Z" }),
        event({ stage: "drug_photo", outcome: "partial", ms: 1800, at: "2026-11-29T05:00:02.000Z" }),
        event({ stage: "download", ms: 300, at: "2026-11-29T05:00:00.500Z" }),
        event({ id: other, stage: "reply", outcome: "error", ms: 90, at: "2026-11-29T05:01:00.000Z" }),
      ],
      10,
    );
    expect(requests.map((request) => request.id)).toEqual([other, id]);
    expect(requests[1]).toMatchObject({ outcome: "retry", totalMs: 2400, steps: [{ stage: "download" }, { stage: "drug_photo", outcome: "partial" }] });
    expect(requests[0]).toMatchObject({ outcome: null, totalMs: null });
  });

  it("reports an unset, unreachable or broken monitor", async () => {
    expect(await readMonitor(undefined)).toEqual({ state: "off" });
    expect(await readMonitor("13164", fakeFetch({}))).toEqual({ state: "down" });
    expect(await readMonitor("13164", fakeFetch({ "http://127.0.0.1:13164/status": () => Response.json({ nope: true }) }))).toEqual({ state: "down" });
    const ok = await readMonitor("13164", fakeFetch({ "http://127.0.0.1:13164/status": () => Response.json({ probes: [], metrics: {}, events: [] }) }));
    expect(ok.state).toBe("ok");
  });
});

describe("module checks", () => {
  it("checks each configured module and marks the rest off", async () => {
    const targets = readCheckTargets(
      { ANSIM_KURINIKKU_URL: "http://127.0.0.1:8000/v1", ANSIM_KUSURI_URL: "http://127.0.0.1:8100", ANSIM_MATCHING_URL: "http://127.0.0.1:8101", LINE_AGENT_CALLS: "simulator" },
      { bridgePort: 8787, database: null },
    );
    expect(targets.kurinikku).toBe("http://127.0.0.1:8000");
    const checks = await runChecks(
      targets,
      fakeFetch({
        "http://127.0.0.1:8000/healthz": () => Response.json({ status: "ok" }),
        "http://127.0.0.1:8100/health": () => Response.json({ ok: true, kr_products: 14643, kr_source: "식약처 의약품 제품 허가정보" }),
        "http://127.0.0.1:8101/openapi.json": () => new Response("nope", { status: 503 }),
      }),
    );
    const byKey = Object.fromEntries(checks.map((check) => [check.key, check]));
    expect(byKey.database).toMatchObject({ state: "off", detail: "메모리 저장소 사용 중" });
    expect(byKey.kurinikku?.state).toBe("ok");
    expect(byKey.kusuri).toMatchObject({ state: "ok", detail: "식약처 의약품 제품 허가정보 · 제품 14,643개" });
    expect(byKey.matching).toMatchObject({ state: "down", detail: "HTTP 503" });
    expect(byKey.voice?.state).toBe("off");
  });

  it("explains failures without echoing addresses", async () => {
    const checks = await runChecks({
      kurinikku: "http://127.0.0.1:8000", kusuri: null, matching: null, voiceBridge: "http://127.0.0.1:8787",
      database: async () => {
        throw new Error("DB 응답 없음");
      },
    }, fakeFetch({}));
    const byKey = Object.fromEntries(checks.map((check) => [check.key, check]));
    expect(byKey.kurinikku).toMatchObject({ state: "down", detail: "연결할 수 없음" });
    expect(byKey.voice).toMatchObject({ state: "down", detail: "연결할 수 없음" });
    expect(byKey.database).toMatchObject({ state: "down", detail: "DB 응답 없음" });
  });
});
