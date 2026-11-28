import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { requireAdmin } from "@/modules/admin/access.server";
import { formatKoreanPhone } from "@/modules/admin/call-targets/phone";
import { getLineAgentRuntime } from "@/modules/line-agent/runtime.server";
import { updateTarget } from "../actions";
import { TargetForm } from "../target-form";
import { DeleteButton } from "./delete-button";

export const metadata: Metadata = { title: "번호 수정" };

type Params = Promise<{ id: string }>;

async function EditTarget({ params }: { params: Params }) {
  await requireAdmin();
  const { id } = await params;
  const target = await getLineAgentRuntime().callTargets.get(id);
  if (!target) notFound();
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link href="/admin/phones" className="admin-link text-sm">← 번호부</Link>
          <h1 className="m-0 mt-2 text-2xl font-bold">{target.nameKo}</h1>
        </div>
        <DeleteButton id={target.id} revision={target.revision} name={target.nameKo} />
      </div>
      <TargetForm
        action={updateTarget}
        submitLabel="저장"
        initial={{
          id: target.id, revision: target.revision, phoneRef: target.phoneRef, kind: target.kind, nameKo: target.nameKo, nameJa: target.nameJa ?? "",
          clinicRef: target.clinicRef ?? "", phone: formatKoreanPhone(target.phone), consent: target.consent, consentNote: target.consentNote ?? "",
          callable: target.callable, note: target.note ?? "",
        }}
      />
    </>
  );
}

export default function EditTargetPage({ params }: { params: Params }) {
  return (
    <div className="grid max-w-3xl gap-4">
      <Suspense fallback={<p role="status" className="text-sm text-[var(--admin-muted)]">불러오는 중…</p>}>
        <EditTarget params={params} />
      </Suspense>
    </div>
  );
}
