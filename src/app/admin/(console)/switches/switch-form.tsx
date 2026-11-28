"use client";

import { useActionState, useState } from "react";
import { setAiCalls } from "./actions";

export function SwitchForm({ enabled, returnTo }: { enabled: boolean; returnTo: string }) {
  const [state, action, pending] = useActionState(setAiCalls, { error: null });
  const [open, setOpen] = useState(false);

  if (!enabled) {
    return (
      <form action={action}>
        <input type="hidden" name="enabled" value="on" />
        <input type="hidden" name="returnTo" value={returnTo} />
        <button
          type="submit"
          disabled={pending}
          className="admin-button admin-button-primary"
          onClick={(event) => {
            if (!window.confirm("AI 전화를 다시 켤까요? 승인된 요청부터 바로 전화가 나갈 수 있습니다.")) event.preventDefault();
          }}
        >
          {pending ? "켜는 중…" : "AI 전화 다시 켜기"}
        </button>
      </form>
    );
  }

  if (!open) {
    return (
      <button type="button" className="admin-button admin-button-danger" onClick={() => setOpen(true)}>
        AI 전화 모두 끄기
      </button>
    );
  }

  return (
    <form action={action} className="grid w-full gap-2 sm:w-96">
      <input type="hidden" name="enabled" value="off" />
      <input type="hidden" name="returnTo" value={returnTo} />
      <label htmlFor="switch-reason" className="text-sm font-semibold">끄는 이유</label>
      <textarea
        id="switch-reason"
        name="reason"
        rows={2}
        maxLength={300}
        required
        autoFocus
        className="admin-input"
        placeholder="예: 잘못 걸린 전화 확인 중, 데모 전 점검"
        aria-invalid={!!state.error}
        aria-describedby={state.error ? "switch-error" : undefined}
      />
      {state.error && <p id="switch-error" role="alert" className="m-0 text-xs font-semibold text-[var(--admin-danger)]">{state.error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" className="admin-button admin-button-small" onClick={() => setOpen(false)}>취소</button>
        <button type="submit" disabled={pending} className="admin-button admin-button-small admin-button-danger">{pending ? "끄는 중…" : "지금 끄기"}</button>
      </div>
    </form>
  );
}
