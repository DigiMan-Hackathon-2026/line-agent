import type { FlexButton, LineMessage } from "../line-agent/line/types";
import { ansimCard, cardColors } from "./cards";

const prefix = "ansim-clinic-demo:";

export const clinicDemoEntry = {
  type: "button", height: "sm", style: "link", color: cardColors.forest,
  action: { type: "message", label: "医院案内デモ · 병원 안내 데모", text: "!클리닉데모" },
} satisfies FlexButton;

const stages = {
  clinic: {
    title: "DigiManクリニック · DigiMan 의원",
    detail: "広告を読み取った後に表示される、架空の医院の案内です。\n\n광고를 읽은 뒤에 표시되는 가상 병원 안내예요.",
    next: ["interpret", "通訳時間を確認 · 통역 시간 확인"],
  },
  interpret: {
    title: "今日の日本語通訳 · 오늘 일본어 통역",
    detail: "AIが医院の受付に、日本語通訳を利用できる時間を尋ねます。\nこのデモでは実際の発信は行いません。\n\nAI가 병원 접수처에 일본어 통역 가능 시간을 물어요.\n데모에서는 실제 전화를 걸지 않아요.",
    next: ["result", "電話結果の例を見る · 통화 결과 예시 보기"],
  },
  result: {
    title: "通訳時間の例 · 통역 시간 예시",
    detail: "受付からの回答例です。\n15:00〜17:00に日本語通訳を利用できます。\n\n접수처 답변 예시예요.\n오후 3시부터 5시까지 일본어 통역을 이용할 수 있어요.",
    next: ["contact", "医院への問い合わせ例 · 병원 문의 예시"],
  },
  contact: {
    title: "医院への問い合わせ · 병원 문의",
    detail: "実際のサービスでは、ここから医院の公式窓口を開きます。\n\n실제 서비스에서는 여기서 병원의 공식 문의 채널을 열어요.",
    next: ["report", "医院向けの集計例 · 병원용 집계 예시"],
  },
  report: {
    title: "医院向け月次レポート · 병원용 월간 리포트",
    detail: "説明用のサンプル集計です。\n\n시연용 집계 예시예요.",
    rows: [
      { label: "来院案内 · 방문 안내 이용", value: "120件 · 120건" },
      { label: "通訳時間の確認 · 통역 시간 확인", value: "38件 · 38건" },
      { label: "窓口ボタンの選択 · 병원 문의 선택", value: "12件 · 12건" },
      { label: "医院向け月額の提案 · 병원 월 이용료 제안", value: "590,000ウォン · 59만 원" },
    ],
    next: ["clinic", "最初から見る · 처음부터 보기"],
  },
} as const;

type Stage = keyof typeof stages;

export function clinicDemoStage(text: string, data: string | null): Stage | null {
  if (text === clinicDemoEntry.action.text || text === "!医院デモ") return "clinic";
  const stage = data?.startsWith(prefix) ? data.slice(prefix.length) : "";
  return Object.hasOwn(stages, stage) ? stage as Stage : null;
}

export function clinicDemoReply(stage: Stage): LineMessage {
  const card = stages[stage];
  const [next, label] = card.next;
  return ansimCard({
    tone: "clinic", eyebrow: "サンプル · 시연용", title: card.title, detail: card.detail,
    ...("rows" in card ? { rows: [...card.rows] } : {}),
    actions: [{
      type: "button", height: "sm", style: "primary", color: cardColors.forest,
      action: { type: "postback", label, data: `${prefix}${next}` },
    }],
  });
}
