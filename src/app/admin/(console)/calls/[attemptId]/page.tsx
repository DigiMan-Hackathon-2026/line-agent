import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { requireAdmin } from "@/modules/admin/access.server";
import type { TranscriptTurn } from "@/modules/line-agent/outcome";
import { getLineAgentRuntime } from "@/modules/line-agent/runtime.server";
import { AutoRefresh } from "../../auto-refresh";
import { clock, duration, when } from "../../format";
import { CarrierBadge, ResultBadge } from "../badges";

export const metadata: Metadata = { title: "통화 상세" };

type Params = Promise<{ attemptId: string }>;

/** Outcome times are ISO instants; anything else is shown as given. */
function slot(value: string): string {
  return Number.isNaN(Date.parse(value)) ? value : when(value);
}

function Transcript({ turns }: { turns: TranscriptTurn[] }) {
  if (turns.length === 0) return <p className="m-0 text-sm text-[var(--admin-muted)]">남은 대본이 없습니다.</p>;
  return (
    <ol className="m-0 grid list-none gap-2 p-0">
      {turns.map((turn, index) => (
        <li key={index} className={`flex ${turn.speaker === "ai" ? "justify-start" : "justify-end"}`}>
          <div className={`max-w-[85%] rounded-xl px-3 py-2 text-sm ${turn.speaker === "ai" ? "bg-[var(--admin-primary-soft)]" : "border border-[var(--admin-line)] bg-[var(--admin-surface)]"}`}>
            <span className="mb-0.5 block text-xs font-semibold text-[var(--admin-muted)]">{turn.speaker === "ai" ? "AI" : "상대"}</span>
            {turn.text}
          </div>
        </li>
      ))}
    </ol>
  );
}

async function CallDetail({ params }: { params: Params }) {
  await requireAdmin();
  const { attemptId } = await params;
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(attemptId)) notFound();
  const runtime = getLineAgentRuntime();
  const [record, targets] = await Promise.all([
    runtime.callRecords.get(attemptId),
    runtime.callTargets.list(),
  ]);
  if (!record) notFound();
  const board = runtime.board.get(attemptId);
  const live = board !== null && board.phase !== "ended" && board.phase !== "failed";
  const turns = live ? board.turns : record.transcript;
  const managed = targets.find((item) => item.phoneRef === record.phoneRef) ?? null;

  const facts: [string, React.ReactNode][] = [
    ["건 시각", `${when(record.placedAt)} (${clock(record.placedAt)})`],
    ["받은 시각", record.answeredAt ? clock(record.answeredAt) : "–"],
    ["끝난 시각", record.endedAt ? clock(record.endedAt) : live ? "통화 중" : "–"],
    ["통화 시간", record.answeredAt ? duration(record.answeredAt, record.endedAt) : "–"],
    ["번호", record.phoneMasked ? <span className="font-mono">{record.phoneMasked}</span> : record.carrier === "simulator" ? "걸지 않음 (시뮬레이터)" : "–"],
    [
      "참조 이름",
      managed ? <Link href={`/admin/phones/${managed.id}`} className="admin-link"><code>{record.phoneRef}</code></Link> : <code>{record.phoneRef}</code>,
    ],
  ];
  if (record.partySize !== null) facts.push(["인원", `${record.partySize}명`]);
  if (record.offeredTime) facts.push(["제안받은 시간", slot(record.offeredTime)]);
  if (record.confirmedTime) facts.push(["확정 시간", slot(record.confirmedTime)]);

  return (
    <>
      {live && <AutoRefresh seconds={3} />}
      <div>
        <Link href="/admin/calls" className="admin-link text-sm">← 통화 기록</Link>
        <h1 className="m-0 mt-2 flex flex-wrap items-center gap-2 text-2xl font-bold">
          {record.targetName}
          <ResultBadge record={record} liveLabel={live ? "통화 중" : null} />
          <CarrierBadge carrier={record.carrier} />
        </h1>
      </div>

      {record.status === "lost" && (
        <p role="alert" className="m-0 rounded-lg bg-[var(--admin-warn-soft)] px-4 py-3 text-sm font-semibold text-[var(--admin-warn)]">
          통화는 끝났지만 대본이 오지 않았습니다. 예약이 잡혔을 수 있으니 상대에게 직접 확인하세요.
        </p>
      )}
      {record.error && (
        <p role="alert" className="m-0 rounded-lg bg-[var(--admin-danger-soft)] px-4 py-3 text-sm font-semibold text-[var(--admin-danger)]">
          발신 실패: {record.error}
        </p>
      )}

      <div className="grid gap-4 lg:grid-cols-[300px_1fr]">
        <section className="admin-card grid content-start gap-4 p-4" aria-labelledby="facts-title">
          <h2 id="facts-title" className="m-0 text-base font-bold">통화 정보</h2>
          {record.outcomeSummary && <p className="m-0 rounded-lg bg-[var(--admin-bg)] p-3 text-sm">{record.outcomeSummary}</p>}
          <dl className="m-0 grid grid-cols-[92px_1fr] gap-x-3 gap-y-2 text-sm">
            {facts.map(([label, value]) => (
              <div key={label} className="contents">
                <dt className="text-[var(--admin-muted)]">{label}</dt>
                <dd className="m-0 min-w-0 break-words">{value}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="admin-card grid content-start gap-3 p-4" aria-labelledby="transcript-title">
          <h2 id="transcript-title" className="m-0 flex items-center gap-2 text-base font-bold">
            대본
            {live && <span className="admin-badge admin-badge-danger">실시간</span>}
          </h2>
          <Transcript turns={turns} />
        </section>
      </div>
    </>
  );
}

export default function CallDetailPage({ params }: { params: Params }) {
  return (
    <div className="grid gap-4">
      <Suspense fallback={<p role="status" className="text-sm text-[var(--admin-muted)]">불러오는 중…</p>}>
        <CallDetail params={params} />
      </Suspense>
    </div>
  );
}
