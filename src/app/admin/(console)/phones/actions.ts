"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/modules/admin/access.server";
import { parseCallTargetForm, type CallTargetInput, type FieldErrors } from "@/modules/admin/call-targets/types";
import { getLineAgentRuntime } from "@/modules/line-agent/runtime.server";

export type FormState = { errors: FieldErrors; message: string | null; values: Record<string, string> | null; attempt: number };

/** React resets a form after its action runs; the form refills from these. */
function echo(form: FormData): Record<string, string> {
  return Object.fromEntries([...form.entries()].filter((entry): entry is [string, string] => typeof entry[1] === "string" && !entry[0].startsWith("$")));
}

const FAILURES = {
  duplicate_ref: "같은 참조 이름이 이미 있습니다. 다른 참조 이름을 쓰세요.",
  conflict: "그사이 다른 관리자가 이 번호를 바꿨습니다. 새로고침한 뒤 다시 저장하세요.",
  not_found: "이 번호는 이미 삭제됐습니다.",
} as const;

function revision(form: FormData): number {
  const value = Number(form.get("revision"));
  return Number.isInteger(value) && value >= 1 ? value : -1;
}

async function saved(): Promise<void> {
  await getLineAgentRuntime().phoneBook.refresh();
  revalidatePath("/admin/phones");
}

function failed(previous: FormState, form: FormData, errors: FieldErrors, message: string): FormState {
  return { errors, message, values: echo(form), attempt: previous.attempt + 1 };
}

export async function createTarget(previous: FormState, form: FormData): Promise<FormState> {
  await requireAdmin();
  const parsed = parseCallTargetForm(form);
  if (!parsed.input) return failed(previous, form, parsed.errors, "입력값을 확인하세요.");
  const result = await getLineAgentRuntime().callTargets.create(randomUUID().replace(/-/g, ""), parsed.input, new Date().toISOString());
  if (!result.ok) return failed(previous, form, result.reason === "duplicate_ref" ? { phoneRef: FAILURES.duplicate_ref } : {}, FAILURES[result.reason]);
  await saved();
  redirect("/admin/phones?saved=1");
}

export async function updateTarget(previous: FormState, form: FormData): Promise<FormState> {
  await requireAdmin();
  const id = String(form.get("id") ?? "");
  const parsed = parseCallTargetForm(form);
  if (!parsed.input) return failed(previous, form, parsed.errors, "입력값을 확인하세요.");
  const result = await getLineAgentRuntime().callTargets.update(id, parsed.input, revision(form), new Date().toISOString());
  if (!result.ok) return failed(previous, form, result.reason === "duplicate_ref" ? { phoneRef: FAILURES.duplicate_ref } : {}, FAILURES[result.reason]);
  await saved();
  redirect("/admin/phones?saved=1");
}

/** The list's one-click switch. Turning calls on still needs consent on record. */
export async function setCallable(form: FormData): Promise<void> {
  await requireAdmin();
  const runtime = getLineAgentRuntime();
  const target = await runtime.callTargets.get(String(form.get("id") ?? ""));
  if (!target) redirect("/admin/phones?error=not_found");
  const on = form.get("callable") === "on";
  if (on && target.consent !== "consented") redirect("/admin/phones?error=consent");
  const { phoneRef, kind, nameKo, nameJa, clinicRef, phone, consent, consentNote, note } = target;
  const input: CallTargetInput = { phoneRef, kind, nameKo, nameJa, clinicRef, phone, consent, consentNote, note, callable: on };
  const result = await runtime.callTargets.update(target.id, input, revision(form), new Date().toISOString());
  if (!result.ok) redirect(`/admin/phones?error=${result.reason}`);
  await saved();
  redirect("/admin/phones");
}

export async function deleteTarget(form: FormData): Promise<void> {
  await requireAdmin();
  const result = await getLineAgentRuntime().callTargets.remove(String(form.get("id") ?? ""), revision(form), new Date().toISOString());
  if (!result.ok) redirect("/admin/phones?error=conflict");
  await saved();
  redirect("/admin/phones?deleted=1");
}
