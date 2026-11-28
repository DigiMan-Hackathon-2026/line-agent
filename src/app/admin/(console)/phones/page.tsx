import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { requireAdmin } from "@/modules/admin/access.server";
import { isMobilePhone, maskKoreanPhone } from "@/modules/admin/call-targets/phone";
import { CONSENT_LABELS, KIND_LABELS, type CallTarget } from "@/modules/admin/call-targets/types";
import { getLineAgentRuntime } from "@/modules/line-agent/runtime.server";
import { setCallable } from "./actions";

export const metadata: Metadata = { title: "AI 전화 번호부" };

type SearchParams = Promise<{ saved?: string; deleted?: string; error?: string }>;

const NOTICES: Record<string, { tone: "ok" | "danger"; text: string }> = {
  saved: { tone: "ok", text: "저장했습니다. AI 전화에 바로 반영됩니다." },
  deleted: { tone: "ok", text: "삭제했습니다." },
  consent: { tone: "danger", text: "동의함 상태인 번호만 AI 전화를 켤 수 있습니다. 먼저 수정에서 동의 내용을 적어 주세요." },
  conflict: { tone: "danger", text: "그사이 다른 관리자가 바꿨습니다. 화면을 새로 불러왔으니 다시 확인하세요." },
  not_found: { tone: "danger", text: "이미 삭제된 번호입니다." },
  duplicate_ref: { tone: "danger", text: "같은 참조 이름이 이미 있습니다." },
};

const CALL_MODES: Record<string, { label: string; tone: string }> = {
  kat: { label: "KAT 실제 통화", tone: "admin-badge-danger" },
  twilio: { label: "Twilio 실제 통화", tone: "admin-badge-danger" },
  simulator: { label: "시뮬레이터 (실제로 걸지 않음)", tone: "admin-badge-neutral" },
  off: { label: "꺼짐", tone: "admin-badge-neutral" },
};

const seoulTime = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** Seoul time as "11/29 14:05". */
function when(iso: string | null): string {
  if (!iso) return "";
  const part = Object.fromEntries(seoulTime.formatToParts(new Date(iso)).map((item) => [item.type, item.value]));
  return `${part.month}/${part.day} ${part.hour}:${part.minute}`;
}

function ConsentBadge({ target }: { target: CallTarget }) {
  const tone = target.consent === "consented" ? "admin-badge-ok" : target.consent === "revoked" ? "admin-badge-danger" : "admin-badge-warn";
  return (
    <div className="grid gap-0.5">
      <span className={`admin-badge ${tone} w-fit`}>{CONSENT_LABELS[target.consent]}</span>
      {target.consentedAt && <span className="text-xs text-[var(--admin-muted)]">{when(target.consentedAt)}</span>}
    </div>
  );
}

function CallSwitch({ target }: { target: CallTarget }) {
  const canTurnOn = target.consent === "consented";
  return (
    <form action={setCallable} className="flex items-center gap-2">
      <input type="hidden" name="id" value={target.id} />
      <input type="hidden" name="revision" value={target.revision} />
      {!target.callable && <input type="hidden" name="callable" value="on" />}
      <span className={`admin-badge ${target.callable ? "admin-badge-ok" : "admin-badge-neutral"}`}>{target.callable ? "켜짐" : "꺼짐"}</span>
      <button
        type="submit"
        className="admin-button admin-button-small"
        disabled={!target.callable && !canTurnOn}
        title={!target.callable && !canTurnOn ? "동의함 상태에서만 켤 수 있습니다" : undefined}
      >
        {target.callable ? "끄기" : "켜기"}
      </button>
    </form>
  );
}

