import type { FlexBox, FlexButton, FlexComponent, FlexText, LineMessage } from "../line-agent/line/types";

export const MFDS_SEARCH = "https://nedrug.mfds.go.kr/searchDrug";
export const cardColors = { forest: "#193B30", mint: "#DEEDDC", sand: "#F5EAD8", paper: "#FFFEFB", muted: "#496053" };

type Card = {
  tone: "clinic" | "drug" | "official";
  eyebrow: string;
  title: string;
  rows?: { label: string; value: string }[];
  detail?: string;
  actions?: FlexButton[];
};

function text(value: string, size: FlexText["size"], color: string, bold = false): FlexText {
  return { type: "text", text: value, size, color, wrap: true, ...(bold ? { weight: "bold" } : {}) };
}

export function ansimCard(card: Card, quickReply?: LineMessage["quickReply"]): LineMessage {
  const fill = card.tone === "drug" ? cardColors.sand : cardColors.mint;
  const header: FlexBox = {
    type: "box", layout: "vertical", paddingAll: "16px", spacing: "sm", backgroundColor: fill,
    contents: [text(card.eyebrow, "xs", cardColors.muted, true), text(card.title, "xl", cardColors.forest, true)],
  };
  const contents: FlexComponent[] = [];
  for (const { label, value } of card.rows ?? []) {
    if (contents.length) contents.push({ type: "separator", color: "#E2E9DF" });
    contents.push({
      type: "box", layout: "vertical", spacing: "xs",
      contents: [text(label, "xs", cardColors.muted), text(value, "sm", cardColors.forest, true)],
    });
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
    altText: Array.from([card.eyebrow, card.title, card.rows?.[0]?.value].filter(Boolean).join(" · ")).slice(0, 180).join(""),
    contents: { type: "bubble", size: "giga", header, body: { type: "box", layout: "vertical", paddingAll: "16px", spacing: "md", backgroundColor: cardColors.paper, contents } },
    ...(quickReply ? { quickReply } : {}),
  };
}
