import type { FlexButton, LineMessage } from "../line-agent/line/types";
import { ansimCard, cardColors } from "./cards";

const prefix = "ansim-beauty-demo:";
const studio = "DigiManカラースタジオ · DigiMan 컬러 스튜디오";
const total = "120,000ウォン · 12만 원";

export const beautyDemoEntry = {
  type: "button", height: "sm", style: "link", color: cardColors.forest,
  action: { type: "message", label: "カラー診断予約デモ · 퍼스널컬러 예약 데모", text: "!퍼스널컬러데모" },
} satisfies FlexButton;

type Slot = "13" | "16";
type BookingStep = "review" | "confirmed" | "visited";
type BeautyStep = { step: "start" | "slots" | "settlement" } | { step: BookingStep; slot: Slot };

export function beautyDemoRequest(text: string, data: string | null): BeautyStep | null {
  if (text === beautyDemoEntry.action.text || text === "!カラー診断デモ" || data === `${prefix}start`) return { step: "start" };
  if (data === `${prefix}slots`) return { step: "slots" };
  if (data === `${prefix}settlement`) return { step: "settlement" };
  const result = data && /^ansim-beauty-demo:(review|confirmed|visited):(13|16)$/u.exec(data);
  return result ? { step: result[1] as BookingStep, slot: result[2] as Slot } : null;
}

function action(step: string, label: string, style: FlexButton["style"] = "primary"): FlexButton {
  return {
    type: "button", height: "sm", style, color: cardColors.forest,
    action: { type: "postback", label, data: `${prefix}${step}` },
  };
}

function card(content: Omit<Parameters<typeof ansimCard>[0], "tone" | "eyebrow">): LineMessage {
  return ansimCard({ ...content, tone: "beauty", eyebrow: "サンプル · 시연용" });
}

export function beautyDemoReply(request: BeautyStep, bookingUrl?: string): LineMessage {
  switch (request.step) {
    case "start": return card({
      title: studio,
      detail: bookingUrl
        ? "ソウルの架空のサロンから、メニューと日時を選べます。\n\n서울의 가상 숍에서 메뉴와 방문 시간을 골라 볼 수 있어요."
        : "ソウル・弘大にある架空のサロンです。\nデモでは、パーソナルカラー診断をお一人分予約する流れを見られます。\n\n서울 홍대의 가상 숍이에요.\n퍼스널컬러 진단 1인 예약 흐름을 체험할 수 있어요.",
      actions: bookingUrl ? [{
        type: "button", height: "sm", style: "primary", color: cardColors.forest,
        action: { type: "uri", label: "予約画面を開く · 예약 화면 열기", uri: bookingUrl },
      }, action("slots", "トークで試す · 채팅에서 체험", "link")] : [action("slots", "空いている時間を見る · 가능 시간 보기")],
    });
    case "slots": return card({
      title: "来店時間を選ぶ · 방문 시간 선택",
      detail: "土曜日のサンプル枠です。\n\n토요일 방문을 가정한 예시 시간이에요.",
      actions: [
        action("review:13", "13:00の枠を見る · 13:00 선택"),
        action("review:16", "16:00の枠を見る · 16:00 선택"),
      ],
    });
    case "review": return card({
      title: "予約内容を確認 · 예약 내용 확인",
      rows: [
        { label: "日時・人数 · 시간·인원", value: `土曜 ${request.slot}:00・1名 · 토요일 ${request.slot}:00·1명` },
        { label: "診断の言語 · 진단 언어", value: "サロンスタッフが日本語で対応 · 숍 직원이 일본어로 진행" },
        { label: "合計・支払い · 총액·결제", value: `現地払い · 현장 결제\n${total}` },
        { label: "キャンセル例 · 취소 조건 예시", value: "前日18時まで無料 · 전날 오후 6시까지 무료" },
      ],
      detail: "デモでは実際の予約や支払いは行いません。\n\n데모에서는 실제 예약이나 결제가 이루어지지 않아요.",
      actions: [action(`confirmed:${request.slot}`, "予約確定の例を見る · 예약 확정 예시"), action("slots", "時間を選び直す · 시간 다시 선택", "link")],
    });
    case "confirmed": return card({
      title: "予約確定の例 · 예약 확정 예시",
      rows: [
        { label: "サロン · 숍", value: studio },
        { label: "来店時間 · 방문 시간", value: `土曜 ${request.slot}:00 · 토요일 ${request.slot}:00` },
      ],
      detail: "サロンが予約を確認したときに届くメッセージの例です。\n\n숍이 예약을 확인했을 때 받는 메시지 예시예요.",
      actions: [action(`visited:${request.slot}`, "来店確認の例を見る · 방문 확인 예시")],
    });
    case "visited": return card({
      title: "来店確認の例 · 방문 확인 예시",
      detail: `サロンが土曜${request.slot}:00の来店を確認した想定です。\n来店した予約だけが手数料の対象になります。\n\n숍이 토요일 ${request.slot}:00 방문을 확인한 상황이에요.\n방문을 마친 예약에만 수수료가 붙어요.`,
      actions: [action("settlement", "サロン向け精算例 · 숍 정산 예시 보기")],
    });
    case "settlement": return card({
      title: "サロン向け精算例 · 숍 정산 예시",
      rows: [
        { label: "来店確認済み · 방문 확인", value: "1件 · 1건" },
        { label: "体験料金 · 체험 금액", value: total },
        { label: "サロン負担の予約手数料 · 숍 부담 예약 수수료", value: "15% · 18,000ウォン · 1만 8천 원" },
      ],
      detail: "サロンへの月次請求の例です。\n\n숍에 보내는 월간 청구 예시예요.",
      actions: [action("start", "最初から見る · 처음부터 보기")],
    });
  }
}
