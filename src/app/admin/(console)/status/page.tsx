import type { Metadata } from "next";
import { Suspense } from "react";
import { getRuntimeDatabasePool } from "@/db/runtime.server";
import { requireAdmin } from "@/modules/admin/access.server";
import { readCheckTargets, runChecks, type CheckState, type ModuleCheck } from "@/modules/admin/status/checks";
import { OUTCOME_LABELS, readMonitor, recentRequests, STAGE_LABELS, type MonitorProbe } from "@/modules/admin/status/monitor";
import { getLineAgentRuntime } from "@/modules/line-agent/runtime.server";
import { AutoRefresh } from "../auto-refresh";
import { clock } from "../format";

export const metadata: Metadata = { title: "서비스 상태" };

const STATE: Record<CheckState, { label: string; tone: string; dot: string }> = {
  ok: { label: "정상", tone: "admin-badge-ok", dot: "bg-[var(--admin-ok)]" },
  down: { label: "응답 없음", tone: "admin-badge-danger", dot: "bg-[var(--admin-danger)]" },
  off: { label: "사용 안 함", tone: "admin-badge-neutral", dot: "bg-[var(--admin-line)]" },
};

const BAD_OUTCOMES = new Set(["error", "unavailable"]);
const ms = (value: number | null) => (value === null ? "–" : value >= 1000 ? `${(value / 1000).toFixed(1)}초` : `${value}ms`);

function probeState(probe: MonitorProbe): CheckState {
  return probe.ok === true ? "ok" : probe.ok === false ? "down" : "off";
}

function CheckRow({ check }: { check: ModuleCheck }) {
  const state = STATE[check.state];
  return (
    <li className="flex items-center gap-3 border-b border-[var(--admin-line)] px-4 py-3 last:border-b-0">
      <span aria-hidden className={`size-2.5 shrink-0 rounded-full ${state.dot}`} />
      <div className="min-w-0 flex-1">
        <div className="font-semibold">{check.label}</div>
        <div className="truncate text-xs text-[var(--admin-muted)]">{check.role}{check.detail ? ` · ${check.detail}` : ""}</div>
      </div>
      {check.ms !== null && check.state === "ok" && <span className="text-xs text-[var(--admin-muted)]">{ms(check.ms)}</span>}
      <span className={`admin-badge ${state.tone}`}>{state.label}</span>
    </li>
  );
}

