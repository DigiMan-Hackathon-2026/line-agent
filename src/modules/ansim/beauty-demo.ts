import { randomUUID } from "node:crypto";
import type { FlexButton, LineMessage } from "../line-agent/line/types";
import { areas, availableTime, bookingDates, categories, closedDay, shops, times, type BeautyCategory, type Booking } from "./beauty-catalog";
import { ansimCard, cardColors } from "./cards";
import menu from "./menu.json";
import type { UserStateStore } from "./user-state";

const prefix = "ansim-beauty-demo:";
const stateTtl = 24 * 60 * 60 * 1000;
const datesPerCard = 7;

export const beautyDemoEntry = {
  type: "button", height: "sm", style: "link", color: cardColors.forest,
  action: { type: "message", label: menu.booking.label, text: menu.booking.text },
} satisfies FlexButton;

type Plan = Pick<Booking, "shop" | "menu">;
type Visit = Plan & Pick<Booking, "day" | "time">;
type Reservation = Visit & Pick<Booking, "party">;
type Screen =
  | { step: "categories" }
  | { step: "shops"; category?: BeautyCategory }
  | { step: "menus"; shop: string }
  | ({ step: "dates"; page: 0 | 1 } & Plan)
  | ({ step: "times" } & Omit<Visit, "time">)
  | ({ step: "party" } & Visit)
  | ({ step: "review" | "booked" | "cancel" | "cancelled" | "visited" | "settlement" } & Reservation);
type Session = { revision: string; screen: Screen };
type Request = { type: "open"; category?: BeautyCategory } | { type: "select"; revision: string; key: string };
type Choice = { key: string; label: string; next: Screen; style?: FlexButton["style"] };
type View = Omit<Parameters<typeof ansimCard>[0], "actions" | "tone" | "eyebrow"> & { choices: Choice[] };

const firstScreen = { step: "categories" } as const;
const changeCategory: Choice = { key: "categories", label: "別の種類を選ぶ · 다른 분야 선택", next: firstScreen, style: "link" };
const restart: Choice = { key: "shops", label: "新しく始める · 새 데모 시작", next: firstScreen };
const menuLabels: Partial<Record<Booking["menu"], string>> = {
  color: "カラー診断 · 컬러 진단",
  makeup: "診断＋メイク · 진단＋메이크업",
  full: "診断＋メイク＋ヘア · 진단＋메이크업＋헤어",
};
const weeksJa = ["日", "月", "火", "水", "木", "金", "土"];
const weeksKo = ["일", "월", "화", "수", "목", "금", "토"];

export function beautyDemoRequest(text: string, data: string | null): Request | null {
  if ([menu.booking.text, menu.booking.ja, menu.booking.ko, "!뷰티예약", "!美容予約"].includes(text)) return { type: "open" };
  if (text === "!퍼스널컬러데모" || text === "!カラー診断デモ") return { type: "open", category: "color" };
  if (!data?.startsWith(prefix)) return null;
  // Earlier LINE cards did not carry a revision. Opening them resumes the current demo.
  const [revision, key] = data.slice(prefix.length).split(":");
  return /^[a-f0-9-]{36}$/u.test(revision) && key ? { type: "select", revision, key } : { type: "open", category: "color" };
}

function bilingual(copy: { ja: string; ko: string }) {
  return `${copy.ja}\n${copy.ko}`;
}

function won(amount: number) {
  const value = amount.toLocaleString("en-US");
  return `${value}ウォン · ${value}원`;
}

function dayLabel(day: string) {
  const [, month, date] = day.split("-").map(Number);
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  return `${month}/${date}(${weeksJa[weekday]} · ${weeksKo[weekday]})`;
}

function partyLabel(party: number) {
  return `${party}名 · ${party}명`;
}

