import { seoulDate } from "../../modules/line-agent/time";

type Copy = { ja: string; ko: string };
export const areas = {
  all: { ja: "すべて", ko: "전체" },
  myeongdong: { ja: "明洞", ko: "명동" },
  hongdae: { ja: "弘大", ko: "홍대" },
  gangnam: { ja: "江南", ko: "강남" },
  seongsu: { ja: "聖水", ko: "성수" },
};
export type Area = keyof typeof areas;
const menuNames = {
  color: { ja: "パーソナルカラー診断", ko: "퍼스널컬러 진단" },
  makeup: { ja: "カラー診断＋メイクレッスン", ko: "컬러 진단 + 메이크업 레슨" },
  full: { ja: "カラー診断＋メイク＋ヘア", ko: "컬러 진단 + 메이크업 + 헤어" },
};

type MenuId = keyof typeof menuNames;
type Menu = { id: MenuId; name: Copy; minutes: number; krw: number };
type Shop = { id: string; area: Exclude<Area, "all">; name: Copy; station: Copy; japanese: boolean; menus: Menu[] };
const menu = (id: MenuId, minutes: number, krw: number): Menu => ({ id, name: menuNames[id], minutes, krw });

export const shops: readonly Shop[] = [
  { id: "digiman", area: "hongdae", name: { ja: "DigiMan カラースタジオ", ko: "DigiMan 컬러 스튜디오" }, station: { ja: "弘大入口駅から徒歩5分の想定", ko: "홍대입구역에서 도보 5분 예시" }, japanese: true, menus: [menu("color", 60, 120000), menu("makeup", 100, 180000), menu("full", 150, 240000)] },
  { id: "color-note", area: "myeongdong", name: { ja: "カラーノート 明洞", ko: "컬러노트 명동" }, station: { ja: "明洞駅から徒歩3分の想定", ko: "명동역에서 도보 3분 예시" }, japanese: true, menus: [menu("color", 60, 110000), menu("makeup", 100, 170000)] },
  { id: "seasons", area: "gangnam", name: { ja: "シーズンズ 江南", ko: "시즌즈 강남" }, station: { ja: "新論峴駅から徒歩4分の想定", ko: "신논현역에서 도보 4분 예시" }, japanese: true, menus: [menu("color", 70, 130000), menu("full", 160, 260000)] },
  { id: "drape-room", area: "seongsu", name: { ja: "ドレープルーム 聖水", ko: "드레이프룸 성수" }, station: { ja: "聖水駅から徒歩6分の想定", ko: "성수역에서 도보 6분 예시" }, japanese: false, menus: [menu("color", 60, 90000)] },
];

export const times = ["10:00", "11:30", "13:00", "14:30", "16:00", "17:30", "19:00"] as const;
export type Time = (typeof times)[number];

export function bookingDates(now: string) {
  const today = new Date(`${seoulDate(now)}T00:00:00Z`);
  return Array.from({ length: 14 }, (_, index) => {
    const day = new Date(today);
    day.setUTCDate(today.getUTCDate() + index + 1);
    return day.toISOString().slice(0, 10);
  });
}

export function closedDay(day: string) {
  return new Date(`${day}T00:00:00Z`).getUTCDay() === 1;
}

export type Booking = {
  id: string; shop: string; menu: MenuId; day: string; time: Time; party: number;
  status: "pending" | "confirmed" | "cancelled";
};

export function readBookings(raw: string): Booking[] {
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    return value.filter((item): item is Booking => Boolean(item && typeof item === "object"
      && typeof item.id === "string" && shops.some((shop) => shop.id === item.shop && shop.menus.some((menu) => menu.id === item.menu))
      && typeof item.day === "string" && /^\d{4}-\d{2}-\d{2}$/u.test(item.day)
      && Number.isFinite(Date.parse(`${item.day}T00:00:00Z`)) && times.includes(item.time)
      && Number.isInteger(item.party) && item.party >= 1 && item.party <= 4
      && (item.status === "pending" || item.status === "confirmed" || item.status === "cancelled")));
  } catch {
    return [];
  }
}

export function availableTime(shop: Shop, option: Menu, day: string, time: Time, bookings: Booking[]) {
  const index = times.indexOf(time);
  const slot = Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
  return !closedDay(day) && (index + Number(day.slice(-2))) % 5 !== 0 && slot + option.minutes <= 20 * 60
    && !bookings.some((booking) => booking.status !== "cancelled" && booking.shop === shop.id && booking.day === day && booking.time === time);
}
