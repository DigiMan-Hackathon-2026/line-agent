import type { ReactNode } from "react";
import { cardColors, DRUG_DETAIL_TITLE } from "../../modules/ansim/cards";

export const closeDrugDetailLabel = "閉じる · 닫기";
export const closeDrugDetailClass = "min-h-11 shrink-0 rounded px-2 text-sm font-bold underline-offset-4 hover:underline";

export function DrugDetailHeader({ close }: { close: ReactNode }) {
  return (
    <header className="flex min-h-14 shrink-0 items-center justify-between gap-2 px-3"
      style={{ backgroundColor: cardColors.forest, color: cardColors.paper }}>
      <h1 id="drug-detail-title" className="text-base font-bold">{DRUG_DETAIL_TITLE}</h1>
      {close}
    </header>
  );
}
