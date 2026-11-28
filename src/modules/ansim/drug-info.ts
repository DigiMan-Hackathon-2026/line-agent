export type DrugCandidate = { name: string; item_seq: string };
type Caution = { title: string; items: string[] };
export type DrugInfo = {
  status: "ok" | "no_document";
  product: DrugCandidate;
  ingredients: { code?: string; ko: string; ja: string }[];
  amounts?: Record<string, string> | null;
  per?: string | null;
  per_ja?: string | null;
  unrecognized_ingredients?: string[];
  efficacy?: string[] | null;
  cautions?: Caution[] | null;
  source?: { efficacy: string[]; cautions: Caution[] };
};

export function officialDrugUrl(code: string) {
  return `https://nedrug.mfds.go.kr/pbp/CCBBB01/getItemDetail?itemSeq=${encodeURIComponent(code)}`;
}

export function drugDetailLiffId(value?: string) {
  const url = value ? URL.parse(value.trim()) : null;
  if (url?.origin !== "https://liff.line.me" || url.username || url.password || url.search || url.hash) return null;
  return /^\/(\d+-[\w-]+)\/?$/u.exec(url.pathname)?.[1] ?? null;
}

function shortDrugPurpose(info: DrugInfo) {
  const koLines = info.source?.efficacy;
  const jaLines = info.efficacy;
  if (info.status !== "ok" || !koLines?.length || koLines.length !== jaLines?.length) return null;

  // Kusuri translates the source lines in the same order. Drop only generic
  // headings and keep the full wording, including any qualifiers, in both languages.
  const heading = /^(?:\d+[.)]\s*)?(?:주?효능\s*[·ㆍ・‧/]?\s*효과|효능)\s*[:：]?$/u;
  const lines = koLines.flatMap((ko, index) => heading.test(ko.trim()) ? [] : [{ ko: ko.trim(), ja: jaLines[index].trim() }]);
  if (!lines.length || lines.some(({ ko, ja }) => !ko || !ja)) return null;

  const ko = lines.map((line) => line.ko).join("\n");
  const ja = lines.map((line) => line.ja).join("\n");
  return Array.from(ko).length <= 160 && Array.from(ja).length <= 160 ? { ko, ja } : null;
}

export function formatDrugInfo(info: DrugInfo) {
  const purpose = shortDrugPurpose(info);
  const ingredients = info.ingredients.map(({ code, ja, ko }) => {
    const amount = code && info.per ? info.amounts?.[code] : null;
    const name = ja === ko ? ko : `${ja}（${ko}）`;
    return `・${name}${amount ? ` ${amount}` : ""}`;
  }).join("\n");
  const basis = info.per && info.ingredients.some(({ code }) => code && info.amounts?.[code])
    ? `\n表示の基準 · 표시 기준: ${info.per_ja ? `${info.per_ja} / ` : ""}${info.per}\n1回の服用量ではありません。\n1회 복용량이 아니에요.` : "";
  const safeIngredients = ingredients.length <= 750 && ingredients ? ingredients : "成分は公式資料をご確認ください。\n성분은 공식 자료를 확인해 주세요.";
  const gaps = info.unrecognized_ingredients?.length ? "\n一部の成分を確認できませんでした。\n일부 성분은 확인하지 못했어요." : "";
  const excerpt = (efficacy: string[], cautions: Caution[]) => [
    efficacy.join("\n"), ...cautions.map(({ title, items }) => `${title}\n${items.join("\n")}`),
  ].filter(Boolean).join("\n\n");
  const ja = info.efficacy && info.cautions ? excerpt(purpose ? [] : info.efficacy, info.cautions) : "";
  const ko = info.source ? excerpt(purpose ? [] : info.source.efficacy, info.source.cautions) : "";
  const official = ko && ja.length + ko.length <= 2800
    ? `${ja ? `日本語訳\n${ja}\n\n` : "日本語訳を表示できませんでした。\n일본어 번역을 표시하지 못했어요.\n\n"}韓国語原文 · 한국어 원문\n${ko}`
    : purpose ? "注意事項は公式の添付文書でご確認ください。\n주의사항은 공식 허가문서에서 확인해 주세요."
      : "効能・注意事項は公式の添付文書でご確認ください。\n효능·주의사항은 공식 허가문서에서 확인해 주세요.";
  return { purpose, ingredients: `${safeIngredients}${safeIngredients === ingredients ? basis : ""}${gaps}`, official };
}