function cardView(screen: Screen, now: string): View {
  if (screen.step === "categories") return {
    title: "美容メニューの種類を選ぶ · 뷰티 분야 선택",
    detail: "架空のお店で予約を体験できます。\n\n가상 숍에서 예약을 체험할 수 있어요.",
    choices: (Object.keys(categories) as BeautyCategory[]).map((key) => ({
      key, label: `${categories[key].ja} · ${categories[key].ko}`, next: { step: "shops", category: key },
    })),
  };
  if (screen.step === "shops") {
    // Persisted sessions created before the category screen were all for personal color.
    const category = screen.category ?? "color";
    const choices = shops.filter((shop) => shop.category === category);
    return {
      title: "お店を選ぶ · 숍 선택",
      rows: [
        { label: "カテゴリー · 분야", value: bilingual(categories[category]) },
        ...choices.map((shop) => ({
          label: bilingual(shop.name),
          value: `${won(Math.min(...shop.menus.map(({ krw }) => krw)))}〜 / 1人 · 1인부터\n${shop.japanese ? "日本語対応 · 일본어 응대" : "韓国語で対応 · 한국어 응대"}`,
        })),
      ],
      choices: [...choices.map((shop): Choice => ({
        key: shop.id, label: `${areas[shop.area].ja}のお店 · ${areas[shop.area].ko} 숍`, next: { step: "menus", shop: shop.id },
      })), changeCategory],
    };
  }
  const shop = shops.find((item) => item.id === screen.shop);
  if (!shop) return cardView(firstScreen, now);

  if (screen.step === "menus") return {
    title: "プランを選ぶ · 메뉴 선택",
    rows: [
      { label: "店舗 · 숍", value: bilingual(shop.name) },
      ...shop.menus.map((menu) => ({
        label: bilingual(menu.name), value: `${menu.minutes}分 · ${menu.minutes}분\n${won(menu.krw)} / 1人 · 1인`,
      })),
    ],
    choices: [...shop.menus.map((menu): Choice => ({
      key: menu.id, label: menuLabels[menu.id] ?? `${menu.name.ja} · ${menu.name.ko}`,
      next: { step: "dates", shop: shop.id, menu: menu.id, page: 0 },
    })), { key: "shops", label: "お店を選び直す · 숍 다시 선택", next: { step: "shops", category: shop.category }, style: "link" }],
  };

  const menu = shop.menus.find((item) => item.id === screen.menu);
  if (!menu) return cardView({ step: "menus", shop: shop.id }, now);
  const plan = { shop: shop.id, menu: menu.id };
  const firstDates = { ...plan, step: "dates", page: 0 } as const;
  const changePlan: Choice = { key: "menus", label: "プランを変更 · 메뉴 바꾸기", next: { step: "menus", shop: shop.id }, style: "link" };
  const changeDate: Choice = { key: "dates", label: "日付を変更 · 날짜 바꾸기", next: firstDates, style: "link" };
  const dates = bookingDates(now);

  if (screen.step === "dates") {
    const page = screen.page;
    const days = dates.slice(page * datesPerCard, (page + 1) * datesPerCard).filter((day) => !closedDay(day));
    return {
      title: "来店日を選ぶ · 방문 날짜 선택",
      detail: "日付は韓国時間です。\n\n날짜는 한국 시간 기준이에요.",
      choices: [
        ...days.map((day): Choice => ({ key: day, label: dayLabel(day), next: { ...plan, step: "times", day } })),
        { key: "page", label: page === 0 ? "翌週を見る · 다음 주 보기" : "前の週を見る · 이전 주 보기",
          next: { ...plan, step: "dates", page: page === 0 ? 1 : 0 }, style: "link" },
        changePlan,
      ],
    };
  }

  const date = { ...plan, day: screen.day };
  const dateOpen = dates.includes(date.day) && !closedDay(date.day);
  if (screen.step === "times") {
    if (!dateOpen) return cardView(firstDates, now);
    return {
      title: "来店時間を選ぶ · 방문 시간 선택",
      rows: [{ label: "来店日 · 방문 날짜", value: `${dayLabel(date.day)} / 韓国時間 · 한국 시간` }],
      choices: [
        ...times.flatMap((time, index): Choice[] => availableTime(shop, menu, date.day, time, [])
          ? [{ key: String(index), label: time, next: { ...date, step: "party", time } }] : []),
        changeDate,
      ],
    };
  }

  const visit = { ...date, time: screen.time };
  const changeTime: Choice = { key: "times", label: "時間を変更 · 시간 바꾸기", next: { ...date, step: "times" }, style: "link" };
  if (screen.step === "party" || screen.step === "review") {
    if (!dateOpen || !availableTime(shop, menu, date.day, visit.time, [])) return cardView(firstDates, now);
  }

  if (screen.step === "party") return {
    title: "人数を選ぶ · 인원 선택",
    rows: [{ label: "一人あたり · 1인 요금", value: won(menu.krw) }],
    choices: [
      ...[1, 2, 3, 4].map((party): Choice => ({
        key: String(party), label: partyLabel(party), next: { ...visit, step: "review", party },
      })),
      changeTime,
    ],
  };

  const reservation = { ...visit, party: screen.party };
  const total = menu.krw * reservation.party;
  const rows = [
    { label: "店舗・プラン · 숍·메뉴", value: `${bilingual(shop.name)}\n${bilingual(menu.name)}` },
    { label: "日時・人数 · 날짜·시간·인원", value: `${dayLabel(date.day)} ${visit.time} / 韓国時間 · 한국 시간\n${partyLabel(reservation.party)}` },
    { label: "合計 · 총액", value: won(total) },
  ];
  const showBooking: Choice = { key: "booked", label: "予約内容を見る · 예약 내용 보기", next: { ...reservation, step: "booked" }, style: "link" };
  switch (screen.step) {
    case "review": return {
      title: "予約内容を確認 · 예약 내용 확인",
      rows: [...rows,
        { label: "対応言語 · 이용 언어", value: shop.japanese ? "日本語対応 · 일본어 응대" : "韓国語で対応 · 한국어 응대" },
        { label: "支払い・取消条件（例） · 결제·취소 조건 예시",
          value: "店舗でお支払い · 숍에서 현장 결제\n前日18時まで取消無料 · 방문 전날 오후 6시까지 무료 취소" },
      ],
      detail: "デモ予約として保存します。\n\n시연용 예약으로 저장해요.",
      choices: [
        { key: "book", label: "デモ予約を保存 · 데모 예약 저장", next: { ...reservation, step: "booked" } },
        { key: "party", label: "人数を変更 · 인원 바꾸기", next: { ...visit, step: "party" }, style: "link" },
        changeTime,
      ],
    };
    case "booked": return {
      title: "デモ予約を保存しました · 데모 예약을 저장했어요",
      rows,
      choices: [
        { key: "cancel", label: "取消手続きへ · 취소로 이동", next: { ...reservation, step: "cancel" } },
        { key: "visited", label: "来店確認の例 · 방문 확인 예시", next: { ...reservation, step: "visited" }, style: "link" },
      ],
    };
    case "cancel": return {
      title: "デモ予約を取り消しますか？ · 데모 예약을 취소할까요?",
      rows,
      choices: [
        { key: "cancelled", label: "予約を取消 · 예약 취소", next: { ...reservation, step: "cancelled" } },
        { ...showBooking, label: "予約を残す · 예약 유지" },
      ],
    };
    case "cancelled": return {
      title: "デモ予約を取り消しました · 데모 예약을 취소했어요",
      rows,
      choices: [restart],
    };
    case "visited": return {
      title: "来店確認の例 · 방문 확인 예시",
      rows,
      detail: "サロンが来店を確認した想定です。\n\n숍이 방문을 확인한 상황이에요.",
      choices: [
        { key: "settlement", label: "サロン精算の例 · 숍 정산 예시", next: { ...reservation, step: "settlement" } },
        showBooking,
      ],
    };
    case "settlement": return {
      title: "サロン向け精算例 · 숍 정산 예시",
      rows: [
        { label: "来店確認済み · 방문 확인", value: "1件 · 1건" },
        { label: "体験料金 · 체험 금액", value: won(total) },
        { label: "サロン負担の予約手数料 · 숍 부담 예약 수수료", value: `15% · ${won(Math.round(total * 0.15))}` },
      ],
      detail: "サロンへの月次請求の例です。\n\n숍에 보내는 월간 청구 예시예요.",
      choices: [showBooking],
    };
  }
}

