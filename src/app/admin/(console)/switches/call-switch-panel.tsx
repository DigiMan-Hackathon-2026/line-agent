import { getLineAgentRuntime } from "@/modules/line-agent/runtime.server";
import { when } from "../format";
import { SwitchForm } from "./switch-form";

/** The emergency stop for AI calls, with who-knows-why history. Render only after requireAdmin(). */
export async function CallSwitchPanel({ returnTo }: { returnTo: string }) {
  const runtime = getLineAgentRuntime();
  const history = await runtime.switches.history("ai_calls", 5).catch(() => null);
  if (!history) {
    return (
      <section aria-labelledby="switch-title" className="admin-card p-4">
        <h2 id="switch-title" className="m-0 text-base font-bold">AI 전화 전체 스위치</h2>
        <p role="alert" className="m-0 mt-1 text-sm font-semibold text-[var(--admin-danger)]">
          스위치 상태를 읽지 못했습니다. DB에 마이그레이션 0012(admin_switch_events)가 적용됐는지 확인하세요.
        </p>
      </section>
    );
  }
  const current = history[0] ?? null;
  const enabled = current?.enabled ?? true;
  return (
    <section
      aria-labelledby="switch-title"
      className={`admin-card grid gap-3 p-4 ${enabled ? "" : "border-[var(--admin-danger)] bg-[var(--admin-danger-soft)]"}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="switch-title" className="m-0 flex items-center gap-2 text-base font-bold">
            AI 전화 전체 스위치
            <span className={`admin-badge ${enabled ? "admin-badge-ok" : "admin-badge-danger"}`}>{enabled ? "켜짐" : "꺼짐"}</span>
          </h2>
          <p className="m-0 mt-1 text-sm text-[var(--admin-muted)]">
            {enabled
              ? "끄면 에이전트가 AI 전화를 제안하지 않고, 이미 승인된 통화도 걸기 직전에 막습니다. 지금 진행 중인 통화는 끊지 않습니다."
              : `${current ? when(current.at) : ""}부터 꺼져 있습니다${current?.reason ? ` · ${current.reason}` : ""}`}
          </p>
        </div>
        <SwitchForm enabled={enabled} returnTo={returnTo} />
      </div>
      {history.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-[var(--admin-muted)]">바꾼 기록 {history.length}건</summary>
          <ol className="m-0 mt-2 grid list-none gap-1 p-0">
            {history.map((event) => (
              <li key={event.id} className="grid grid-cols-[84px_44px_1fr] gap-2">
                <time dateTime={event.at} className="text-[var(--admin-muted)]">{when(event.at)}</time>
                <span className={event.enabled ? "text-[var(--admin-ok)]" : "text-[var(--admin-danger)]"}>{event.enabled ? "켬" : "끔"}</span>
                <span className="min-w-0 break-words">{event.reason ?? ""}</span>
              </li>
            ))}
          </ol>
        </details>
      )}
    </section>
  );
}
