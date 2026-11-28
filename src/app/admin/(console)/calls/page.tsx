import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { requireAdmin } from "@/modules/admin/access.server";
import { readRecordDays } from "@/modules/admin/call-records/recorder";
import type { BoardCall } from "@/modules/line-agent/call-board";
import { getLineAgentRuntime } from "@/modules/line-agent/runtime.server";
import { seoulDate, seoulInstant } from "@/modules/line-agent/time";
import type { CallOutcomeKind } from "@/modules/line-agent/types";
import { AutoRefresh } from "../auto-refresh";
import { CallSwitchPanel } from "../switches/call-switch-panel";
import { CarrierBadge, ResultBadge } from "./badges";
import { duration, when } from "../format";

export const metadata: Metadata = { title: "통화 기록" };

type SearchParams = Promise<{ ref?: string; result?: string }>;

const FILTERS: { key: CallOutcomeKind | "failed" | null; label: string }[] = [
  { key: null, label: "전체" },
  { key: "confirmed", label: "예약 확정" },
  { key: "alternate_offered", label: "다른 시간 제안" },
  { key: "walk_in", label: "바로 방문 가능" },
  { key: "declined", label: "거절" },
  { key: "unknown", label: "확인 필요" },
  { key: "failed", label: "연결 실패" },
];

const PHASE_LABELS: Record<BoardCall["phase"], string> = { placing: "거는 중", ringing: "신호 가는 중", talking: "통화 중", ended: "끝", failed: "실패" };

function filterHref(ref: string | null, result: string | null): string {
  const params = new URLSearchParams();
  if (ref) params.set("ref", ref);
  if (result) params.set("result", result);
  const query = params.toString();
  return query ? `/admin/calls?${query}` : "/admin/calls";
}

