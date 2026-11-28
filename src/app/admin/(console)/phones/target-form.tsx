"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { CONSENT_LABELS, CONSENT_STATES, KIND_LABELS, TARGET_KINDS } from "@/modules/admin/call-targets/types";
import type { FormState } from "./actions";

export type TargetFormValues = {
  id?: string;
  revision?: number;
  phoneRef: string;
  kind: string;
  nameKo: string;
  nameJa: string;
  clinicRef: string;
  phone: string;
  consent: string;
  consentNote: string;
  callable: boolean;
  note: string;
};

type Props = {
  action: (previous: FormState, form: FormData) => Promise<FormState>;
  initial: TargetFormValues;
  submitLabel: string;
};

function Field({ label, name, hint, error, children }: { label: string; name: string; hint?: string; error?: string; children: React.ReactNode }) {
  return (
    <div className="grid content-start gap-1.5">
      <label htmlFor={name} className="text-sm font-semibold">{label}</label>
      {children}
      {error ? (
        <p id={`${name}-error`} className="m-0 text-xs font-semibold text-[var(--admin-danger)]">{error}</p>
      ) : hint ? (
        <p id={`${name}-hint`} className="m-0 text-xs text-[var(--admin-muted)]">{hint}</p>
      ) : null}
    </div>
  );
}

export function TargetForm({ action, initial, submitLabel }: Props) {
  const [state, formAction, pending] = useActionState(action, { errors: {}, message: null, values: null, attempt: 0 });
  const echoed = state.values;
  const value = (key: Exclude<keyof TargetFormValues, "callable" | "id" | "revision">) => echoed?.[key] ?? initial[key];
  const [consent, setConsent] = useState(value("consent"));
  const errors = state.errors;
  const described = (name: string, hint: boolean) => (errors[name as keyof typeof errors] ? `${name}-error` : hint ? `${name}-hint` : undefined);

  return (
    <form key={state.attempt} action={formAction} className="admin-card grid gap-5 p-5" noValidate>
      {initial.id && <input type="hidden" name="id" value={initial.id} />}
      {initial.revision && <input type="hidden" name="revision" value={initial.revision} />}

      {state.message && (
        <p role="alert" className="m-0 rounded-lg bg-[var(--admin-danger-soft)] px-4 py-3 text-sm font-semibold text-[var(--admin-danger)]">{state.message}</p>
      )}

      <fieldset className="m-0 grid gap-4 border-0 p-0 sm:grid-cols-2">
        <legend className="mb-3 p-0 text-base font-bold">어디로 거는 번호인가요</legend>
        <Field label="이름 (한국어)" name="nameKo" error={errors.nameKo}>
          <input id="nameKo" name="nameKo" defaultValue={value("nameKo")} required maxLength={120} className="admin-input" aria-invalid={!!errors.nameKo} aria-describedby={described("nameKo", false)} placeholder="홍대아이디의원" />
        </Field>
        <Field label="이름 (일본어, 선택)" name="nameJa" error={errors.nameJa}>
          <input id="nameJa" name="nameJa" lang="ja" defaultValue={value("nameJa")} maxLength={120} className="admin-input" placeholder="ホンデid医院" />
        </Field>
        <Field label="구분" name="kind" error={errors.kind}>
          <select id="kind" name="kind" defaultValue={value("kind")} className="admin-input" aria-invalid={!!errors.kind}>
            {TARGET_KINDS.map((kind) => <option key={kind} value={kind}>{KIND_LABELS[kind]}</option>)}
          </select>
        </Field>
        <Field label="전화번호" name="phone" hint="국내 번호만 됩니다. 1588 같은 대표번호는 KAT로 걸 수 없습니다." error={errors.phone}>
          <input id="phone" name="phone" type="tel" inputMode="tel" autoComplete="off" defaultValue={value("phone")} required className="admin-input font-mono" aria-invalid={!!errors.phone} aria-describedby={described("phone", true)} placeholder="02-123-4567" />
        </Field>
        <Field label="참조 이름" name="phoneRef" hint="에이전트가 이 번호를 찾을 때 쓰는 이름입니다. 예: clinic-hongdae-id" error={errors.phoneRef}>
          <input id="phoneRef" name="phoneRef" defaultValue={value("phoneRef")} required pattern="[a-z0-9][a-z0-9\-]{1,62}" className="admin-input font-mono" aria-invalid={!!errors.phoneRef} aria-describedby={described("phoneRef", true)} placeholder="clinic-hongdae-id" />
        </Field>
        <Field label="심평원·kurinikku 기관 ID (선택)" name="clinicRef" hint="클리닉 카드와 이어 붙일 때 씁니다." error={errors.clinicRef}>
          <input id="clinicRef" name="clinicRef" defaultValue={value("clinicRef")} maxLength={120} className="admin-input font-mono" aria-describedby={described("clinicRef", true)} />
        </Field>
      </fieldset>

      <fieldset className="m-0 grid gap-4 border-0 border-t border-[var(--admin-line)] p-0 pt-5">
        <legend className="float-left mb-3 p-0 text-base font-bold">AI 전화 동의</legend>
        <div className="clear-both grid gap-2">
          <div className="flex flex-wrap gap-2">
            {CONSENT_STATES.map((state) => (
              <label key={state} className={`admin-button admin-button-small ${consent === state ? "border-[var(--admin-primary)] bg-[var(--admin-primary-soft)] text-[var(--admin-primary)]" : ""}`}>
                <input type="radio" name="consent" value={state} checked={consent === state} onChange={() => setConsent(state)} className="sr-only" />
                {CONSENT_LABELS[state]}
              </label>
            ))}
          </div>
          {errors.consent && <p className="m-0 text-xs font-semibold text-[var(--admin-danger)]">{errors.consent}</p>}
        </div>
        <Field label="동의 내용" name="consentNote" hint="누가, 언제, 어떻게 동의했는지 적습니다. 예: 원무과 담당자, 11/29 전화로 동의" error={errors.consentNote}>
          <textarea id="consentNote" name="consentNote" defaultValue={value("consentNote")} rows={2} maxLength={300} className="admin-input" aria-invalid={!!errors.consentNote} aria-describedby={described("consentNote", true)} />
        </Field>
        <label className="flex items-start gap-3 rounded-lg border border-[var(--admin-line)] p-3">
          <input type="checkbox" name="callable" defaultChecked={echoed ? echoed.callable === "on" : initial.callable} disabled={consent !== "consented"} className="mt-1 size-4 accent-[var(--admin-primary)]" />
          <span className="grid gap-0.5">
            <span className="text-sm font-semibold">AI 전화 켜기</span>
            <span className="text-xs text-[var(--admin-muted)]">
              {consent === "consented" ? "켜면 KAT AI가 이 번호로 실제 전화를 걸 수 있습니다." : "동의함을 고르면 켤 수 있습니다."}
            </span>
          </span>
        </label>
        {errors.callable && <p className="m-0 text-xs font-semibold text-[var(--admin-danger)]">{errors.callable}</p>}
      </fieldset>

      <Field label="메모 (선택)" name="note">
        <textarea id="note" name="note" defaultValue={value("note")} rows={2} maxLength={500} className="admin-input" placeholder="진료 시간, 일본어 가능 직원 여부 등" />
      </Field>

      <div className="flex flex-wrap justify-end gap-2 border-t border-[var(--admin-line)] pt-4">
        <Link href="/admin/phones" className="admin-button">취소</Link>
        <button type="submit" disabled={pending} className="admin-button admin-button-primary">{pending ? "저장 중…" : submitLabel}</button>
      </div>
    </form>
  );
}
