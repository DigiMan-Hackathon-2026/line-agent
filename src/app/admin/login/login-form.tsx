"use client";

import { useActionState } from "react";
import branding from "@/modules/ansim/branding.json";
import { signIn } from "./actions";

export function LoginForm() {
  const [state, action, pending] = useActionState(signIn, { failed: false });
  return (
    <form action={action} className="admin-card mx-auto mt-24 grid max-w-sm gap-4 p-6">
      <div>
        <p className="admin-eyebrow">{branding.ko} 운영</p>
        <h1 className="text-xl font-bold">관리자 로그인</h1>
      </div>
      <label className="grid gap-1.5 text-sm font-semibold">
        관리자 토큰
        <input name="token" type="password" autoComplete="current-password" required className="admin-input" aria-invalid={state.failed} />
      </label>
      {state.failed && <p role="alert" className="text-sm text-[var(--admin-danger)]">토큰이 맞지 않습니다.</p>}
      <button type="submit" disabled={pending} className="admin-button admin-button-primary">{pending ? "확인 중…" : "로그인"}</button>
    </form>
  );
}