async function CallLog({ searchParams }: { searchParams: SearchParams }) {
  await requireAdmin();
  const params = await searchParams;
  const ref = params.ref && /^[a-z0-9][a-z0-9-]{1,62}$/.test(params.ref) ? params.ref : null;
  const result = FILTERS.find((filter) => filter.key === params.result)?.key ?? null;
  const runtime = getLineAgentRuntime();
  const now = new Date().toISOString();
  const today = seoulInstant(seoulDate(now), 0, 0);
  const [records, stats, lineCallsToday] = await Promise.all([
    runtime.callRecords.list({ phoneRef: ref, outcome: result, limit: 100 }),
    runtime.callRecords.stats(today),
    runtime.store.countCallsSince(today, null).catch(() => null),
  ]);
  const live = runtime.board.list().filter((call) => call.phase !== "ended" && call.phase !== "failed");
  const days = readRecordDays(process.env.ADMIN_CALL_RECORD_DAYS);
  const livePhase = new Map(live.map((call) => [call.attemptId, PHASE_LABELS[call.phase]]));

  return (
    <div className="grid gap-5">
      {live.length > 0 && <AutoRefresh seconds={4} />}
      <div>
        <p className="admin-eyebrow">KAT AI 전화</p>
        <h1 className="m-0 text-2xl font-bold">통화 기록</h1>
        <p className="mt-1 mb-0 text-sm text-[var(--admin-muted)]">AI가 건 전화와 그 결과입니다. 기록과 대본은 {days}일 동안 보관합니다.</p>
      </div>

      <CallSwitchPanel returnTo="/admin/calls" />

      {live.length > 0 && (
        <section className="admin-card border-[var(--admin-primary)] p-4" aria-labelledby="live-title">
          <h2 id="live-title" className="m-0 mb-3 flex items-center gap-2 text-base font-bold">
            <span aria-hidden className="size-2 animate-pulse rounded-full bg-[var(--admin-danger)]" />
            지금 진행 중인 통화
          </h2>
          <ul className="m-0 grid list-none gap-2 p-0">
            {live.map((call) => (
              <li key={call.attemptId} className="flex flex-wrap items-center gap-3 text-sm">
                <span className="admin-badge admin-badge-neutral">{PHASE_LABELS[call.phase]}</span>
                <Link href={`/admin/calls/${call.attemptId}`} className="admin-link">{call.restaurantNameKo}</Link>
                <span className="text-[var(--admin-muted)]">{duration(new Date(call.placedAt).toISOString(), now)} 경과</span>
                {call.turns.length > 0 && <span className="min-w-0 flex-1 truncate text-[var(--admin-muted)]">「{call.turns.at(-1)!.text}」</span>}
              </li>
            ))}
          </ul>
        </section>
      )}

      <dl className="m-0 grid grid-cols-2 gap-3 lg:grid-cols-5">
        {[
          { label: "오늘 건 전화", value: stats.total, tone: "" },
          { label: "연결됨", value: stats.connected, tone: "" },
          { label: "예약 확정", value: stats.confirmed, tone: "text-[var(--admin-ok)]" },
          { label: "연결 실패", value: stats.failed, tone: stats.failed > 0 ? "text-[var(--admin-danger)]" : "" },
        ].map((item) => (
          <div key={item.label} className="admin-card min-w-0 p-4">
            <dt className="text-xs font-semibold text-[var(--admin-muted)]">{item.label}</dt>
            <dd className={`m-0 mt-1 text-2xl font-bold ${item.tone}`}>{item.value}</dd>
          </div>
        ))}
        <div className="admin-card col-span-2 min-w-0 p-4 lg:col-span-1">
          <dt className="text-xs font-semibold text-[var(--admin-muted)]">오늘 한도 (LINE 사용자)</dt>
          <dd className="m-0 mt-1 text-2xl font-bold">
            {lineCallsToday ?? "–"}
            <span className="text-base font-semibold text-[var(--admin-muted)]"> / {runtime.config.callLimits.perDay}</span>
          </dd>
        </div>
      </dl>

      <div className="flex flex-wrap items-center gap-2">
        {FILTERS.map((filter) => (
          <Link
            key={filter.label}
            href={filterHref(ref, filter.key)}
            aria-current={filter.key === result ? "page" : undefined}
            className={`admin-button admin-button-small ${filter.key === result ? "border-[var(--admin-primary)] bg-[var(--admin-primary-soft)] text-[var(--admin-primary)]" : ""}`}
          >
            {filter.label}
          </Link>
        ))}
        {ref && (
          <Link href={filterHref(null, result)} className="admin-badge admin-badge-neutral ml-auto no-underline" aria-label={`${ref} 필터 지우기`}>
            <code>{ref}</code> ✕
          </Link>
        )}
      </div>

      <section className="admin-card overflow-hidden" aria-label="통화 목록">
        {records.length === 0 ? (
          <div className="grid justify-items-center gap-1 px-6 py-12 text-center">
            <p className="m-0 font-semibold">{ref || result ? "조건에 맞는 통화가 없습니다." : "아직 AI가 건 전화가 없습니다."}</p>
            <p className="m-0 text-sm text-[var(--admin-muted)]">통화를 걸면 여기에 결과와 대본이 남습니다.</p>
          </div>
        ) : (
          <div className="relative overflow-x-auto">
            <table className="admin-table">
              <thead>
                <tr>
                  <th scope="col">시각</th>
                  <th scope="col">대상</th>
                  <th scope="col">경로</th>
                  <th scope="col">결과</th>
                  <th scope="col">통화 시간</th>
                  <th scope="col">요약</th>
                </tr>
              </thead>
              <tbody>
                {records.map((record) => (
                  <tr key={record.attemptId}>
                    <td className="whitespace-nowrap text-[var(--admin-muted)]">
                      <Link href={`/admin/calls/${record.attemptId}`} className="admin-link">{when(record.placedAt)}</Link>
                    </td>
                    <td className="min-w-40">
                      <div className="font-semibold">{record.targetName}</div>
                      <div className="text-xs text-[var(--admin-muted)]">
                        <code>{record.phoneRef}</code>
                        {record.phoneMasked && <span className="font-mono"> · {record.phoneMasked}</span>}
                      </div>
                    </td>
                    <td><CarrierBadge carrier={record.carrier} /></td>
                    <td><ResultBadge record={record} liveLabel={livePhase.get(record.attemptId) ?? null} /></td>
                    <td className="whitespace-nowrap">{record.answeredAt ? duration(record.answeredAt, record.endedAt) : "–"}</td>
                    <td className="max-w-80 min-w-48 text-[var(--admin-muted)]">
                      <span className="line-clamp-2">{record.error ?? record.outcomeSummary ?? ""}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

export default function CallLogPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <Suspense fallback={<p role="status" className="text-sm text-[var(--admin-muted)]">불러오는 중…</p>}>
      <CallLog searchParams={searchParams} />
    </Suspense>
  );
}
