import type { Metadata } from "next";
import { Suspense } from "react";
import { requireAdmin } from "@/modules/admin/access.server";
import { readLineUsage, type DayUsage } from "@/modules/admin/line-usage/usage";
import { getLineAgentRuntime } from "@/modules/line-agent/runtime.server";
import { AutoRefresh } from "../auto-refresh";
import { clock } from "../format";

export const metadata: Metadata = { title: "LINE 발송량" };

const fmt = (value: number | null) => (value === null ? "–" : value.toLocaleString("ko-KR"));
const paid = (day: DayUsage) => (day.counts.push ?? 0) + (day.counts.multicast ?? 0) + (day.counts.broadcast ?? 0);
const dayLabel = (date: string) => `${Number(date.slice(4, 6))}/${Number(date.slice(6, 8))}`;

async function LineUsageView() {
  await requireAdmin();
  const runtime = getLineAgentRuntime();
  const token = runtime.config.accessToken;
  if (!token) {
    return (
      <div className="grid gap-5">
        <Header />
        <p className="admin-card m-0 p-6 text-sm text-[var(--admin-muted)]">
          LINE 채널 토큰(<code>LINE_CHANNEL_ACCESS_TOKEN</code>)이 없어 발송량을 볼 수 없습니다. 이 화면을 띄우는 컨테이너에 토큰을 넣어 주세요.
        </p>
      </div>
    );
  }

  const usage = await readLineUsage(token);
  const share = usage.limit && usage.used !== null ? usage.used / usage.limit : null;
  const tone = share === null ? "var(--admin-primary)" : share >= 1 ? "var(--admin-danger)" : share >= 0.8 ? "var(--admin-warn)" : "var(--admin-ok)";
  const left = usage.limit !== null && usage.used !== null ? Math.max(0, usage.limit - usage.used) : null;
  const overPace = usage.limit !== null && usage.projected !== null && usage.projected > usage.limit;
  const days = [...usage.days].reverse();
  const busiest = Math.max(1, ...days.map((day) => (day.counts.reply ?? 0) + paid(day)));
  const resets = `${Number(usage.resetsOn.slice(5, 7))}/${Number(usage.resetsOn.slice(8, 10))}`;

  return (
    <div className="grid gap-5">
      <AutoRefresh seconds={60} />
      <Header fetchedAt={usage.fetchedAt} />

      {usage.errors.length > 0 && (
        <p role="alert" className="m-0 rounded-lg bg-[var(--admin-warn-soft)] px-4 py-3 text-sm font-semibold text-[var(--admin-warn)]">
          LINE에서 일부 값을 받지 못했습니다: {usage.errors.slice(0, 3).join(", ")}
        </p>
      )}
      {overPace && (
        <p role="alert" className="m-0 rounded-lg bg-[var(--admin-danger-soft)] px-4 py-3 text-sm font-semibold text-[var(--admin-danger)]">
          지금 속도면 이번 달 약 {fmt(usage.projected)}건으로 한도 {fmt(usage.limit)}건을 넘깁니다. 한도를 넘으면 푸시가 실패하고, 답장(무료)만 나갑니다.
        </p>
      )}

      <section className="admin-card grid gap-4 p-5" aria-labelledby="quota-title">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="quota-title" className="m-0 text-sm font-semibold text-[var(--admin-muted)]">이번 달 유료 메시지</h2>
            <p className="m-0 mt-1 text-3xl font-bold">
              {fmt(usage.used)}
              <span className="text-lg font-semibold text-[var(--admin-muted)]"> / {usage.limitType === "none" ? "무제한" : fmt(usage.limit)}건</span>
            </p>
          </div>
          <p className="m-0 text-sm text-[var(--admin-muted)]">{resets}에 초기화</p>
        </div>
        {share !== null && (
          <div
            role="meter"
            aria-label="이번 달 한도 사용률"
            aria-valuemin={0}
            aria-valuemax={usage.limit ?? 0}
            aria-valuenow={usage.used ?? 0}
            className="h-2.5 overflow-hidden rounded-full bg-[var(--admin-primary-soft)]"
          >
            <div className="h-full rounded-full" style={{ width: `${Math.min(100, Math.max(1, Math.round(share * 100)))}%`, background: tone }} />
          </div>
        )}
        <dl className="m-0 grid grid-cols-3 gap-3 text-sm">
          <div>
            <dt className="text-[var(--admin-muted)]">남은 건수</dt>
            <dd className="m-0 mt-0.5 text-lg font-bold">{fmt(left)}</dd>
          </div>
          <div>
            <dt className="text-[var(--admin-muted)]">월말 예상</dt>
            <dd className={`m-0 mt-0.5 text-lg font-bold ${overPace ? "text-[var(--admin-danger)]" : ""}`}>{fmt(usage.projected)}</dd>
          </div>
          <div>
            <dt className="text-[var(--admin-muted)]">사용률</dt>
            <dd className="m-0 mt-0.5 text-lg font-bold">{share === null ? "–" : `${Math.round(share * 100)}%`}</dd>
          </div>
        </dl>
        <p className="m-0 text-xs text-[var(--admin-muted)]">
          사용자 메시지에 바로 답하는 <b>답장</b>은 무료입니다. 나중에 따로 보내는 <b>푸시</b>(통화 결과, 출발 알림 등)와 멀티캐스트·브로드캐스트만 한도에서 빠집니다.
        </p>
      </section>

      <section className="admin-card overflow-hidden" aria-labelledby="days-title">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--admin-line)] px-4 py-3">
          <h2 id="days-title" className="m-0 text-base font-bold">최근 7일 보낸 메시지</h2>
          <div className="flex gap-3 text-xs text-[var(--admin-muted)]">
            <span className="flex items-center gap-1"><span aria-hidden className="size-2.5 rounded-sm bg-[var(--admin-primary-soft)] ring-1 ring-[var(--admin-primary)]" />답장 (무료)</span>
            <span className="flex items-center gap-1"><span aria-hidden className="size-2.5 rounded-sm bg-[var(--admin-primary)]" />푸시 (유료)</span>
          </div>
        </div>
        <div className="relative overflow-x-auto">
          <table className="admin-table">
            <thead>
              <tr>
                <th scope="col">날짜</th>
                <th scope="col">답장</th>
                <th scope="col">푸시</th>
                <th scope="col"><span className="sr-only">막대</span></th>
              </tr>
            </thead>
            <tbody>
              {days.map((day) => {
                const replies = day.counts.reply ?? 0;
                const pushes = paid(day);
                return (
                  <tr key={day.date}>
                    <td className="whitespace-nowrap font-semibold">{dayLabel(day.date)}</td>
                    <td>{day.ready ? fmt(replies) : "집계 전"}</td>
                    <td className={pushes > 0 ? "font-semibold" : ""}>{day.ready ? fmt(pushes) : "–"}</td>
                    <td className="w-1/2 min-w-32">
                      {day.ready && (
                        <div aria-hidden className="flex h-2 gap-0.5">
                          {replies > 0 && <div className="h-full rounded-sm bg-[var(--admin-primary-soft)] ring-1 ring-[var(--admin-primary)]" style={{ width: `${(replies / busiest) * 100}%` }} />}
                          {pushes > 0 && <div className="h-full rounded-sm bg-[var(--admin-primary)]" style={{ width: `${(pushes / busiest) * 100}%` }} />}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="m-0 border-t border-[var(--admin-line)] px-4 py-2 text-xs text-[var(--admin-muted)]">LINE은 하루가 끝난 뒤에 날짜별 건수를 집계해서 오늘 값은 없고, 어제 값도 아직 「집계 전」일 수 있습니다.</p>
      </section>

      {usage.followers && (
        <section className="admin-card p-4" aria-labelledby="friends-title">
          <h2 id="friends-title" className="m-0 mb-3 text-base font-bold">친구 ({dayLabel(usage.followers.date)} 기준)</h2>
          <dl className="m-0 grid grid-cols-3 gap-3 text-sm">
            <div><dt className="text-[var(--admin-muted)]">친구</dt><dd className="m-0 mt-0.5 text-lg font-bold">{fmt(usage.followers.followers)}</dd></div>
            <div><dt className="text-[var(--admin-muted)]">메시지 받을 수 있음</dt><dd className="m-0 mt-0.5 text-lg font-bold">{fmt(usage.followers.targetedReaches)}</dd></div>
            <div><dt className="text-[var(--admin-muted)]">차단</dt><dd className="m-0 mt-0.5 text-lg font-bold">{fmt(usage.followers.blocks)}</dd></div>
          </dl>
        </section>
      )}
    </div>
  );
}

function Header({ fetchedAt }: { fetchedAt?: string }) {
  return (
    <div>
      <p className="admin-eyebrow">LINE 공식 계정</p>
      <h1 className="m-0 text-2xl font-bold">LINE 발송량</h1>
      <p className="mt-1 mb-0 text-sm text-[var(--admin-muted)]">
        {fetchedAt ? `${clock(fetchedAt)}에 LINE에서 받아 왔습니다. 1분마다 다시 확인합니다.` : "LINE에서 받아 온 이번 달 발송량입니다."}
      </p>
    </div>
  );
}

export default function LineUsagePage() {
  return (
    <Suspense fallback={<p role="status" className="text-sm text-[var(--admin-muted)]">LINE에서 받아 오는 중…</p>}>
      <LineUsageView />
    </Suspense>
  );
}
