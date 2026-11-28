import type { FlexBox, FlexBubble, FlexButton, FlexComponent, FlexText, LineMessage } from "../line-agent/line/types";

export const MFDS_SEARCH = "https://nedrug.mfds.go.kr/searchDrug";
export const DRUG_INFO_LABEL = "医薬品の公式情報 · 의약품 공식 정보";
export const DRUG_DETAIL_LABEL = "詳しい情報を見る · 자세한 정보 보기";
export const DRUG_DETAIL_TITLE = "薬の詳細 · 약품 상세";
export const cardColors = { forest: "#193B30", mint: "#DEEDDC", sand: "#F5EAD8", paper: "#FFFEFB", muted: "#496053" };

type Card = {
  tone: "clinic" | "drug" | "official" | "guide";
  eyebrow?: string;
  title: string;
  titleLink?: { label: string; uri: string };
  rows?: { label: string; value: string; action?: FlexButton; sourceUrl?: string }[];
  list?: string[];
  detail?: string;
  actions?: FlexButton[];
};

function text(value: string, size: FlexText["size"], color: string, bold = false): FlexText {
  return { type: "text", text: value, size, color, wrap: true, ...(bold ? { weight: "bold" } : {}) };
}

export function ansimCard(card: Card, quickReply?: LineMessage["quickReply"]): Extract<LineMessage, { type: "flex" }> & { contents: FlexBubble } {
  const fill = card.tone === "drug" ? cardColors.sand : card.tone === "guide" ? cardColors.paper : cardColors.mint;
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
  for (const { label, value, action, sourceUrl } of card.rows ?? []) {
    if (contents.length) contents.push({ type: "separator", color: "#E2E9DF" });
    const description = sourceUrl
      ? { ...text(label, "xs", cardColors.muted), decoration: "underline" as const, action: { type: "uri" as const, label, uri: sourceUrl } }
      : text(label, "xs", cardColors.muted);
    const name = text(value, "sm", cardColors.forest, true);
    contents.push({
      type: "box", layout: "vertical", spacing: "xs",
      contents: action ? [name, description, action] : [description, name],
    });
  }
  if (card.list?.length) {
    contents.push({ type: "box", layout: "vertical", spacing: "sm", contents: card.list.map((item) => text(item, "md", cardColors.forest, true)) });
  }
  if (card.detail) {
    const characters = Array.from(card.detail);
    for (let start = 0; start < characters.length; start += 900) {
      contents.push(text(characters.slice(start, start + 900).join(""), "sm", cardColors.muted));
    }
  }
  contents.push(...(card.actions ?? []));
  return {
    type: "flex",
    altText: Array.from([card.eyebrow, card.title, card.rows?.[0]?.value ?? card.list?.join(" ")].filter(Boolean).join(" · ")).slice(0, 180).join(""),
    contents: { type: "bubble", size: "giga", header, body: { type: "box", layout: "vertical", paddingAll: "14px", spacing: "md", backgroundColor: cardColors.paper, contents } },
    ...(quickReply ? { quickReply } : {}),
  };
}
