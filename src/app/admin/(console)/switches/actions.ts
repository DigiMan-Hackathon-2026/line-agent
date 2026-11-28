"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/modules/admin/access.server";
import { getLineAgentRuntime } from "@/modules/line-agent/runtime.server";

export type SwitchFormState = { error: string | null };

/** Only dashboard pages; anything else goes back to the call log. */
function back(form: FormData): string {
  const value = form.get("returnTo");
  return typeof value === "string" && /^\/admin\/[a-z]+$/.test(value) ? value : "/admin/calls";
}

export async function setAiCalls(_previous: SwitchFormState, form: FormData): Promise<SwitchFormState> {
  await requireAdmin();
  const enabled = form.get("enabled") === "on";
  const raw = form.get("reason");
  const reason = typeof raw === "string" ? raw.trim().replace(/\s+/g, " ").slice(0, 300) : "";
  if (!enabled && !reason) return { error: "끄는 이유를 적어 주세요. 다른 운영자가 언제 다시 켜도 되는지 알 수 있게요." };
  const runtime = getLineAgentRuntime();
  try {
    const current = await runtime.switches.current("ai_calls");
    // Already in that state (e.g. two operators pressed at once): nothing to record.
    if ((current?.enabled ?? true) !== enabled) await runtime.switches.record("ai_calls", enabled, reason || null, new Date().toISOString());
  } catch {
    return { error: "스위치를 저장하지 못했습니다. DB 연결과 마이그레이션 0012를 확인하세요." };
  }
  await runtime.callSwitch.refresh();
  revalidatePath("/admin", "layout");
  redirect(back(form));
}
