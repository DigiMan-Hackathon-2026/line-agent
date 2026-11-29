import { seoulDate } from "../line-agent/time";

type Copy = { ja: string; ko: string };
export const categories = {
  color: { ja: "パーソナルカラー", ko: "퍼스널컬러" },
  hair: { ja: "ヘア", ko: "헤어" },
  makeup: { ja: "メイク", ko: "메이크업" },
  nails: { ja: "ネイル", ko: "네일" },
  eyes: { ja: "眉・まつげ", ko: "눈썹·속눈썹" },
  skin: { ja: "スキンケア", ko: "피부관리" },
};
export type BeautyCategory = keyof typeof categories;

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
  haircut: { ja: "カット＋ブロー", ko: "커트 + 드라이" },
  haircare: { ja: "ヘアトリートメント", ko: "헤어 트리트먼트" },
  dayMakeup: { ja: "デイリーメイク", ko: "데일리 메이크업" },
  photoMakeup: { ja: "撮影用メイク", ko: "촬영 메이크업" },
  gelNails: { ja: "ワンカラージェル", ko: "원컬러 젤네일" },
  gelPedicure: { ja: "ジェルペディキュア", ko: "젤 페디큐어" },
  browStyling: { ja: "眉スタイリング", ko: "눈썹 스타일링" },
  lashLift: { ja: "まつげパーマ", ko: "속눈썹 펌" },
  faceCare: { ja: "保湿フェイシャル", ko: "보습 페이셜 관리" },
  facialSpa: { ja: "フェイシャルスパ", ko: "페이셜 스파" },
};

type MenuId = keyof typeof menuNames;
type Menu = { id: MenuId; name: Copy; minutes: number; krw: number };
type Shop = { id: string; category: BeautyCategory; area: Exclude<Area, "all">; name: Copy; station: Copy; japanese: boolean; menus: Menu[] };
const menu = (id: MenuId, minutes: number, krw: number): Menu => ({ id, name: menuNames[id], minutes, krw });

export const shops: readonly Shop[] = [
  {
    id: "digiman", category: "color", area: "hongdae", japanese: true,
    name: { ja: "DigiMan カラースタジオ", ko: "DigiMan 컬러 스튜디오" },
    station: { ja: "弘大入口駅から徒歩5分の想定", ko: "홍대입구역에서 도보 5분 예시" },
    menus: [menu("color", 60, 120000), menu("makeup", 100, 180000), menu("full", 150, 240000)],
  },
  {
    id: "color-note", category: "color", area: "myeongdong", japanese: true,
    name: { ja: "カラーノート 明洞", ko: "컬러노트 명동" },
    station: { ja: "明洞駅から徒歩3分の想定", ko: "명동역에서 도보 3분 예시" },
    menus: [menu("color", 60, 110000), menu("makeup", 100, 170000)],
  },
  {
    id: "seasons", category: "color", area: "gangnam", japanese: true,
    name: { ja: "シーズンズ 江南", ko: "시즌즈 강남" },
    station: { ja: "新論峴駅から徒歩4分の想定", ko: "신논현역에서 도보 4분 예시" },
    menus: [menu("color", 70, 130000), menu("full", 160, 260000)],
  },
  {
    id: "drape-room", category: "color", area: "seongsu", japanese: false,
    name: { ja: "ドレープルーム 聖水", ko: "드레이프룸 성수" },
    station: { ja: "聖水駅から徒歩6分の想定", ko: "성수역에서 도보 6분 예시" },
    menus: [menu("color", 60, 90000)],
  },
  {
    id: "layer-room", category: "hair", area: "seongsu", japanese: true,
    name: { ja: "レイヤールーム 聖水", ko: "레이어룸 성수" },
    station: { ja: "聖水駅から徒歩4分の想定", ko: "성수역에서 도보 4분 예시" },
    menus: [menu("haircut", 60, 55000), menu("haircare", 80, 90000)],
  },
  {
    id: "mood-studio", category: "makeup", area: "myeongdong", japanese: true,
    name: { ja: "ムードメイク 明洞", ko: "무드메이크 명동" },
    station: { ja: "明洞駅から徒歩5分の想定", ko: "명동역에서 도보 5분 예시" },
    menus: [menu("dayMakeup", 60, 95000), menu("photoMakeup", 90, 145000)],
  },
  {
    id: "nail-note", category: "nails", area: "hongdae", japanese: true,
    name: { ja: "ネイルノート 弘大", ko: "네일노트 홍대" },
    station: { ja: "弘大入口駅から徒歩6分の想定", ko: "홍대입구역에서 도보 6분 예시" },
    menus: [menu("gelNails", 60, 55000), menu("gelPedicure", 70, 65000)],
  },
  {
    id: "arch-lash", category: "eyes", area: "gangnam", japanese: false,
    name: { ja: "アーチ＆ラッシュ 江南", ko: "아치앤래쉬 강남" },
    station: { ja: "江南駅から徒歩5分の想定", ko: "강남역에서 도보 5분 예시" },
    menus: [menu("browStyling", 40, 35000), menu("lashLift", 60, 55000)],
  },
  {
    id: "dear-skin", category: "skin", area: "myeongdong", japanese: true,
    name: { ja: "ディアスキン 明洞", ko: "디어스킨 명동" },
    station: { ja: "乙支路入口駅から徒歩4分の想定", ko: "을지로입구역에서 도보 4분 예시" },
    menus: [menu("faceCare", 60, 60000), menu("facialSpa", 90, 90000)],
  },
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
