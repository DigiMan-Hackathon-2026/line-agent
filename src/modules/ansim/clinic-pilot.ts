import type { LineAction, LineMessage } from "../line-agent/line/types";
import { seoulDate } from "../line-agent/time";
import { ansimCard, cardColors } from "./cards";

type Bilingual = { ja: string; ko: string };
type ClinicPilot = {
  slug: string;
  name: Bilingual;
  hours: Bilingual;
  arrival: Bilingual;
  interpreting?: { date: string; answer: Bilingual };
  contactUrl: string;
};
type Topic = "start" | "hours" | "arrival" | "interpreting" | "staff";
type PilotRequest = { slug: string; topic: Topic };
export type ClinicPilotCatalog = ReadonlyMap<string, ClinicPilot>;
export type ClinicPilotEvent = PilotRequest & { result: "shown" | "unconfirmed" | "staff_requested" };

const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const entryPattern = /^!(?:来院案内|방문안내)\s+([a-z0-9-]{1,40})$/u;
const actionPattern = /^ansim-pilot:([a-z0-9-]{1,40}):(hours|arrival|interpreting|staff)$/u;
const labels = {
  hours: { ja: "営業時間", ko: "운영 시간" },
  arrival: { ja: "来院前の準備", ko: "방문 준비" },
  interpreting: { ja: "今日の日本語通訳", ko: "오늘 통역 시간" },
  staff: { ja: "医院に連絡", ko: "병원 문의" },
};
const missing = {
  ja: "本日の通訳時間は確認できていません。\n医院にお問い合わせください。",
  ko: "오늘 통역 시간을 아직 확인하지 못했어요.\n병원에 문의해 주세요.",
};

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid clinic pilot entry");
  return value as Record<string, unknown>;
}

function copy(value: unknown, limit = 250): Bilingual {
  const { ja, ko } = record(value);
  if (typeof ja !== "string" || !ja.trim() || ja.length > limit
    || typeof ko !== "string" || !ko.trim() || ko.length > limit) throw new Error("Clinic pilot copy requires Japanese and Korean");
  return { ja: ja.trim(), ko: ko.trim() };
}

function calendarDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.valueOf()) && date.toISOString().startsWith(value);
}

export function parseClinicPilots(value: unknown): ClinicPilotCatalog {
  if (!Array.isArray(value)) throw new Error("Invalid clinic pilot catalog");
  const pilots = new Map<string, ClinicPilot>();
  for (const entry of value) {
    const row = record(entry);
    const slug = row.slug;
    if (typeof slug !== "string" || slug.length > 40 || !slugPattern.test(slug) || pilots.has(slug)) {
      throw new Error("Clinic pilot identifiers must be unique");
    }
    const contact = typeof row.contactUrl === "string" ? URL.parse(row.contactUrl) : null;
    if (contact?.protocol !== "https:" || contact.username || contact.password) throw new Error("Clinic pilot contact requires an HTTPS URL");
    const pilot: ClinicPilot = {
      slug, contactUrl: contact.href, name: copy(row.name, 60), hours: copy(row.hours), arrival: copy(row.arrival),
    };
    if (row.interpreting !== undefined) {
      const { date, answer } = record(row.interpreting);
      if (!calendarDate(date)) throw new Error("Clinic pilot interpreting date must be a valid Seoul calendar date");
      pilot.interpreting = { date, answer: copy(answer) };
    }
    pilots.set(slug, pilot);
  }
  return pilots;
}

export function clinicPilotRequest(text: string, data: string | null): PilotRequest | null {
  const entry = entryPattern.exec(text);
  if (entry) return { slug: entry[1], topic: "start" };
  const action = data && actionPattern.exec(data);
  return action ? { slug: action[1], topic: action[2] as Exclude<Topic, "start"> } : null;
}

const label = ({ ja, ko }: Bilingual) => `${ja} · ${ko}`;
const bilingual = ({ ja, ko }: Bilingual) => `${ja}\n\n${ko}`;

function action(slug: string, topic: Exclude<Topic, "start">): LineAction {
  return { type: "postback", data: `ansim-pilot:${slug}:${topic}`, label: label(labels[topic]), displayText: label(labels[topic]) };
}

export function clinicPilotReply(pilots: ClinicPilotCatalog, request: PilotRequest, clock: string, flex: boolean): {
  message: LineMessage; measurement?: ClinicPilotEvent;
} {
  const { slug, topic } = request;
  const pilot = pilots.get(slug);
  if (!pilot) return { message: { type: "text", text: bilingual({
    ja: "この医院の案内を開けませんでした。\n元のリンクから開き直してください。",
    ko: "이 병원 안내를 열지 못했어요.\n원래 링크를 다시 열어 주세요.",
  }) } };
  const today = seoulDate(clock);
  const interpreting = pilot.interpreting?.date === today ? pilot.interpreting.answer : undefined;
  const title = topic === "start" ? label(pilot.name) : label(labels[topic]);
  const detail = topic === "start" ? bilingual({
    ja: "医院から提供された来院案内です。\n確認したい項目を選んでください。",
    ko: "병원이 제공한 방문 안내예요.\n확인할 항목을 골라 주세요.",
  }) : topic === "staff" ? bilingual({
    ja: "医院の公式窓口を開きます。",
    ko: "병원의 공식 문의 채널을 열어요.",
  }) : topic === "interpreting" ? (interpreting ? `${today}\n\n${bilingual(interpreting)}` : bilingual(missing))
    : bilingual(pilot[topic]);
  const actions: LineAction[] = topic === "start" ? [
    action(slug, "interpreting"), action(slug, "hours"), action(slug, "arrival"), action(slug, "staff"),
  ] : topic === "staff" ? [{
    type: "uri", label: "窓口を開く · 문의 열기", uri: pilot.contactUrl,
  }] : [action(slug, "staff")];

  const result = topic === "staff" ? "staff_requested" : topic === "interpreting" && !interpreting ? "unconfirmed" : "shown";
  const message: LineMessage = flex ? ansimCard({
    tone: "clinic", title, detail,
    ...(topic === "start" ? {} : { eyebrow: label(pilot.name) }),
    actions: actions.map((item, index) => ({
      type: "button", height: "sm", style: index === 0 ? "primary" : "link", color: cardColors.forest, action: item,
    })),
  }) : {
    type: "text", text: [topic === "start" ? null : label(pilot.name), title, detail].filter(Boolean).join("\n\n"),
    quickReply: { items: actions.map((item) => ({ type: "action", action: item })) },
  };
  return { message, measurement: { ...request, result } };
}
