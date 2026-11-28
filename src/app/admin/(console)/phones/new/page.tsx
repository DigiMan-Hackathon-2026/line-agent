import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { requireAdmin } from "@/modules/admin/access.server";
import { createTarget } from "../actions";
import { TargetForm } from "../target-form";

export const metadata: Metadata = { title: "번호 추가" };

async function NewTarget() {
  await requireAdmin();
  return (
    <TargetForm
      action={createTarget}
      submitLabel="추가"
      initial={{ phoneRef: "", kind: "clinic", nameKo: "", nameJa: "", clinicRef: "", phone: "", consent: "unverified", consentNote: "", callable: false, note: "" }}
    />
  );
}

export default function NewTargetPage() {
  return (
    <div className="grid max-w-3xl gap-4">
      <div>
        <Link href="/admin/phones" className="admin-link text-sm">← 번호부</Link>
        <h1 className="m-0 mt-2 text-2xl font-bold">번호 추가</h1>
      </div>
      <Suspense fallback={<p role="status" className="text-sm text-[var(--admin-muted)]">불러오는 중…</p>}>
        <NewTarget />
      </Suspense>
    </div>
  );
}