async function PhoneBookView({ searchParams }: { searchParams: SearchParams }) {
  await requireAdmin();
  const params = await searchParams;
  const runtime = getLineAgentRuntime();
  const [targets, changes] = await Promise.all([runtime.callTargets.list(), runtime.callTargets.changes(15)]);
  const notice = NOTICES[params.error ?? (params.saved ? "saved" : params.deleted ? "deleted" : "")];
  const mode = CALL_MODES[runtime.config.calls] ?? CALL_MODES.off!;
  const callable = targets.filter((target) => target.callable).length;
  const managedRefs = new Set(targets.map((target) => target.phoneRef));
  const envRefs = Object.entries(runtime.config.phoneAllowlist);

  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="admin-eyebrow">KAT AI 전화</p>
          <h1 className="m-0 text-2xl font-bold">AI 전화 번호부</h1>
          <p className="mt-1 mb-0 text-sm text-[var(--admin-muted)]">AI가 걸 수 있는 번호입니다. AI 전화를 받기로 동의한 번호만 켤 수 있습니다.</p>
        </div>
        <Link href="/admin/phones/new" className="admin-button admin-button-primary">번호 추가</Link>
      </div>

      {notice && (
        <p role={notice.tone === "danger" ? "alert" : "status"} className={`m-0 rounded-lg px-4 py-3 text-sm font-semibold ${notice.tone === "ok" ? "bg-[var(--admin-ok-soft)] text-[var(--admin-ok)]" : "bg-[var(--admin-danger-soft)] text-[var(--admin-danger)]"}`}>
          {notice.text}
        </p>
      )}

      <dl className="m-0 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="admin-card min-w-0 p-4">
          <dt className="text-xs font-semibold text-[var(--admin-muted)]">통화 모드</dt>
          <dd className="m-0 mt-1.5"><span className={`admin-badge ${mode.tone} whitespace-normal`}>{mode.label}</span></dd>
        </div>
        <div className="admin-card min-w-0 p-4">
          <dt className="text-xs font-semibold text-[var(--admin-muted)]">등록된 번호</dt>
          <dd className="m-0 mt-1 text-2xl font-bold">{targets.length}</dd>
        </div>
        <div className="admin-card min-w-0 p-4">
          <dt className="text-xs font-semibold text-[var(--admin-muted)]">AI 전화 켜짐</dt>
          <dd className="m-0 mt-1 text-2xl font-bold text-[var(--admin-ok)]">{callable}</dd>
        </div>
        <div className="admin-card min-w-0 p-4">
          <dt className="text-xs font-semibold text-[var(--admin-muted)]">저장 위치</dt>
          <dd className="m-0 mt-1.5 text-sm font-semibold">
            {runtime.config.store === "postgres" ? "PostgreSQL" : <span className="admin-badge admin-badge-warn">메모리 · 재시작하면 사라짐</span>}
          </dd>
        </div>
      </dl>

      <section className="admin-card overflow-hidden" aria-labelledby="targets-title">
        <h2 id="targets-title" className="sr-only">번호 목록</h2>
        {targets.length === 0 ? (
          <div className="grid justify-items-center gap-2 px-6 py-12 text-center">
            <p className="m-0 font-semibold">아직 등록된 번호가 없습니다.</p>
            <p className="m-0 text-sm text-[var(--admin-muted)]">병원이나 팀원 테스트 번호를 추가하고, 동의를 받은 뒤 AI 전화를 켜세요.</p>
            <Link href="/admin/phones/new" className="admin-button admin-button-primary mt-2">첫 번호 추가</Link>
          </div>
        ) : (
          <div className="relative overflow-x-auto">
            <table className="admin-table">
              <thead>
                <tr>
                  <th scope="col">이름</th>
                  <th scope="col">구분</th>
                  <th scope="col">번호</th>
                  <th scope="col">동의</th>
                  <th scope="col">AI 전화</th>
                  <th scope="col"><span className="sr-only">수정</span></th>
                </tr>
              </thead>
              <tbody>
                {targets.map((target) => (
                  <tr key={target.id}>
                    <td className="min-w-40">
                      <div className="font-semibold">{target.nameKo}</div>
                      <div className="text-xs text-[var(--admin-muted)]">
                        {target.nameJa && <span lang="ja">{target.nameJa} · </span>}
                        <code>{target.phoneRef}</code>
                      </div>
                    </td>
                    <td className="whitespace-nowrap">{KIND_LABELS[target.kind]}</td>
                    <td className="whitespace-nowrap">
                      <span className="font-mono text-[13px]">{maskKoreanPhone(target.phone)}</span>
                      {isMobilePhone(target.phone) && <span className="admin-badge admin-badge-warn ml-1.5">휴대폰</span>}
                    </td>
                    <td><ConsentBadge target={target} /></td>
                    <td><CallSwitch target={target} /></td>
                    <td className="text-right"><Link href={`/admin/phones/${target.id}`} className="admin-link text-sm">수정</Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {envRefs.length > 0 && (
        <section className="admin-card p-4" aria-labelledby="env-title">
          <h2 id="env-title" className="m-0 text-base font-bold">배포 설정의 허용 목록</h2>
          <p className="mt-1 mb-3 text-sm text-[var(--admin-muted)]">
            LINE_AGENT_PHONE_ALLOWLIST에 있는 번호입니다. 여기서는 바꿀 수 없고, 같은 참조 이름을 번호부에 등록하면 번호부 설정이 우선합니다.
          </p>
          <ul className="m-0 grid list-none gap-2 p-0">
            {envRefs.map(([ref, phone]) => (
              <li key={ref} className="flex flex-wrap items-center gap-2 text-sm">
                <code>{ref}</code>
                <span className="font-mono text-[13px]">{/^\+82\d+$/.test(phone) ? maskKoreanPhone(phone) : "해외 번호"}</span>
                {managedRefs.has(ref) ? <span className="admin-badge admin-badge-neutral">번호부 설정 사용</span> : <span className="admin-badge admin-badge-ok">걸 수 있음</span>}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="admin-card p-4" aria-labelledby="log-title">
        <h2 id="log-title" className="m-0 mb-3 text-base font-bold">변경 기록</h2>
        {changes.length === 0 ? (
          <p className="m-0 text-sm text-[var(--admin-muted)]">아직 변경 기록이 없습니다.</p>
        ) : (
          <ol className="m-0 grid list-none gap-2 p-0">
            {changes.map((change) => (
              <li key={change.id} className="grid grid-cols-[76px_1fr] gap-3 text-sm">
                <time dateTime={change.at} className="text-[var(--admin-muted)]">{when(change.at)}</time>
                <span>{change.summary}</span>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}

export default function PhoneBookPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <Suspense fallback={<p role="status" className="text-sm text-[var(--admin-muted)]">불러오는 중…</p>}>
      <PhoneBookView searchParams={searchParams} />
    </Suspense>
  );
}