export async function beautyDemoReply(store: UserStateStore, user: string, request: Request, now: string): Promise<LineMessage> {
  const nowMs = Date.parse(now);
  let session = await store.get<Session>("beauty_demo", user, nowMs);
  const start: Screen = request.type === "open" && request.category
    ? { step: "shops", category: request.category } : firstScreen;
  const restartCancelled = request.type === "open" && !request.category && session?.screen.step === "cancelled";
  let view = cardView(session?.screen ?? start, now);
  const choice = request.type === "select" && request.revision === session?.revision
    ? view.choices.find(({ key }) => key === request.key) : undefined;
  const stale = request.type === "select" && !choice;
  if (!session || choice || restartCancelled) {
    session = { revision: randomUUID(), screen: choice?.next ?? start };
    await store.set("beauty_demo", user, session, nowMs + stateTtl);
    if (choice || restartCancelled) view = cardView(session.screen, now);
  }
  const { choices, ...content } = view;
  const revision = session.revision;
  const recovery = "新しいカードを表示しました。\n\n현재 단계의 카드를 다시 보냈어요.";
  return ansimCard({
    ...content,
    tone: "beauty",
    eyebrow: "予約デモ · 시연용 예약",
    detail: stale ? [recovery, content.detail].filter(Boolean).join("\n\n") : content.detail,
    actions: choices.map(({ key, label, style }) => ({
      type: "button", height: "sm", style: style ?? "primary", color: cardColors.forest,
      action: { type: "postback", label, data: `${prefix}${revision}:${key}` },
    })),
  });
}
