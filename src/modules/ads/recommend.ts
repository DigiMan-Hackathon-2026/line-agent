// Sponsored recommendations. Ads live apart from the official clinic and drug
// answers: this module never reads them, and they never read it.
import { ansimCard, cardColors } from "../ansim/cards";
import type { FlexButton, LineAction, LineMessage } from "../line-agent/line/types";

type Bilingual = { ja: string; ko: string };
export type SponsorCategory = "clinic" | "insurance" | "interpreter" | "pharmacy";
export type Sponsor = {
  id: string;
  category: SponsorCategory;
  name: Bilingual;
  copy: Bilingual;
  url: string;
  /** Contract days in UTC+9, both ends included. */
  period: { start: string; end: string };
  /** Clinics only: where foreign patient registration was checked, or "demo" for demo data. */
  foreignRegistration?: { url: string; checkedAt: string } | "demo";
};

export const RECOMMEND_TEXT = "おすすめ · 추천";
export const recommendAction: Extract<LineAction, { type: "message" }> = { type: "message", label: RECOMMEND_TEXT, text: RECOMMEND_TEXT };

const AD_LABEL = "広告 · 광고 · デモ · 시연";
const DISCLOSURE = "広告です。広告費は確認結果に影響しません。\n광고입니다. 광고비는 확인 결과에 영향을 주지 않아요.";
const NOTHING = "今おすすめできる広告はありません。\n지금 추천할 광고가 없어요.";
const categoryLabel: Record<SponsorCategory, string> = {
  clinic: "クリニック · 클리닉", insurance: "旅行保険 · 여행자보험", interpreter: "通訳 · 통역", pharmacy: "薬局 · 약국",
};
const categories = new Set(Object.keys(categoryLabel));
const day = /^\d{4}-\d{2}-\d{2}$/u;

const isBilingual = (value: unknown): value is Bilingual =>
  typeof value === "object" && value !== null && typeof (value as Bilingual).ja === "string" && typeof (value as Bilingual).ko === "string";
const isHttps = (value: unknown): value is string => typeof value === "string" && /^https:\/\/[^\s]+$/u.test(value);

function isSponsor(row: unknown): row is Sponsor {
  if (typeof row !== "object" || row === null) return false;
  const sponsor = row as Sponsor;
  const registration = sponsor.foreignRegistration;
  const registered = registration === "demo" || (typeof registration === "object" && registration !== null
    && isHttps(registration.url) && day.test(registration.checkedAt));
  return typeof sponsor.id === "string" && categories.has(sponsor.category) && isBilingual(sponsor.name) && isBilingual(sponsor.copy)
    && isHttps(sponsor.url) && day.test(sponsor.period?.start) && day.test(sponsor.period?.end)
    && (sponsor.category !== "clinic" || registered);
}

/** Parses the sponsor file. A clinic without a registration source or a non-https link rejects the whole file. */
export function parseSponsors(rows: unknown): Sponsor[] {
  if (!Array.isArray(rows)) throw new Error("Invalid sponsor catalog: not a list");
  const invalid = rows.filter((row) => !isSponsor(row)).map((row) => (row as { id?: unknown })?.id ?? "?");
  if (invalid.length) throw new Error(`Invalid sponsor catalog: ${invalid.join(", ")}`);
  return rows;
}

/** The calendar day in Korea and Japan (UTC+9). */
export const koreaDay = (now: string) => new Date(Date.parse(now) + 9 * 3_600_000).toISOString().slice(0, 10);

export function activeSponsors(sponsors: Sponsor[], now: string): Sponsor[] {
  const today = koreaDay(now);
  return sponsors.filter(({ period }) => period.start <= today && today <= period.end);
}

function registrationLine(sponsor: Sponsor) {
  const registration = sponsor.foreignRegistration;
  if (!registration) return "";
  return registration === "demo"
    ? "\n登録確認：デモデータ\n등록 확인: 시연 데이터"
    : `\n外国人患者誘致機関リストで確認 (${registration.checkedAt})\n외국인환자 유치기관 목록에서 확인`;
}

export function recommendMessage(sponsors: Sponsor[], flex: boolean): LineMessage {
  if (!sponsors.length) return { type: "text", text: NOTHING };
  if (flex) return ansimCard({
    tone: "guide", eyebrow: AD_LABEL, title: RECOMMEND_TEXT,
    rows: sponsors.map((sponsor) => ({
      label: `${categoryLabel[sponsor.category]} · ${sponsor.name.ja} · ${sponsor.name.ko}`,
      value: `${sponsor.copy.ja}\n${sponsor.copy.ko}${registrationLine(sponsor)}`,
    })),
    detail: DISCLOSURE,
    actions: sponsors.map((sponsor): FlexButton => ({
      type: "button", style: "link", height: "sm", color: cardColors.forest,
      action: { type: "uri", label: Array.from(sponsor.name.ja).slice(0, 40).join(""), uri: sponsor.url },
    })),
  });
  const lines = sponsors.map((sponsor) =>
    `${categoryLabel[sponsor.category]}\n${sponsor.name.ja} · ${sponsor.name.ko}\n${sponsor.copy.ja}\n${sponsor.copy.ko}${registrationLine(sponsor)}\n${sponsor.url}`);
  return { type: "text", text: `${AD_LABEL}\n\n${lines.join("\n\n")}\n\n${DISCLOSURE}` };
}
