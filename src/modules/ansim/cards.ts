import type { FlexBox, FlexBubble, FlexButton, FlexComponent, FlexText, LineMessage } from "../line-agent/line/types";

export const DRUG_INFO_LABEL = "医薬品の公式情報 · 의약품 공식 정보";
export const DRUG_DETAIL_LABEL = "詳しい情報を見る · 자세한 정보 보기";
export const DRUG_DETAIL_TITLE = "薬の詳細 · 약품 상세";
export const DRUG_PURPOSE_LABEL = "何の薬？ · 어떤 약인가요?";
export const cardColors = { forest: "#193B30", mint: "#DEEDDC", sand: "#F5EAD8", paper: "#FFFEFB", muted: "#496053" };

type Card = {
  tone: "clinic" | "drug" | "official" | "guide" | "beauty";
  eyebrow?: string;
  title: string;
  titleLink?: { label: string; uri: string };
  rows?: { label: string; value: string }[];
  list?: (string | { label: string; action: NonNullable<FlexText["action"]> })[];
  detail?: string;
  actions?: FlexButton[];
};

function text(value: string, size: FlexText["size"], color: string, bold = false): FlexText {
  return { type: "text", text: value, size, color, wrap: true, ...(bold ? { weight: "bold" } : {}) };
}

export function ansimCard(card: Card, quickReply?: LineMessage["quickReply"]): Extract<LineMessage, { type: "flex" }> & { contents: FlexBubble } {
  const fill = card.tone === "drug" || card.tone === "beauty" ? cardColors.sand : card.tone === "guide" ? cardColors.paper : cardColors.mint;
  const titleAction = card.titleLink ? { type: "uri" as const, ...card.titleLink } : undefined;
  const header: FlexBox = {
    type: "box", layout: "vertical", paddingAll: "14px", spacing: "xs", backgroundColor: fill,
    contents: [
      ...(card.eyebrow ? [text(card.eyebrow, "xs", cardColors.muted, true)] : []),
      { ...text(card.title.replace(" · ", "\n"), "lg", cardColors.forest, true), ...(titleAction ? { action: titleAction } : {}) },
      ...(titleAction ? [{ ...text(titleAction.label, "xs", cardColors.muted), decoration: "underline" as const, action: titleAction }] : []),
    ],
  };
  const contents: FlexComponent[] = [];
  for (const { label, value } of card.rows ?? []) {
    if (contents.length) contents.push({ type: "separator", color: "#E2E9DF" });
    contents.push({
      type: "box", layout: "vertical", spacing: "xs",
      contents: [text(label, "xs", cardColors.muted), text(value, "sm", cardColors.forest, true)],
    });
  }
  const list = card.list?.map((item) => typeof item === "string"
    ? text(item, "md", cardColors.forest, true)
    : { ...text(item.label, "md", cardColors.forest, true), decoration: "underline" as const, action: item.action });
  if (list?.length) {
    contents.push({ type: "box", layout: "vertical", spacing: "sm", contents: list });
  }
  if (card.detail) {
    const characters = Array.from(card.detail);
    for (let start = 0; start < characters.length; start += 900) {
      contents.push(text(characters.slice(start, start + 900).join(""), "sm", cardColors.muted));
    }
  }
  contents.push(...(card.actions ?? []));
  const preview = list?.map((item) => item.text).join(" ") ?? (card.eyebrow ? undefined : card.rows?.[0]?.value);
  return {
    type: "flex",
    altText: Array.from([card.eyebrow, card.title, preview].filter(Boolean).join(" · ")).slice(0, 180).join(""),
    contents: { type: "bubble", size: "giga", header, body: { type: "box", layout: "vertical", paddingAll: "14px", spacing: "md", backgroundColor: cardColors.paper, contents } },
    ...(quickReply ? { quickReply } : {}),
  };
}
