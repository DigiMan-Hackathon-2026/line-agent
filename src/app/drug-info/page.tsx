import { notFound } from "next/navigation";
import { Suspense } from "react";
import { kusuriLookup } from "../../modules/ansim/adapters.server";
import { cardColors, DRUG_DETAIL_TITLE, DRUG_INFO_LABEL, DRUG_PURPOSE_LABEL } from "../../modules/ansim/cards";
import { drugDetailLiffId, formatDrugInfo, officialDrugUrl } from "../../modules/ansim/drug-info";
import { DrugDetailControls } from "./detail-controls";

type DetailParams = Promise<{ item?: string | string[]; "liff.state"?: string | string[] }>;

export const metadata = { title: DRUG_DETAIL_TITLE };

async function DrugDetail({ searchParams }: { searchParams: DetailParams }) {
  const params = await searchParams;
  const liffId = drugDetailLiffId(process.env.ANSIM_DRUG_DETAIL_LIFF_URL);
  if (!liffId && process.env.NODE_ENV === "production" && process.env.APP_ENV !== "local") notFound();
  const item = typeof params.item === "string" && /^\d{9}$/u.test(params.item) ? params.item : null;
  // LIFF first lands on the registered endpoint without the item query. Keep the
  // controls mounted so initialization can complete the SDK's second redirect.
  const redirecting = Boolean(liffId && !item && params["liff.state"]);
  const info = item ? await (async () => {
    const product = await kusuriLookup(process.env.ANSIM_KUSURI_URL)?.info(item);
    return product?.product.item_seq === item ? product : null;
  })().catch(() => null) : null;
  const details = info ? formatDrugInfo(info) : null;

  return (
    <main className="mx-auto min-h-dvh max-w-md" style={{ backgroundColor: cardColors.paper, color: cardColors.forest }}>
      <DrugDetailControls liffId={liffId} redirecting={redirecting} />
      {info && details ? <>
        <section className="space-y-1 px-4 py-3.5" style={{ backgroundColor: cardColors.mint }}>
          <p className="text-xs font-bold" style={{ color: cardColors.muted }}>{DRUG_INFO_LABEL}</p>
          <h2 className="break-words text-lg font-bold" lang="ko">{info.product.name}</h2>
        </section>
        <div className="space-y-4 p-4">
          {details.purpose && (
            <section className="space-y-1">
              <h3 className="text-xs font-bold" style={{ color: cardColors.muted }}>{DRUG_PURPOSE_LABEL}</h3>
              <p className="whitespace-pre-wrap break-words text-sm font-bold" lang="ja">{details.purpose.ja}</p>
              <p className="whitespace-pre-wrap break-words text-sm" lang="ko">{details.purpose.ko}</p>
            </section>
          )}
          <section className="space-y-1">
            <h3 className="text-xs" style={{ color: cardColors.muted }}>成分 · 성분</h3>
            <p className="whitespace-pre-wrap break-words text-sm font-bold">{details.ingredients}</p>
          </section>
          <p className="whitespace-pre-wrap break-words text-sm" style={{ color: cardColors.muted }}>{details.official}</p>
        </div>
      </> : !redirecting && (
        <p className="whitespace-pre-line p-4 text-sm" style={{ color: cardColors.muted }}>
          {"薬の情報を読み込めませんでした。\n약품 정보를 불러오지 못했어요."}
        </p>
      )}
      {item && <div className="px-4 pb-4">
        <a href={officialDrugUrl(item)} target="_blank" rel="noopener noreferrer"
          className="flex min-h-11 items-center justify-center rounded-lg px-3 text-center text-sm font-bold"
          style={{ backgroundColor: cardColors.forest, color: cardColors.paper }}>
          承認情報 · 식약처 자료
        </a>
      </div>}
    </main>
  );
}

export default function DrugDetailPage({ searchParams }: { searchParams: DetailParams }) {
  return (
    <Suspense fallback={<p role="status">読み込み中… · 불러오는 중…</p>}>
      <DrugDetail searchParams={searchParams} />
    </Suspense>
  );
}
