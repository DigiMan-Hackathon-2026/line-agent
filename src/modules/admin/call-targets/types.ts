// Phone numbers the KAT AI caller may dial, kept by operators in the admin
// dashboard. A number can only be callable after the person or clinic agreed to
// take AI calls; the database enforces the same rule.
import { normalizeKoreanPhone } from "./phone";

export const TARGET_KINDS = ["clinic", "pharmacy", "restaurant", "test"] as const;
export type TargetKind = (typeof TARGET_KINDS)[number];

export const CONSENT_STATES = ["unverified", "consented", "revoked"] as const;
export type ConsentState = (typeof CONSENT_STATES)[number];

export type CallTarget = {
  id: string;
  /** What the agent asks for, e.g. "clinic-hongdae-id" or "demo-shop-a". */
  phoneRef: string;
  kind: TargetKind;
  nameKo: string;
  nameJa: string | null;
  /** HIRA/kurinikku clinic id when the number belongs to a listed clinic. */
  clinicRef: string | null;
  phone: string;
  consent: ConsentState;
  /** Who agreed and how, e.g. "원무과 김OO, 11/29 통화로 동의". */
  consentNote: string | null;
  consentedAt: string | null;
  callable: boolean;
  note: string | null;
  revision: number;
  createdAt: string;
  updatedAt: string;
};

export type CallTargetInput = Pick<CallTarget, "phoneRef" | "kind" | "nameKo" | "nameJa" | "clinicRef" | "phone" | "consent" | "consentNote" | "callable" | "note">;

export type CallTargetChange = {
  id: number;
  targetId: string;
  phoneRef: string;
  action: "create" | "update" | "delete";
  summary: string;
  at: string;
};

export const PHONE_REF = /^[a-z0-9][a-z0-9-]{1,62}$/;

export const KIND_LABELS: Record<TargetKind, string> = { clinic: "병원·의원", pharmacy: "약국", restaurant: "식당", test: "테스트(팀원)" };
export const CONSENT_LABELS: Record<ConsentState, string> = { unverified: "동의 확인 전", consented: "동의함", revoked: "동의 철회" };

export type FieldErrors = Partial<Record<keyof CallTargetInput, string>>;

function text(form: FormData, key: string, max: number): string | null {
  const value = form.get(key);
  if (typeof value !== "string") return null;
  const trimmed = value.trim().replace(/\s+/g, " ");
  return trimmed ? trimmed.slice(0, max) : null;
}

/** Reads the add/edit form. Errors are Korean sentences for the operator. */
export function parseCallTargetForm(form: FormData): { input: CallTargetInput; errors: null } | { input: null; errors: FieldErrors } {
  const errors: FieldErrors = {};
  const phoneRef = (text(form, "phoneRef", 64) ?? "").toLowerCase();
  if (!PHONE_REF.test(phoneRef)) errors.phoneRef = "영문 소문자, 숫자, -로 2~63자를 입력하세요.";
  const kind = text(form, "kind", 20) as TargetKind | null;
  if (!kind || !TARGET_KINDS.includes(kind)) errors.kind = "구분을 고르세요.";
  const nameKo = text(form, "nameKo", 120);
  if (!nameKo) errors.nameKo = "이름을 입력하세요.";
  const rawPhone = text(form, "phone", 40) ?? "";
  const phone = normalizeKoreanPhone(rawPhone);
  if (!phone) errors.phone = "KAT로 걸 수 있는 국내 번호가 아닙니다. 예: 02-123-4567, 010-1234-5678";
  const consent = text(form, "consent", 20) as ConsentState | null;
  if (!consent || !CONSENT_STATES.includes(consent)) errors.consent = "동의 상태를 고르세요.";
  const consentNote = text(form, "consentNote", 300);
  const callable = form.get("callable") === "on";
  if (callable && consent !== "consented") errors.callable = "동의함 상태에서만 AI 전화를 켤 수 있습니다.";
  if (consent === "consented" && !consentNote) errors.consentNote = "누가, 언제, 어떻게 동의했는지 적어 주세요.";
  if (Object.keys(errors).length > 0) return { input: null, errors };
  return {
    input: {
      phoneRef, kind: kind!, nameKo: nameKo!, nameJa: text(form, "nameJa", 120), clinicRef: text(form, "clinicRef", 120),
      phone: phone!, consent: consent!, consentNote, callable, note: text(form, "note", 500),
    },
    errors: null,
  };
}
