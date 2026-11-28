import Link from "next/link";
import { currentAdminAccess } from "@/modules/admin/access.server";
import { getLineAgentRuntime } from "@/modules/line-agent/runtime.server";

/** A red line on every dashboard page while AI calls are switched off. */
export async function CallsStoppedBanner() {
  if ((await currentAdminAccess()) !== "open") return null;
  const current = await getLineAgentRuntime().switches.current("ai_calls").catch(() => null);
  if (!current || current.enabled) return null;
  return (
    <div role="status" className="bg-[var(--admin-danger)] px-4 py-2 text-center text-sm font-semibold text-white">
      AI 전화가 꺼져 있습니다{current.reason ? ` · ${current.reason}` : ""} ·{" "}
      <Link href="/admin/calls" className="text-white underline">스위치로 가기</Link>
    </div>
  );
}