async function StatusView() {
  await requireAdmin();
  const runtime = getLineAgentRuntime();
  const pool = runtime.config.store === "postgres" ? getRuntimeDatabasePool() : null;
  const database = pool
    ? async () => {
        try {
          await pool.query("select 1");
        } catch {
          throw new Error("DB 응답 없음");
        }
      }
    : null;
  const [checks, monitor] = await Promise.all([
    runChecks(readCheckTargets(process.env, { bridgePort: runtime.config.bridgePort, database })),
    readMonitor(process.env.ANSIM_MONITOR_PORT),
  ]);
  const checkedAt = new Date().toISOString();
  const status = monitor.state === "ok" ? monitor.status : null;
  const probes = status?.probes ?? [];
  const failing = [...checks.filter((check) => check.state === "down").map((check) => check.label), ...probes.filter((probe) => probe.failures >= 2).map((probe) => probe.label)];
  const requests = status ? recentRequests(status.events, 12) : [];
  const env = process.env;
  const settings: [string, string][] = [
    ["환경", runtime.config.appEnv],
    ["통화", { kat: "KAT 실제 통화", twilio: "Twilio 실제 통화", simulator: "시뮬레이터", off: "꺼짐" }[runtime.config.calls]],
    ["저장소", runtime.config.store === "postgres" ? "PostgreSQL" : "메모리"],
    ["LINE 연결", runtime.config.accessToken ? "채널 토큰 있음" : "기록용 (LINE에 보내지 않음)"],
    ["클리닉 사진 인식", env.ANSIM_CLINIC_VISION === "on" ? "켜짐" : "꺼짐"],
    ["약 사진 인식", env.ANSIM_KUSURI_OCR === "on" ? "켜짐" : "꺼짐"],
    ["카드 형식", env.ANSIM_CARD_STYLE === "flex" ? "Flex 카드" : "텍스트"],
    ["AI 전화 스위치", runtime.callSwitch.stopped ? "꺼짐" : "켜짐"],
    ["하루 통화 한도", `전체 ${runtime.config.callLimits.perDay}통 · 1인 ${runtime.config.callLimits.perRequesterPerDay}통`],
  ];

  return (
    <div className="grid gap-5">
      <AutoRefresh seconds={15} />
      <div>
        <p className="admin-eyebrow">운영</p>
        <h1 className="m-0 text-2xl font-bold">서비스 상태</h1>
        <p className="mt-1 mb-0 text-sm text-[var(--admin-muted)]">{clock(checkedAt)}에 확인했습니다. 15초마다 다시 확인합니다.</p>
      </div>

      <p
        role={failing.length ? "alert" : "status"}
        className={`m-0 rounded-lg px-4 py-3 text-sm font-semibold ${failing.length ? "bg-[var(--admin-danger-soft)] text-[var(--admin-danger)]" : "bg-[var(--admin-ok-soft)] text-[var(--admin-ok)]"}`}
      >
        {failing.length ? `확인이 필요합니다: ${failing.join(", ")}` : "모든 연결이 정상입니다."}
      </p>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="admin-card overflow-hidden" aria-labelledby="modules-title">
          <h2 id="modules-title" className="m-0 border-b border-[var(--admin-line)] px-4 py-3 text-base font-bold">모듈 연결</h2>
          <ul className="m-0 list-none p-0">
            {checks.map((check) => <CheckRow key={check.key} check={check} />)}
          </ul>
        </section>

        <section className="admin-card overflow-hidden" aria-labelledby="probes-title">
          <h2 id="probes-title" className="m-0 border-b border-[var(--admin-line)] px-4 py-3 text-base font-bold">LINE·외부 점검 (모니터)</h2>
          {monitor.state !== "ok" ? (
            <p className="m-0 px-4 py-6 text-sm text-[var(--admin-muted)]">
              {monitor.state === "off" ? "모니터가 설정되지 않았습니다 (ANSIM_MONITOR_PORT)." : "모니터에 연결할 수 없습니다. 모니터 컨테이너를 확인하세요."}
            </p>
          ) : probes.length === 0 ? (
            <p className="m-0 px-4 py-6 text-sm text-[var(--admin-muted)]">모니터에 설정된 점검이 없습니다.</p>
          ) : (
            <ul className="m-0 list-none p-0">
              {probes.map((probe) => (
                <CheckRow
                  key={probe.label}
                  check={{
                    key: probe.label, label: probe.label, role: probe.at ? `${clock(probe.at)} 점검` : "점검 대기",
                    state: probeState(probe), ms: null, detail: probe.failures > 0 ? `연속 ${probe.failures}회 실패` : null,
                  }}
                />
              ))}
            </ul>
          )}
        </section>
      </div>

      {status && (
        <>
          <section aria-labelledby="metrics-title" className="grid gap-3">
            <h2 id="metrics-title" className="m-0 text-base font-bold">최근 1시간 LINE 요청</h2>
            <dl className="m-0 grid grid-cols-2 gap-3 lg:grid-cols-5">
              {[
                { label: "처리 완료", value: String(status.metrics.requests), tone: "" },
                { label: "처리 실패", value: String(status.metrics.failures), tone: status.metrics.failures ? "text-[var(--admin-danger)]" : "" },
                { label: "답장 전송 실패", value: String(status.metrics.replyFailures), tone: status.metrics.replyFailures ? "text-[var(--admin-danger)]" : "" },
                { label: "다시 찍기·일부 확인", value: status.metrics.retryPercent === null ? "–" : `${status.metrics.retryPercent}%`, tone: "" },
                { label: "응답 시간 p95", value: ms(status.metrics.p95), tone: "" },
              ].map((item) => (
                <div key={item.label} className="admin-card min-w-0 p-4">
                  <dt className="text-xs font-semibold text-[var(--admin-muted)]">{item.label}</dt>
                  <dd className={`m-0 mt-1 text-2xl font-bold ${item.tone}`}>{item.value}</dd>
                </div>
              ))}
            </dl>
          </section>

          {status.stages && status.stages.length > 0 && (
            <section className="admin-card overflow-hidden" aria-labelledby="stages-title">
              <h2 id="stages-title" className="m-0 border-b border-[var(--admin-line)] px-4 py-3 text-base font-bold">단계별 처리 시간</h2>
              <div className="relative overflow-x-auto">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th scope="col">단계</th>
                      <th scope="col">횟수</th>
                      <th scope="col">실패</th>
                      <th scope="col">p50</th>
                      <th scope="col">p95</th>
                      <th scope="col"><span className="sr-only">p95 막대</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {(() => {
                      const slowest = Math.max(1, ...status.stages.filter((stage) => stage.stage !== "total").map((stage) => stage.p95 ?? 0));
                      return status.stages.map((stage) => (
                        <tr key={stage.stage}>
                          <td className="whitespace-nowrap font-semibold">{STAGE_LABELS[stage.stage]}</td>
                          <td>{stage.count}</td>
                          <td className={stage.errors ? "font-semibold text-[var(--admin-danger)]" : ""}>{stage.errors}</td>
                          <td className="whitespace-nowrap">{ms(stage.p50)}</td>
                          <td className="whitespace-nowrap">{ms(stage.p95)}</td>
                          <td className="w-1/3 min-w-28">
                            {stage.stage !== "total" && (
                              <div aria-hidden className="h-1.5 rounded-full bg-[var(--admin-primary-soft)]">
                                <div className="h-1.5 rounded-full bg-[var(--admin-primary)]" style={{ width: `${Math.max(2, Math.round(((stage.p95 ?? 0) / slowest) * 100))}%` }} />
                              </div>
                            )}
                          </td>
                        </tr>
                      ));
                    })()}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          <section className="admin-card overflow-hidden" aria-labelledby="recent-title">
            <h2 id="recent-title" className="m-0 border-b border-[var(--admin-line)] px-4 py-3 text-base font-bold">최근 요청</h2>
            {requests.length === 0 ? (
              <p className="m-0 px-4 py-6 text-sm text-[var(--admin-muted)]">최근 1시간 동안 실제 LINE 요청이 없습니다.</p>
            ) : (
              <ul className="m-0 list-none p-0">
                {requests.map((request) => (
                  <li key={request.id} className="grid gap-1.5 border-b border-[var(--admin-line)] px-4 py-3 last:border-b-0">
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <time dateTime={request.at} className="text-[var(--admin-muted)]">{clock(request.at)}</time>
                      <code className="text-xs text-[var(--admin-muted)]">{request.id.slice(0, 8)}</code>
                      {request.outcome && (
                        <span className={`admin-badge ${BAD_OUTCOMES.has(request.outcome) ? "admin-badge-danger" : request.outcome === "ok" ? "admin-badge-ok" : "admin-badge-warn"}`}>
                          {OUTCOME_LABELS[request.outcome] ?? request.outcome}
                        </span>
                      )}
                      {request.totalMs !== null && <span className="font-semibold">{ms(request.totalMs)}</span>}
                    </div>
                    <ol className="m-0 flex list-none flex-wrap gap-1 p-0">
                      {request.steps.map((step, index) => (
                        <li key={index} className={`admin-badge ${BAD_OUTCOMES.has(step.outcome) ? "admin-badge-danger" : "admin-badge-neutral"} font-normal`}>
                          {STAGE_LABELS[step.stage] ?? step.stage} {ms(step.ms)}
                        </li>
                      ))}
                    </ol>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}

      <section className="admin-card p-4" aria-labelledby="settings-title">
        <h2 id="settings-title" className="m-0 mb-3 text-base font-bold">현재 설정</h2>
        <dl className="m-0 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
          {settings.map(([label, value]) => (
            <div key={label} className="flex justify-between gap-3 border-b border-[var(--admin-line)] pb-2">
              <dt className="text-[var(--admin-muted)]">{label}</dt>
              <dd className="m-0 text-right font-semibold">{value}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}

export default function StatusPage() {
  return (
    <Suspense fallback={<p role="status" className="text-sm text-[var(--admin-muted)]">확인하는 중…</p>}>
      <StatusView />
    </Suspense>
  );
}
