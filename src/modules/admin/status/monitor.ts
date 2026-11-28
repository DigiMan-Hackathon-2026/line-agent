// Reads the Ansim monitor's /status JSON (scripts/ansim/monitor.mjs). The
// monitor runs next to the app (same machine or ECS task) and keeps the last
// hour of request stages plus its own webhook/LINE/Kusuri probes. Everything
// here is validated: a malformed field is dropped, not trusted.

export const STAGE_LABELS: Record<string, string> = {
  received: "수신", deduplication: "중복 확인", download: "사진 다운로드", ocr: "문자 인식", clinic_photo: "클리닉 사진 인식",
  drug_photo: "약 사진 인식", clinic_lookup: "클리닉 조회", kurinikku: "Kurinikku 조회", clinic_model: "클리닉 매칭 모델",
  drug_match: "약 매칭", drug_model: "약 매칭 모델", drug_info: "약 정보 조회", reply: "LINE 답장", total: "전체",
};

export const OUTCOME_LABELS: Record<string, string> = {
  ok: "성공", error: "실패", empty: "결과 없음", retry: "추가 확인 요청", partial: "일부 확인", unavailable: "조회 불가", duplicate: "중복", help: "안내",
};

export type MonitorProbe = { label: string; ok: boolean | null; at: string | null; failures: number };
export type MonitorMetrics = { requests: number; failures: number; replyFailures: number; retryPercent: number | null; p95: number | null };
export type MonitorStage = { stage: string; count: number; errors: number; p50: number | null; p95: number | null };
export type MonitorEvent = { id: string; at: string; stage: string; outcome: string; ms: number };
export type MonitorStatus = { probes: MonitorProbe[]; metrics: MonitorMetrics; stages: MonitorStage[] | null; events: MonitorEvent[] };

export type RecentRequest = { id: string; at: string; outcome: string | null; totalMs: number | null; steps: { stage: string; outcome: string; ms: number }[] };

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const count = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.round(value) : null);
const iso = (value: unknown): string | null => (typeof value === "string" && !Number.isNaN(Date.parse(value)) ? value : null);

export function parseMonitorStatus(input: unknown): MonitorStatus | null {
  if (!isObject(input) || !isObject(input.metrics) || !Array.isArray(input.probes) || !Array.isArray(input.events)) return null;
  const metrics = input.metrics;
  const probes = input.probes.flatMap((probe): MonitorProbe[] =>
    isObject(probe) && typeof probe.label === "string"
      ? [{ label: probe.label.slice(0, 80), ok: typeof probe.ok === "boolean" ? probe.ok : null, at: iso(probe.at), failures: count(probe.failures) ?? 0 }]
      : [],
  );
  const stages = Array.isArray(input.stages)
    ? input.stages.flatMap((stage): MonitorStage[] =>
        isObject(stage) && typeof stage.stage === "string" && Object.hasOwn(STAGE_LABELS, stage.stage)
          ? [{ stage: stage.stage, count: count(stage.count) ?? 0, errors: count(stage.errors) ?? 0, p50: count(stage.p50), p95: count(stage.p95) }]
          : [],
      )
    : null;
  const events = input.events.flatMap((event): MonitorEvent[] => {
    if (!isObject(event) || typeof event.id !== "string" || typeof event.stage !== "string" || typeof event.outcome !== "string") return [];
    const at = iso(event.at);
    const ms = count(event.ms);
    return at && ms !== null ? [{ id: event.id.slice(0, 36), at, stage: event.stage, outcome: event.outcome, ms }] : [];
  });
  return {
    probes,
    metrics: {
      requests: count(metrics.requests) ?? 0, failures: count(metrics.failures) ?? 0, replyFailures: count(metrics.replyFailures) ?? 0,
      retryPercent: count(metrics.retryPercent), p95: count(metrics.p95),
    },
    stages,
    events,
  };
}

/** Groups stage events by request, newest first: each request with its steps in order and its total. */
export function recentRequests(events: readonly MonitorEvent[], limit: number): RecentRequest[] {
  const byId = new Map<string, MonitorEvent[]>();
  for (const event of events) byId.set(event.id, [...(byId.get(event.id) ?? []), event]);
  return [...byId.entries()]
    .map(([id, list]) => {
      const ordered = [...list].sort((a, b) => a.at.localeCompare(b.at));
      const total = ordered.find((event) => event.stage === "total") ?? null;
      return {
        id,
        at: ordered[0]!.at,
        outcome: total?.outcome ?? null,
        totalMs: total?.ms ?? null,
        steps: ordered.filter((event) => event.stage !== "total").map(({ stage, outcome, ms }) => ({ stage, outcome, ms })),
      };
    })
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, limit);
}

export async function readMonitor(port: string | undefined, fetcher: typeof fetch = fetch): Promise<{ state: "off" } | { state: "down" } | { state: "ok"; status: MonitorStatus }> {
  if (!port || !/^\d{4,5}$/.test(port)) return { state: "off" };
  try {
    const response = await fetcher(`http://127.0.0.1:${port}/status`, { redirect: "error", signal: AbortSignal.timeout(2_000), cache: "no-store" });
    if (!response.ok) return { state: "down" };
    const status = parseMonitorStatus(await response.json());
    return status ? { state: "ok", status } : { state: "down" };
  } catch {
    return { state: "down" };
  }
}
