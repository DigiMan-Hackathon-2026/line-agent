import { randomUUID } from "node:crypto";
import type { LineGateway } from "../line-agent/line/client";
import type { FlexButton, LineAction, LineEvent, LineMessage } from "../line-agent/line/types";
import type { AgentStore } from "../line-agent/store";
import { ansimCard, cardColors, DRUG_DETAIL_LABEL, DRUG_INFO_LABEL, DRUG_PURPOSE_LABEL } from "./cards";
import { formatDrugInfo, officialDrugUrl, type DrugCandidate, type DrugInfo } from "./drug-info";
import branding from "./branding.json";
import menu from "./menu.json";
import { CLINIC_CALL_DATA, clinicCallCommand, type ClinicCallGateway } from "./clinic-calls";
import { beautyDemoEntry, beautyDemoReply, beautyDemoRequest } from "./beauty-demo";
import { clinicDemoEntry, clinicDemoReply, clinicDemoStage } from "./clinic-demo";
import { clinicPilotReply, clinicPilotRequest, type ClinicPilotCatalog, type ClinicPilotEvent } from "./clinic-pilot";
import { Trace, type Outcome, type Reporter } from "./telemetry";
import { activeSponsors, RECOMMEND_TEXT, recommendAction, recommendMessage, type Sponsor } from "../ads/recommend";
import { retryKeyFor } from "../ads/broadcast";
import { MemoryUserStateStore, type UserStateStore } from "./user-state";

type ClinicReference = { url: string; checkedAt: string };
export type Clinic = {
  name: string;
  address: string;
  aliases: string[];
  opening: ClinicReference;
  foreignRegistration?: ClinicReference;
};

export type DrugMatch = { input: string; status: string; name?: string; item_seq?: string | null; matched_by?: string; candidate_items?: DrugCandidate[] };
export type DrugPhotoReading = { name: string; candidates?: string[]; products?: DrugCandidate[]; exactProduct?: DrugCandidate };

export interface DrugLookup {
  match(names: string[]): Promise<DrugMatch[]>;
  info(code: string): Promise<DrugInfo | null>;
  photo?(image: Buffer): Promise<DrugPhotoReading[]>;
}

export const MAX_DRUG_PHOTO_NAMES = 10;

/** What Kurinikku needs to confirm one branch later: plain data, so any worker can repeat it. */
export type ClinicSelection = { candidateId: string; reading: unknown };

type ClinicCandidate = Pick<Clinic, "name" | "address"> & Partial<Pick<Clinic, "opening" | "foreignRegistration">> & {
  select?: () => Promise<Clinic | null>;
  selection?: ClinicSelection;
};
export type ClinicLookup = (text: string) => Promise<{ candidates: ClinicCandidate[]; confirmed: Clinic | null }>;

export interface MatchingLookup {
  clinic: ClinicLookup;
  drug(name: string): Promise<DrugMatch | null>;
}

const photoHelp = "画像をもとに、クリニックや医薬品の情報を確認するLINEサポートサービスです。\n韓国と日本の言葉の壁を越え、公式情報をもとに信頼できる情報をお届けします。\nクリトモを始めましょう！\n\n사용자님의 이미지를 바탕으로 클리닉 및 의약품 정보를 확인해주는 LINE 봇 도우미 서비스에요.\n한국과 일본의 언어장벽을 허물어, 공식 자료를 바탕으로 신뢰할 수 있는 정보를 제공해요.\n쿠리토모를 시작해주세요!";
const choosePhotoFirst = "下のボタンで種類を選んでから、写真を送り直してください。\n\n아래 버튼에서 사진 유형을 고른 뒤 사진을 다시 보내 주세요.";
const photoActions = { clinic: menu.clinic, drug: menu.drug };
const CALL_PROMPT = "電話したいクリニックの名前を、次のように送ってください。\n!クリニック DigiMan医院\n\n전화할 병원 이름을 이렇게 보내 주세요.\n!클리닉 DigiMan의원";
type PhotoKind = keyof typeof photoActions;
const photoChoice: Record<PhotoKind, Extract<LineAction, { type: "postback" }>> = {
  clinic: { type: "postback", label: "クリニック画像 · 병원 이미지", displayText: "クリニックの画像を送る · 병원 이미지 보내기", data: "ansim:photo:clinic" },
  drug: { type: "postback", label: "医薬品画像 · 약 이미지", displayText: "医薬品の画像を送る · 약 이미지 보내기", data: "ansim:photo:drug" },
};
const clinicRetakeData = "ansim:photo:clinic:retake";
const clinicRetakeButton: FlexButton = {
  type: "button", height: "sm", style: "link", color: cardColors.forest,
  action: { type: "postback", label: "広告を撮り直す · 광고 다시 찍기", data: clinicRetakeData },
};
type ClinicOffer = { id: string; candidates: ClinicCandidate[]; expires: number; processing?: boolean };
type DrugChoices = { id: string; name: string; products: DrugCandidate[]; status: PhotoDrugLabel["status"] | "official" };
type PendingPhoto = { token: string; kind: PhotoKind; expires: number; processing?: boolean; choices?: DrugChoices[]; retake?: DrugChoices };
const PHOTO_SELECTION_TTL_MS = 120_000;
/** Stored state outlives its own expiry a little, so a slow answer can still find the request it belongs to. */
const STATE_GRACE_MS = 10 * 60_000;
type Answer = { messages: LineMessage[]; outcome: Outcome; choices?: DrugChoices[]; clinicOffer?: ClinicOffer };
const photoNotice = {
  clinic: {
    title: "広告の写真を送る · 광고 사진 보내기",
    detail: "クリニック名と住所が写っている画像を1枚送ってください。\n大切な個人情報の取り扱いにご注意ください。\n\n병원 이름과 주소가 보이는 이미지를 한 장 보내주세요.\n소중한 개인정보는 조심해 주세요.",
    external: "画像は外部AIで読み取ります。\n외부 AI가 사진을 읽어요.",
  },
  drug: {
    title: "薬の箱の写真を送る · 약 포장 사진 보내기",
    detail: "医薬品名と含有量（mg）が写っている画像を1枚送ってください。\n大切な個人情報の取り扱いにご注意ください。\n\n약 이름과 함량(mg)이 보이는 이미지를 한 장 보내주세요.\n소중한 개인정보는 조심해 주세요.",
    external: "画像はGeminiで読み取ります。\nGemini가 사진을 읽어요.",
  },
};
const retry = "名前・支店名、または薬の名前が見える写真をもう一度送ってください。\n이름과 지점명 또는 약 이름이 보이는 사진을 다시 보내 주세요.";
const drugPhotoRetry = "写真の文字がはっきり見えません。文字がはっきり見えるように、写真を撮り直して送っていただけますか？\n사진 속 글자가 잘 보이지 않아요. 글자가 선명하게 보이도록 다시 찍어 보내주시겠어요?";
const expiredChoices = "この項目は確認済みか、選択期限が切れています。\n이 항목은 이미 확인했거나 선택 시간이 지났어요.";
const retakeMismatch = "選んだ薬を確認できませんでした。\nその箱だけを撮ってください。\n선택한 약을 확인하지 못했어요.\n그 약 상자만 다시 찍어 주세요.";
const retakePhoto: LineMessage["quickReply"] = {
  items: [{ type: "action", action: { type: "camera", label: "撮り直す · 다시 찍기" } }],
};
const drugRetry = "公式情報を調べるには、箱に書かれた名前と規格を「!薬 名前 規格」の形で送ってください。\n공식 정보를 조회하려면 포장에 적힌 이름과 함량을 ‘!약 이름 함량’ 형식으로 보내 주세요.";
const drugDosageNote = "正しい服用方法と用量は、薬剤師さんの説明に従ってください。\n정확한 복용 방법과 용량은 약사님의 설명을 따라주세요.";
const unavailable = "公式情報を読み込めませんでした。\n少し待ってからもう一度お試しください。\n공식 정보를 불러오지 못했어요.\n잠시 뒤 다시 시도해 주세요.";
const drugForm = /[가-힣]{2,}\s*(?:서방정|장용정|캡슐|캅셀|시럽|연고|크림|현탁액|과립|정)(?:\s*\d+(?:\.\d+)?\s*(?:밀리그램|밀리그람|mg|mcg|ml|밀리리터|g|그램|그람|%))?/giu;
const dosageDescription = /^(?:흰색|백색|미백색|황색|노란색|원형|타원형|장방형|경질|연질|장용|서방|필름|코팅)*(?:정제?|캡슐|캅셀|시럽|연고|크림|현탁액|과립)$/u;
const strengthLabel = /\d+(?:[.,]\d+)?\s*(?:마이크로그램|마이크로그람|밀리그램|밀리그람|밀리리터|밀리(?![가-힣])|그램|그람|국제단위|mcg|[μµ]g|mg|ml|iu|g|l|%)(?![a-z])/giu;
const drugNameEnding = /(?:정|캡슐|캅셀|시럽|연고|크림|액|과립|산|패치|주|겔|스프레이)$/u;
const clinicText = /의원|클리닉|피부과|성형외과|クリニック|医院|皮膚科|整形外科|美容外科|clinic/i;
const clinicNameInText = /(?:^|[\s、,「『(["'])([\p{L}\p{N}・-]{1,48}\s?(?:의원|병원|클리닉|피부과|성형외과|クリニック|医院|病院|皮膚科|整形外科|美容外科))(?=$|[\s,.?!。、！？」』)\]"']|[은는이가의はがのをに]|って)/u;
const clinicQuestion = /주소|위치|어디|어딨|지점|정보|통역|환불|가격|비용|가고\s*싶|방문|住所|場所|どこ|支店|情報|通訳|返金|料金|行きたい|来院/u;
const roadAddress = /[가-힣\d]+(?:대로|번길|로|길)\s*\d/u;
const drugQuestion = /성분|함량|효능|주의사항|부작용|복용|成分|含量|規格|効能|注意事項|副作用|服用/u;

type TextLookup = { kind: "clinic"; input: string; clinicName?: string } | { kind: "drug"; input: string };

function key(text: string) {
  return text.normalize("NFKC").toLowerCase().replace(/[\s·:;.,-]/g, "");
}

function drugKey(name: string) {
  return name.normalize("NFKC").toLowerCase()
    .replace(/\s*\([^()]*\)\s*$/u, "")
    .replace(/밀리그램|밀리그람/g, "mg")
    .replace(/\s+/g, "");
}

function drugNames(text: string, limit = 3) {
  return [...new Set(text.normalize("NFKC").match(drugForm) ?? [])].slice(0, limit);
}

function localPhotoDrugReadings(text: string): DrugPhotoReading[] {
  // OCR rows keep a product line separate from the shape and formulation below it.
  return text.normalize("NFKC").split(/\r?\n/u)
    .flatMap((line) => (line.match(drugForm) ?? []).map((name) => ({ name })));
}

function photoDrugName(reading: string): string {
  // The label can stop midway through a parenthesized ingredient or package count.
  return reading.normalize("NFKC")
    .split(/[\[(]/u, 1)[0]
    .replace(strengthLabel, " ")
    .replace(/(?<=\s)\/(?=\s|$)/gu, "")
    .replace(/[\s_]\d+\s*(?:정|캡슐|포|개)\s*$/u, "")
    .replace(/\s+/gu, " ")
    .replace(/^[\s*·・!_]+|[\s_/.,:;*·・]+$/gu, "");
}

type PhotoDrugLabel = { name: string; status: "read" | "candidate" | "partial" };

function photoDrugLabel(name: string, candidates: string[]): PhotoDrugLabel {
  const identity = key(name);
  if (identity.length >= 3 && !drugNameEnding.test(name)) {
    const related = new Map(candidates.map((candidate) => [drugKey(candidate), photoDrugName(candidate)]));
    const continuations = [...related.values()].filter((candidate) => key(candidate).startsWith(identity));
    if (continuations.length > 1) return { name, status: "partial" };
    if (continuations.length === 1 && key(continuations[0]) !== identity) {
      return { name: continuations[0], status: "candidate" };
    }
  }
  return { name, status: "read" };
}

function photoReadName(reading: DrugPhotoReading) {
  const name = photoDrugName(reading.name);
  return /\p{L}/u.test(name) && !dosageDescription.test(key(name)) ? name : "";
}

function drugChoices(reading: DrugPhotoReading, name: string, status: PhotoDrugLabel["status"]): DrugChoices {
  const stem = key(name);
  const related = stem.length >= 3 ? (reading.products ?? [])
    .filter((product) => /^\d{9}$/.test(product.item_seq) && key(photoDrugName(product.name)).startsWith(stem)) : [];
  return { id: randomUUID(), name, status, products: [...new Map(related.map((product) => [product.item_seq, product])).values()].slice(0, 3) };
}

function drugChoiceCard(choice: DrugChoices) {
  const labels = choice.products.map(({ name }) => name.replace(/\s*\([^()]*\)\s*$/u, ""));
  const numbered = labels.some((label) => Array.from(label).length > 40) || new Set(labels).size < labels.length;
  const actions: FlexButton[] = labels.map((label, index) => ({
    type: "button", height: "sm", style: "secondary",
    action: { type: "postback", label: numbered ? `候補 · 후보 ${index + 1}` : label, data: `ansim-drug:${choice.id}:${index}` },
  }));
  actions.push({
    type: "button", height: "sm", style: "link", color: cardColors.forest,
    action: { type: "postback", label: "この薬を撮り直す · 이 약 다시 찍기", data: `ansim-drug:${choice.id}:retake` },
  });
  return ansimCard({
    tone: "drug",
    title: choice.status === "partial" ? "名前の一部のみ読み取り · 이름 일부만 읽음" : "写真のお薬に似た候補が見つかりました。 · 사진 속 의약품과 비슷한 약을 찾았어요.",
    list: [`・${choice.name}`, ...(numbered ? labels.map((label, index) => `${index + 1}. ${label} (${choice.products[index].item_seq})`) : [])],
    detail: "箱の名前と含有量が同じ候補を選んでください。\n포장에 적힌 이름과 함량이 같은 후보를 골라 주세요.",
    actions,
  });
}

function drugPhotoAnswer(readings: DrugPhotoReading[]): Answer {
  const names = new Map<string, PhotoDrugLabel>();
  for (const reading of readings) {
    const readName = photoReadName(reading);
    if (!readName) continue;
    const label = photoDrugLabel(readName, reading.candidates ?? []);
    const identity = key(label.name);
    const previous = names.get(identity);
    if (!previous || label.status === "partial" || (label.status === "read" && previous.status === "candidate")) {
      names.set(identity, label);
    }
  }
  if (!names.size) return {
    messages: [message(drugPhotoRetry, true)], outcome: "retry",
  };
  const suffix: Record<PhotoDrugLabel["status"], string> = {
    read: "", candidate: "（候補 · 이름 후보）", partial: "（名前の一部のみ読み取り · 이름 일부만 읽음）",
  };
  const list = [...names.values()].slice(0, MAX_DRUG_PHOTO_NAMES)
    .map(({ name, status }) => `・${name}${suffix[status]}`);
  const compare = "パッケージに書かれた名前と見比べてください。\n포장에 적힌 이름과 비교해 주세요.";
  return {
    messages: [message(`写真から読み取った薬の名前 · 사진에서 읽은 약 이름\n\n${list.join("\n")}\n\n${compare}\n\n${drugRetry}`)],
    outcome: "ok",
  };
}

function drugPhotoResultCard(rows: { name: string; choice: DrugChoices }[]) {
  return ansimCard({
    tone: "drug", title: "読み取った薬の名前 · 사진에서 읽은 약 이름",
    list: rows.map(({ name, choice }) => {
      const step = choice.status === "official" ? "0" : choice.products.length ? "review" : "retake";
      const label = step === "0" ? "公的情報を見る · 공식 정보 보기"
        : step === "review" ? "候補を確認 · 후보 확인" : "撮り直す · 다시 찍기";
      return {
        label: `・${name}`,
        action: { type: "postback", label, data: `ansim-drug:${choice.id}:${step}` },
      };
    }),
    detail: "薬の名前をタップすると、詳しい情報や確認方法が表示されます。\n약 이름을 누르면 상세 정보나 확인 방법을 볼 수 있어요.",
  });
}

function textLookup(text: string): TextLookup | null {
  const command = /^[!！]?(薬|약|クリニック|클리닉)\s+(.+)$/u.exec(text);
  if (command) {
    const [, prefix, input] = command;
    return { kind: prefix === "クリニック" || prefix === "클리닉" ? "clinic" : "drug", input };
  }
  if (/^[!！]/u.test(text)) return null;
  const input = text.normalize("NFKC");
  const clinicName = clinicNameInText.exec(input)?.[1];
  if (clinicName && (clinicQuestion.test(input) || roadAddress.test(input) || input === clinicName)) {
    return { kind: "clinic", input, clinicName };
  }
  const names = drugNames(input);
  if (names.length && (drugQuestion.test(input) || names.some((name) => /\d/u.test(name)))) {
    return { kind: "drug", input: names.join(" ") };
  }
  return null;
}

function confirmedDrugCode(name: string, match: DrugMatch | null | undefined) {
  const code = match?.item_seq;
  return match?.status === "found" && match.matched_by === "product_name"
    && drugKey(name) === drugKey(match.name ?? "") && typeof code === "string" && /^\d{9}$/.test(code)
    ? code : null;
}

function message(text: string, camera = false): LineMessage {
  return {
    type: "text",
    text,
    ...(camera ? { quickReply: { items: [{ type: "action", action: { type: "cameraRoll", label: "写真を送る · 사진 보내기" } }] } } : {}),
  };
}

function findClinics(clinics: Clinic[], input: string) {
  const normalized = key(input);
  const matches = clinics.filter((clinic) => [clinic.name, ...clinic.aliases].map(key).some((alias) => alias.length >= 4 && normalized.includes(alias)));
  return { matches, addressed: clinicsAtAddress(matches, input) };
}

function normalizeClinicAddress(value: string) {
  return value.normalize("NFKC").toLowerCase().replace(/서울특별시|서울시/g, "서울");
}

function clinicsAtAddress(matches: Clinic[], input: string) {
  const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const addressText = normalizeClinicAddress(input);
  return matches.filter(({ address }) => {
    const literal = [...normalizeClinicAddress(address).replace(/\s+/g, "")].map(escape).join("\\s*");
    return new RegExp(`${literal}(?!\\d|\\s*(?:[-–—]|번길))`, "u").test(addressText);
  });
}

function clinicMessages({ matches, addressed }: { matches: ClinicCandidate[]; addressed: Clinic[] }, flex = false, selected?: Clinic | null, callAction?: FlexButton): LineMessage[] {
  if (!matches.length) {
    const title = "残念ながら、公的リストで見つかりませんでした。 · 아쉽지만, 공식 목록에서 병원 정보를 찾지 못했어요.";
    return [flex ? ansimCard({
      tone: "clinic", title, detail: "写真の文字がはっきり読み取れません。文字がよく見えるように、写真を撮り直して送っていただけますか？\n사진 속 글자가 잘 보이지 않아요. 글자가 선명하게 보이도록 다시 찍어 보내주시겠어요?",
      actions: [clinicRetakeButton],
    }) : message(`${title.replace(" · ", "\n")}\n\n${retry}`, true)];
  }
  if (addressed.length !== 1) {
    const candidates = matches.slice(0, 4).map(({ name, address }) => `・${name} · ${address}`).join("\n");
    const guidance = "支店を特定できませんでした。\n名前と住所の見える写真を送るか、「!クリニック 名前 住所」の形で送ってください。\n지점을 확인하지 못했어요.\n이름과 주소가 보이는 사진을 보내거나, ‘!클리닉 이름 주소’ 형식으로 보내 주세요.";
    if (flex) return [ansimCard({
      tone: "clinic", eyebrow: "クリニック候補 · 클리닉 후보", title: "この住所ですか？ · 이 주소인가요?",
      rows: matches.slice(0, 4).map(({ name, address }) => ({ label: name, value: address })),
      detail: selected ? "広告に載っている住所と同じか確認してください。\n광고에 나온 주소와 같은지 확인해 주세요." : guidance,
      actions: [
        ...(selected ? [{ type: "button" as const, style: "primary" as const, height: "sm" as const, color: cardColors.forest, action: {
          type: "message" as const, label: "住所を確認 · 주소 확인", text: `!클리닉 ${selected.name} ${selected.address}`,
        } }] : []),
        clinicRetakeButton,
      ],
    })];
    return [message(`${guidance}\n\n${candidates}`, true)];
  }
  const [{ name, address, opening, foreignRegistration }] = addressed;
  const registration = foreignRegistration
    ? `このクリニックは、外国人患者の誘致機関として登録されています。\n이 병원은 외국인 환자 유치기관으로 등록되어 있어요. (${foreignRegistration.checkedAt})\n${foreignRegistration.url}`
    : "残念ながら、登録機関の一覧では見つかりませんでした。\n아쉽지만, 등록기관 목록에서 찾지 못했어요.";
  const limits = "韓国の公的データに基づく情報です（医療機関情報：2025年12月時点／外国人患者誘致機関：2026年7月時点）。最新の状況は病院にご確認ください。\n施術がご自身に合っているか、医師に相談してください。\n\n한국의 공공 데이터를 바탕으로 한 정보예요. (의료기관 정보: 2025년 12월 기준 / 외국인 환자 유치기관: 2026년 7월 기준). 최신 상황은 병원에 확인해 주세요.\n시술이 본인에게 맞는지는 의사와 상담해 주세요.";
  return [
    flex ? ansimCard({
      tone: "clinic", eyebrow: "クリニック情報の確認結果 · 클리닉 정보 확인 결과", title: name,
      rows: [{ label: "住所 · 주소", value: address }, { label: "資料の基準日 · 자료 기준일", value: opening.checkedAt }],
      detail: `${registration}\n\n${limits}`,
      actions: callAction
        ? [callAction, { type: "button", style: "link", height: "sm", action: { type: "uri", label: "公的資料 · 심평원 자료", uri: opening.url } }]
        : [{ type: "button", style: "primary", height: "sm", color: cardColors.forest,
          action: { type: "uri", label: "公的資料 · 심평원 자료", uri: opening.url } }],
    }) : message(`クリニック情報の確認結果 · 클리닉 정보 확인 결과\n${name}\n${address}\n\n審査評価院の資料で確認 · 심평원 자료에서 확인 (${opening.checkedAt})\n${opening.url}\n\n${registration}\n\n${limits}`),
    message("受付に見せる質問 · 접수처에 보여줄 질문\n\n1. 부가세를 포함한 총액은 얼마인가요?\n税込みの総額はいくらですか？\n2. 일본어 통역을 이용할 수 있나요?\n日本語の通訳は利用できますか？\n3. 취소·환불 조건은 어떻게 되나요?\nキャンセル・返金の条件は何ですか？\n4. 시술 뒤 이상이 생기면 어디로 연락하나요?\n施術後に異変があった場合はどこに連絡すればよいですか？\n\n薬を受け取ったら、その写真を送れます。\n약을 받았다면 포장 사진을 보내 주세요.", true),
  ];
}

function clinicAnswer(result: { matches: ClinicCandidate[]; addressed: Clinic[] }, flex = false, selected?: Clinic | null, callAction?: FlexButton): Answer {
  const { matches, addressed } = result;
  if (!flex || addressed.length === 1 || matches.length < 2) {
    return { messages: clinicMessages(result, flex, selected, callAction), outcome: addressed.length === 1 ? "ok" : "retry" };
  }
  const candidates = matches.slice(0, 4);
  const clinicOffer = { id: randomUUID(), candidates, expires: 0 };
  const choices: FlexButton[] = candidates.flatMap((candidate, index) => candidate.opening || candidate.select
    ? [{
      type: "button", height: "sm", style: "secondary",
      action: { type: "postback", label: `${index + 1}番の院 · ${index + 1}번 지점 선택`, data: `ansim-clinic:${clinicOffer.id}:${index}` },
    }] : []);
  if (!choices.length) return { messages: clinicMessages(result, flex), outcome: "retry" };
  return {
    messages: [ansimCard({
      tone: "clinic", eyebrow: "クリニック候補 · 클리닉 후보", title: "お探しのクリニックを選んでください。 · 찾으시는 병원을 선택해 주세요.",
      rows: candidates.map(({ name, address, opening, select }, index) => ({
        label: `${index + 1}. ${name}`,
        value: opening || select ? address : `${address}\n公的資料を開けません。\n공식 자료를 열 수 없어요.`,
      })),
      detail: "写真のクリニックと似た名前の医療機関が複数あります。情報を確認して選んでください。\n사진 속 병원과 비슷한 이름의 병원이 여러 곳 있어요. 아래 정보를 확인하고 선택해 주세요.",
      actions: [...choices, clinicRetakeButton],
    })],
    outcome: "partial",
    clinicOffer,
  };
}

function drugMessage(info: DrugInfo, flex: true, liffId?: string | null): ReturnType<typeof ansimCard>;
function drugMessage(info: DrugInfo, flex?: boolean, liffId?: string | null): LineMessage;
function drugMessage(info: DrugInfo, flex = false, liffId?: string | null): LineMessage {
  const { product } = info;
  const url = officialDrugUrl(product.item_seq);
  const { purpose, ingredients, official } = formatDrugInfo(info);
  const purposeText = purpose ? `${purpose.ja}\n${purpose.ko}` : "";
  if (flex) return ansimCard({
    tone: "official", eyebrow: DRUG_INFO_LABEL, title: product.name,
    ...(liffId ? { titleLink: { label: DRUG_DETAIL_LABEL, uri: `https://liff.line.me/${liffId}?item=${product.item_seq}` }, detail: drugDosageNote }
      : { rows: [
        ...(purpose ? [{ label: DRUG_PURPOSE_LABEL, value: purposeText }] : []),
        { label: "成分 · 성분", value: ingredients },
      ], detail: `${official}\n\n${drugDosageNote}` }),
    actions: [{ type: "button", style: "primary", height: "sm", color: cardColors.forest,
      action: { type: "uri", label: "承認情報 · 식약처 자료", uri: url } }],
  });
  const purposeSection = purpose ? `${DRUG_PURPOSE_LABEL}\n${purposeText}\n\n` : "";
  return message(`${DRUG_INFO_LABEL}\n${product.name}\n\n${purposeSection}成分 · 성분\n${ingredients}\n\n${official}\n\n${drugDosageNote}\n\n出典 · 출처 (식약처)\n${url}`);
}

type Options = {
  line: LineGateway;
  store: Pick<AgentStore, "claimEvent">;
  clock: () => string;
  readImage: (id: string, trace: Trace, image?: Buffer) => Promise<string | null>;
  loadImage?: (id: string, trace: Trace) => Promise<Buffer | null>;
  clinicPhoto?: ((image: Buffer) => ReturnType<ClinicLookup>) | null;
  drugPhoto?: DrugLookup["photo"];
  report?: Reporter;
  clinics: () => Promise<Clinic[]>;
  drugs: DrugLookup | null;
  clinicLookup?: ClinicLookup | null;
  matching?: MatchingLookup | null;
  clinicCalls?: ClinicCallGateway;
  clinicDemoAllowed?: (userId: string) => boolean;
  clinicPilots?: () => Promise<ClinicPilotCatalog>;
  onPilotEvent?: (event: ClinicPilotEvent) => void;
  /** Sponsored recommendations behind the help reply; unset hides them. */
  sponsors?: () => Promise<Sponsor[]>;
  /** Demo: this exact text broadcasts the sponsored card to every friend right away. */
  adTrigger?: { phrase: string; send: (retryKey: string) => Promise<void> };
  flexCards?: boolean;
  drugDetailLiffId?: string | null;
  /** Where per-user state lives; shared storage when several workers read the event queue. */
  state?: UserStateStore;
  /** Confirms one offered branch from its stored selection (Kurinikku /v1/clinic/select). */
  clinicSelect?: ((selection: ClinicSelection) => Promise<Clinic | null>) | null;
};

type StoredCandidate = Omit<ClinicCandidate, "select">;
type StoredOffer = Omit<ClinicOffer, "candidates"> & { candidates: StoredCandidate[] };

export class AnsimAgent {
  private readonly state: UserStateStore;

  constructor(private readonly options: Options) {
    this.state = options.state ?? new MemoryUserStateStore();
  }

  // Pending photo: which photo the user is about to send and the drug choices on screen.
  // A token stands in for object identity: "still current" means nobody replaced it since.
  private loadPhoto(user: string): Promise<PendingPhoto | null> {
    return this.state.get<PendingPhoto>("photo", user, Date.now());
  }

  private savePhoto(user: string, pending: PendingPhoto): Promise<void> {
    return this.state.set("photo", user, pending, pending.expires + STATE_GRACE_MS);
  }

  private async isCurrentPhoto(user: string, pending: PendingPhoto): Promise<boolean> {
    return (await this.loadPhoto(user))?.token === pending.token;
  }

  private async savePhotoIfCurrent(user: string, pending: PendingPhoto): Promise<void> {
    if (await this.isCurrentPhoto(user, pending)) await this.savePhoto(user, pending);
  }

  // Clinic branches offered for the user to pick from. Functions do not survive storage,
  // so each candidate keeps its Kurinikku selection and the lookup is rebuilt on load.
  private async loadOffer(user: string): Promise<ClinicOffer | null> {
    const stored = await this.state.get<StoredOffer>("clinic_offer", user, Date.now());
    if (!stored) return null;
    const select = this.options.clinicSelect;
    return {
      ...stored,
      candidates: stored.candidates.map((candidate) => ({
        ...candidate,
        ...(candidate.selection && select ? { select: () => select(candidate.selection!) } : {}),
      })),
    };
  }

  private saveOffer(user: string, offer: ClinicOffer): Promise<void> {
    // Functions do not serialize; JSON drops each candidate's select and keeps its selection.
    const stored: StoredOffer = JSON.parse(JSON.stringify(offer));
    return this.state.set("clinic_offer", user, stored, Math.max(offer.expires, Date.now()) + STATE_GRACE_MS);
  }

  private async isCurrentOffer(user: string, offer: ClinicOffer): Promise<boolean> {
    return (await this.loadOffer(user))?.id === offer.id;
  }

  welcomeMessage(resend = false, showClinicDemo = false): LineMessage {
    const title = resend ? "どちらの写真ですか？ · 어떤 사진인가요?"
      : "はじめまして。私はクリトモです。 · 반가워요. 저는 쿠리토모라고 해요.";
    const detail = resend ? choosePhotoFirst : photoHelp;
    const recommend = !resend && Boolean(this.options.sponsors);
    if (this.options.flexCards) return ansimCard({
      tone: "guide", title, detail,
      ...(!resend ? { eyebrow: `${branding.ja} · ${branding.ko}` } : {}),
      actions: [
        { type: "button", style: "secondary", color: cardColors.mint, action: photoChoice.clinic },
        { type: "button", style: "secondary", color: cardColors.sand, action: photoChoice.drug },
        ...(showClinicDemo ? [clinicDemoEntry] : []),
        ...(!resend ? [beautyDemoEntry] : []),
        ...(recommend ? [{ type: "button" as const, style: "link" as const, height: "sm" as const, color: cardColors.forest, action: recommendAction }] : []),
      ],
    });
    const items = [...Object.values(photoChoice), ...(recommend ? [recommendAction] : [])].map((action) => ({ type: "action" as const, action }));
    return { type: "text", text: `${title.replace(" · ", "\n")}\n\n${detail}`, quickReply: { items } };
  }

  private requestPhoto(kind: PhotoKind, retaking = false): LineMessage {
    const { title, detail, external } = photoNotice[kind];
    const reader = kind === "clinic" ? this.options.clinicPhoto : this.options.drugPhoto;
    const instructions = reader ? `${detail}\n\n${external}` : detail;
    const quickReply: LineMessage["quickReply"] = { items: [
      { type: "action", action: { type: "camera", label: "写真を撮る · 이미지 찍기" } },
      { type: "action", action: { type: "cameraRoll", label: "写真を選ぶ · 이미지 고르기" } },
    ] };
    return this.options.flexCards
      ? ansimCard({ tone: kind, title, detail: instructions }, retaking ? retakePhoto : quickReply)
      : { type: "text", text: `${title}\n\n${instructions}`, quickReply };
  }

  async handleEvent(event: LineEvent) {
    if (event.source.type !== "user" || (event.type !== "message" && event.type !== "follow" && event.type !== "postback")) return;
    const text = event.type === "message" && event.message.type === "text" ? event.message.text.trim() : "";
    const data = event.type === "postback" ? event.postback.data : null;
    const user = event.source.userId;
    const clinicDemo = clinicDemoStage(text, data);
    const beautyDemo = beautyDemoRequest(text, data);
    if (clinicDemo && !this.options.clinicDemoAllowed?.(user)) return;
    const clinicRetake = data === clinicRetakeData;
    const choice = text === photoActions.clinic.text || data === photoChoice.clinic.data || clinicRetake ? "clinic"
      : text === photoActions.drug.text || data === photoChoice.drug.data ? "drug" : null;
    const candidateSelection = data?.startsWith("ansim-drug:") ? data : null;
    const clinicSelection = data?.startsWith("ansim-clinic:") ? data : null;
    const clinicCall = data?.startsWith(CLINIC_CALL_DATA) ? data : null;
    const pilot = this.options.clinicPilots && clinicPilotRequest(text, data);
    if (event.type === "postback" && !choice && !candidateSelection && !clinicSelection && !clinicCall && !pilot && !clinicDemo && !beautyDemo) return;
    const trace = new Trace(this.options.report);
    const start = performance.now();
    trace.mark("received", "ok");
    let outcome: Outcome = "error";
    try {
      const claimed = await trace.step("deduplication", () => this.options.store.claimEvent(event.webhookEventId, this.options.clock()), (result) => result ? "ok" : "duplicate");
      if (!claimed) {
        outcome = "duplicate";
        return;
      }
      const demoReply = clinicDemo ? clinicDemoReply(clinicDemo)
        : beautyDemo ? await beautyDemoReply(this.state, user, beautyDemo, this.options.clock()) : null;
      if (demoReply) {
        await trace.step("reply", () => this.options.line.reply(event.replyToken, [demoReply]));
        outcome = "help";
        return;
      }
      const adTrigger = this.options.adTrigger;
      if (adTrigger && text === adTrigger.phrase && this.options.clinicDemoAllowed?.(user)) {
        const sent = await adTrigger.send(retryKeyFor(`ansim-ad-trigger:${event.webhookEventId}`)).then(() => true, () => false);
        await trace.step("reply", () => this.options.line.reply(event.replyToken, [message(sent
          ? "広告メッセージを全員に配信しました。\n\n광고 메시지를 모든 친구에게 보냈어요."
          : "広告を配信できませんでした。\n\n광고를 보내지 못했어요.")]));
        outcome = sent ? "ok" : "unavailable";
        return;
      }
      if (this.options.sponsors && text === RECOMMEND_TEXT) {
        const sponsors = await this.options.sponsors().catch(() => []);
        const reply = recommendMessage(activeSponsors(sponsors, this.options.clock()), this.options.flexCards ?? false);
        await trace.step("reply", () => this.options.line.reply(event.replyToken, [reply]));
        outcome = "help";
        return;
      }
      if (pilot && this.options.clinicPilots) {
        const catalog = await this.options.clinicPilots().catch(() => null);
        if (!catalog) {
          await trace.step("reply", () => this.options.line.reply(event.replyToken, [message(
            "来院案内を読み込めませんでした。\n少し待ってから、元のリンクを開き直してください。\n\n방문 안내를 불러오지 못했어요.\n잠시 뒤 원래 링크를 다시 열어 주세요.",
          )]));
          outcome = "retry";
          return;
        }
        const reply = clinicPilotReply(catalog, pilot, this.options.clock(), this.options.flexCards ?? false);
        await trace.step("reply", () => this.options.line.reply(event.replyToken, [reply.message]));
        if (reply.measurement) this.options.onPilotEvent?.(reply.measurement);
        outcome = reply.measurement?.result === "shown" ? "ok" : "help";
        return;
      }
      const query = textLookup(text);
      const photoId = event.type === "message" && event.message.type === "image" ? event.message.id : null;
      if (clinicCall) {
        const calls = this.options.clinicCalls;
        if (calls) {
          await calls.handle(user, clinicCall, event.replyToken).catch(() =>
            this.options.line.reply(event.replyToken, [message("電話の操作を処理できませんでした。\n\n전화 요청을 처리하지 못했어요.")]));
        }
        outcome = "help";
        return;
      }
      // Rich menu "電話する · 전화하기" asks for a clinic; "!클리닉 <name>" offers a call to that phone book clinic.
      const callRequest = clinicCallCommand(text);
      const calls = this.options.clinicCalls;
      let callReply: LineMessage | null = null;
      if (text === menu.call.text) callReply = message(CALL_PROMPT);
      else if (callRequest?.strict && !calls?.offerByName) callReply = message("今は電話を受け付けていません。\n\n지금은 전화를 걸 수 없어요.");
      else if (callRequest && calls?.offerByName) {
        const failed = message("電話の準備ができませんでした。少し待ってからもう一度送ってください。\n\n전화를 준비하지 못했어요. 잠시 뒤 다시 보내 주세요.");
        // "!클리닉 …" for a clinic that is not in the phone book stays the information lookup below.
        callReply = await calls.offerByName(user, callRequest.name, callRequest.strict).catch(() => (callRequest.strict ? failed : null));
      }
      if (callReply) {
        await trace.step("reply", () => this.options.line.reply(event.replyToken, [callReply]));
        outcome = "help";
        return;
      }
      const pending = await this.loadPhoto(user);
      const now = Date.now();
      const kind = pending && !pending.processing && pending.expires > now ? pending.kind : null;
      if (clinicSelection) {
        outcome = await this.selectClinic(clinicSelection, user, event.replyToken, trace);
        return;
      }
      if (choice || query || (photoId && kind)) await this.state.delete("clinic_offer", user);
      if (candidateSelection) {
        const [, id, action] = /^ansim-drug:([a-f\d-]{36}):([0-2]|review|retake)$/u.exec(candidateSelection) ?? [];
        const offered = kind === "drug" ? pending?.choices?.find((item) => item.id === id) : undefined;
        if (offered?.products.length && offered.status !== "official" && action === "review") {
          await trace.step("reply", () => this.options.line.reply(event.replyToken, [drugChoiceCard(offered)]));
          outcome = "help";
          return;
        }
        if (offered && pending && action === "retake") {
          pending.processing = true;
          await this.savePhoto(user, pending);
          try {
            await trace.step("reply", () => this.options.line.reply(event.replyToken, [ansimCard({
              tone: "drug", title: offered.name, detail: "この薬の箱だけを撮ってください。\n이 약 상자만 다시 찍어 주세요.",
            }, retakePhoto)]));
            pending.retake = offered;
            pending.expires = Date.now() + PHOTO_SELECTION_TTL_MS;
          } finally {
            pending.processing = false;
            await this.savePhotoIfCurrent(user, pending);
          }
          outcome = "help";
          return;
        }
        const product = offered?.products[Number(action)];
        if (product && pending) {
          pending.processing = true;
          await this.savePhoto(user, pending);
        }
        try {
          const lookedUp = product ? await this.loadDrugInfo(product.item_seq, trace, product.name) : null;
          const active = pending ? await this.isCurrentPhoto(user, pending) : false;
          const info = active ? lookedUp : null;
          const messages: LineMessage[] = info
            ? [drugMessage(info, this.options.flexCards, this.options.drugDetailLiffId)]
            : [{ type: "text", text: product && active ? unavailable : expiredChoices }];
          await trace.step("reply", () => this.options.line.reply(event.replyToken, messages));
          if (info && pending) {
            if (offered?.status !== "official") pending.choices = pending.choices?.filter((item) => item.id !== id);
            if (pending.retake?.id === id) pending.retake = undefined;
            pending.expires = Date.now() + PHOTO_SELECTION_TTL_MS;
          }
          outcome = info ? "ok" : "retry";
        } finally {
          if (product && pending) {
            pending.processing = false;
            await this.savePhotoIfCurrent(user, pending);
          }
        }
        return;
      }
      const drugPhotoAttempt = photoId && kind === "drug" ? pending ?? undefined : undefined;
      if (drugPhotoAttempt) {
        drugPhotoAttempt.processing = true;
        await this.savePhoto(user, drugPhotoAttempt);
      } else if ((photoId && kind === "clinic") || query || (pending && pending.expires <= now)) await this.state.delete("photo", user);
      let answer: Answer;
      let clinicSearch: ClinicOffer | undefined;
      if (choice) {
        const selection: PendingPhoto = { token: randomUUID(), kind: choice, expires: now + PHOTO_SELECTION_TTL_MS, processing: true };
        await this.savePhoto(user, selection);
        await trace.step("reply", () => this.options.line.reply(event.replyToken, [this.requestPhoto(choice, clinicRetake)]));
        selection.expires = Date.now() + PHOTO_SELECTION_TTL_MS;
        selection.processing = false;
        await this.savePhotoIfCurrent(user, selection);
        outcome = "help";
        return;
      } else if (photoId && !kind) {
        answer = { messages: [this.welcomeMessage(true)], outcome: "help" };
      } else if (photoId || query) {
        if (kind === "clinic" && photoId || query?.kind === "clinic") {
          clinicSearch = { id: randomUUID(), candidates: [], expires: 0 };
          await this.saveOffer(user, clinicSearch);
        }
        void this.options.line.showLoading?.(user, 30);
        answer = await this.answer(user, photoId, query, trace, kind, drugPhotoAttempt?.retake)
          .catch(() => ({
            messages: [kind === "clinic" && this.options.flexCards
              ? ansimCard({ tone: "clinic", title: "読み取りをやり直す · 사진 다시 확인하기", detail: unavailable, actions: [clinicRetakeButton] })
              : drugPhotoAttempt?.retake ? { type: "text", text: unavailable, quickReply: retakePhoto } : message(unavailable, true)],
            outcome: "unavailable",
          }));
      } else {
        answer = { messages: [this.welcomeMessage()], outcome: "help" };
      }
      try {
        await trace.step("reply", () => this.options.line.reply(event.replyToken, answer.messages));
      } catch (error) {
        if (drugPhotoAttempt) {
          drugPhotoAttempt.processing = false;
          await this.savePhotoIfCurrent(user, drugPhotoAttempt);
        }
        if (clinicSearch && await this.isCurrentOffer(user, clinicSearch)) await this.state.delete("clinic_offer", user);
        throw error;
      }
      if (clinicSearch && await this.isCurrentOffer(user, clinicSearch)) {
        if (answer.clinicOffer) {
          answer.clinicOffer.expires = Date.now() + PHOTO_SELECTION_TTL_MS;
          await this.saveOffer(user, answer.clinicOffer);
        } else {
          await this.state.delete("clinic_offer", user);
        }
      }
      // A retry keeps the chosen route only if the user has not started another request.
      if (drugPhotoAttempt && await this.isCurrentPhoto(user, drugPhotoAttempt)) {
        const target = drugPhotoAttempt.retake;
        if (target) {
          if (answer.outcome === "partial" || answer.outcome === "ok") {
            drugPhotoAttempt.choices = [
              ...(drugPhotoAttempt.choices ?? []).filter((item) => item.id !== target.id),
              ...(answer.choices ?? []),
            ];
            drugPhotoAttempt.retake = undefined;
          }
          drugPhotoAttempt.processing = false;
          drugPhotoAttempt.expires = Date.now() + PHOTO_SELECTION_TTL_MS;
          await this.savePhoto(user, drugPhotoAttempt);
        } else if (answer.choices?.length || answer.outcome === "partial" || answer.outcome === "retry" || answer.outcome === "unavailable") {
          drugPhotoAttempt.choices = answer.choices;
          drugPhotoAttempt.processing = false;
          drugPhotoAttempt.expires = Date.now() + PHOTO_SELECTION_TTL_MS;
          await this.savePhoto(user, drugPhotoAttempt);
        } else {
          await this.state.delete("photo", user);
        }
      }
      outcome = answer.outcome;
    } finally {
      trace.mark("total", outcome, start);
    }
  }

  private async selectClinic(data: string, user: string, replyToken: string, trace: Trace): Promise<Outcome> {
    const [, id, index] = /^ansim-clinic:([a-f\d-]{36}):([0-3])$/u.exec(data) ?? [];
    const offer = await this.loadOffer(user);
    const candidate = offer && !offer.processing && offer.expires > Date.now() && offer.id === id
      ? offer.candidates[Number(index)] : undefined;
    if (!offer || !candidate || !(candidate.opening || candidate.select)) {
      await trace.step("reply", () => this.options.line.reply(replyToken, [message(expiredChoices)]));
      return "retry";
    }
    offer.processing = true;
    await this.saveOffer(user, offer);
    try {
      const branch = await trace.step("clinic_lookup", async () => {
        if (candidate.opening) return {
          name: candidate.name, address: candidate.address, aliases: [],
          opening: candidate.opening, foreignRegistration: candidate.foreignRegistration,
        };
        const record = await candidate.select?.();
        const address = (value: string) => normalizeClinicAddress(value).replace(/\s+/gu, "");
        return record && address(record.address) === address(candidate.address) ? record : null;
      }, (record) => record ? "ok" : "empty").catch(() => null);
      if (!(await this.isCurrentOffer(user, offer))) {
        await trace.step("reply", () => this.options.line.reply(replyToken, [message(expiredChoices)]));
        return "retry";
      }
      const messages = branch
        ? clinicMessages({ matches: [candidate], addressed: [branch] }, this.options.flexCards, null, await this.clinicCallAction(user, branch))
        : [ansimCard({ tone: "clinic", title: candidate.name, detail: unavailable, actions: [clinicRetakeButton] })];
      await trace.step("reply", () => this.options.line.reply(replyToken, messages));
      if (branch && await this.isCurrentOffer(user, offer)) {
        await this.state.delete("clinic_offer", user);
        return "ok";
      }
      return branch ? "ok" : "unavailable";
    } finally {
      offer.processing = false;
      if (await this.isCurrentOffer(user, offer)) await this.saveOffer(user, offer);
    }
  }

  private async clinicCallAction(user: string, clinic?: Clinic): Promise<FlexButton | undefined> {
    if (!clinic || !this.options.flexCards) return undefined;
    return this.options.clinicCalls?.offer(user, clinic).catch(() => undefined);
  }

  private async answer(user: string, photoId: string | null, query: TextLookup | null, trace: Trace, kind: PhotoKind | null, retake?: DrugChoices): Promise<Answer> {
    const { loadImage, clinicPhoto, drugPhoto } = this.options;
    const image = photoId && loadImage ? await loadImage(photoId, trace) : undefined;
    if (image && kind === "clinic" && clinicPhoto) {
      const result = await trace.step("clinic_photo", () => clinicPhoto(image),
        (match) => match.candidates.length ? "ok" : "empty").catch(() => null);
      if (result?.candidates.length) {
        // The module's photo response does not guarantee the branch address was visible.
        return clinicAnswer({ matches: result.candidates, addressed: [] }, this.options.flexCards, result.confirmed);
      }
    }
    if (image && kind === "drug" && drugPhoto) {
      const names = await trace.step("drug_photo", () => drugPhoto(image),
        (rows) => rows.length ? "ok" : "empty").catch(() => []);
      if (names.length) {
        const answer = await this.drugPhotos(names, trace, retake);
        if (answer.outcome !== "retry") return answer;
        if (retake && names.some(photoReadName)) return answer;
      }
    }
    const reading = photoId && image !== null ? await this.options.readImage(photoId, trace, image) : null;
    if (photoId && kind === "drug") {
      return this.drugPhotos(reading ? localPhotoDrugReadings(reading) : [], trace, retake);
    }
    const input = reading?.replace(/\s+/g, " ").trim() ?? query?.input;
    if (!input) return photoId && kind === "clinic"
      ? clinicAnswer({ matches: [], addressed: [] }, this.options.flexCards)
      : { messages: [message(retry, true)], outcome: "retry" };
    const isClinicQuery = query?.kind === "clinic";
    if (photoId || isClinicQuery) {
      const matches = await trace.step("clinic_lookup", async () => {
        const local = findClinics(await this.options.clinics(), input);
        if (local.addressed.length === 1 || !(isClinicQuery || clinicText.test(input) || local.matches.length)) return local;
        const lookup = this.options.clinicLookup;
        const matching = this.options.matching;
        const lookupInput = isClinicQuery ? query.clinicName ?? input : input;
        const result = lookup
          ? await trace.step("kurinikku", () => lookup(lookupInput), (match) => match.candidates.length ? "ok" : "empty").catch(() => null)
          : null;
        const model = result ?? (matching
          ? await trace.step("clinic_model", () => matching.clinic(lookupInput), (match) => match.candidates.length ? "ok" : "empty").catch(() => null)
          : null);
        if (!model?.candidates.length) return local;
        return {
          matches: model.candidates,
          addressed: model.confirmed ? clinicsAtAddress([model.confirmed], input) : [],
        };
      },
        (result) => result.addressed.length === 1 ? "ok" : result.matches.length ? "partial" : "empty");
      const callAction = await this.clinicCallAction(user, matches.addressed.length === 1 ? matches.addressed[0] : undefined);
      return clinicAnswer(matches, this.options.flexCards, null, callAction);
    }

    const names = drugNames(input);
    const drugLookup = this.options.drugs;
    if (!names.length) return { messages: [message(retry, true)], outcome: "retry" };
    if (!drugLookup) {
      trace.mark("drug_match", "unavailable");
      return { messages: [message(unavailable, true)], outcome: "unavailable" };
    }
    const matches = await trace.step("drug_match", async () => {
      const matching = this.options.matching;
      if (!matching) return drugLookup.match(names);
      const local = await drugLookup.match(names).catch(() => null);
      const matches = await Promise.all(names.map(async (name) => {
        const exact = local?.find(({ input }) => input === name);
        if (confirmedDrugCode(name, exact)) return exact;
        return await trace.step("drug_model", () => matching.drug(name), (match) => match ? "ok" : "empty").catch(() => null) ?? exact;
      }));
      if (!local && matches.every((match) => !match)) throw new Error("Drug match unavailable");
      return matches.filter((match): match is DrugMatch => Boolean(match));
    },
      (results) => results.some((row) => row.status === "found" && row.item_seq) ? "ok" : "empty");
    return this.drugAnswer(names, matches, drugLookup, trace);
  }

  private async drugPhotos(readings: DrugPhotoReading[], trace: Trace, retake?: DrugChoices): Promise<Answer> {
    if (!this.options.flexCards) return drugPhotoAnswer(readings);
    const distinct = new Map<string, { reading: DrugPhotoReading; name: string }>();
    for (const reading of readings) {
      const name = photoReadName(reading);
      const identity = drugKey(reading.name);
      if (name && (!distinct.has(identity) || reading.exactProduct)) distinct.set(identity, { reading, name });
    }
    const products = [...distinct.values()].slice(0, MAX_DRUG_PHOTO_NAMES);
    if (retake) {
      const stem = key(retake.name);
      const readStem = key(products[0]?.name ?? "");
      const sameName = drugNameEnding.test(retake.name) ? readStem === stem : readStem.startsWith(stem);
      if (products.length !== 1 || !sameName) {
        return { messages: [{ type: "text", text: retakeMismatch, quickReply: retakePhoto }], outcome: "retry" };
      }
    }
    if (!products.length) return { messages: [{ type: "text", text: drugPhotoRetry, quickReply: retakePhoto }], outcome: "retry" };

    const rows = await Promise.all(products.map(async ({ reading, name }): Promise<{ name: string; choice: DrugChoices }> => {
      const exact = reading.exactProduct;
      if (exact && /^\d{9}$/.test(exact.item_seq) && reading.name.match(strengthLabel)
        && drugKey(reading.name) === drugKey(exact.name)) {
        const info = await this.loadDrugInfo(exact.item_seq, trace, exact.name);
        if (info) return {
          name: info.product.name.replace(/\s*\([^()]*\)\s*$/u, ""),
          choice: { id: randomUUID(), name, products: [exact], status: "official" },
        };
      }
      const label = photoDrugLabel(name, reading.candidates ?? []);
      return { name, choice: drugChoices(reading, name, label.status) };
    }));
    const choices = rows.map(({ choice }) => choice);
    return {
      messages: [drugPhotoResultCard(rows)], choices,
      outcome: choices.every(({ status }) => status === "official") ? "ok" : "partial",
    };
  }

  private loadDrugInfo(code: string, trace: Trace, expectedName?: string) {
    return trace.step("drug_info", async () => {
      const result = await this.options.drugs?.info(code);
      return result?.product.item_seq === code && (!expectedName || drugKey(result.product.name) === drugKey(expectedName))
        ? result : null;
    }, (result) => result ? "ok" : "empty").catch(() => null);
  }

  private async drugAnswer(names: string[], matches: DrugMatch[], drugLookup: DrugLookup, trace: Trace): Promise<Answer> {
    const results = await Promise.all(names.map(async (name) => {
      const match = matches.find(({ input }) => input === name);
      // The lookup can resolve a base name by ingredient. Require the complete
      // official spelling (allowing its parenthesized ingredient annotation).
      const code = confirmedDrugCode(name, match);
      if (code) {
        const info = await this.loadDrugInfo(code, trace);
        if (info) return { output: drugMessage(info, this.options.flexCards, this.options.drugDetailLiffId), matched: true, unavailable: false };
        return { output: message(`${name}\n\n${unavailable}`, true), matched: false, unavailable: true };
      }
      const candidates = match?.candidate_items?.filter((item) => typeof item?.name === "string" && item.name.length <= 160).slice(0, 3).map(({ name }) => name) ?? [];
      if (this.options.flexCards) return {
        output: ansimCard({
          tone: "drug", eyebrow: "確認が必要 · 확인 필요", title: "薬の規格を確認 · 약품 함량 확인",
          rows: [
            { label: "入力した名前 · 입력한 이름", value: name },
            ...((candidates.length ? candidates : match?.name && match.matched_by === "product_name" ? [match.name] : [])
              .map((value) => ({ label: "製品候補 · 제품 후보", value }))),
          ],
          detail: drugRetry,
        }, message("", true).quickReply),
        matched: false, unavailable: false,
      };
      return { output: message(`製品を特定できませんでした · 제품을 특정하지 못했어요\n${name}\n\n${candidates.length ? candidates.join("\n") + "\n\n" : ""}${drugRetry}`, true), matched: false, unavailable: false };
    }));
    const confirmed = results.filter(({ matched }) => matched).length;
    const messages = [...results.map(({ output }) => output), message("薬剤師に見せる質問 · 약사에게 보여줄 질문\n\n제가 받은 약의 정확한 제품명과 성분을 확인해 주실 수 있나요?\n제가 이미 복용 중인 약과 함께 사용해도 되는지도 확인 부탁드립니다.\n\n受け取った薬の製品名と成分、すでに使っている薬と一緒に使えるかを薬剤師に確認してください。", confirmed < results.length)];
    return { messages, outcome: confirmed === results.length ? "ok" : confirmed ? "partial" : results.some((result) => result.unavailable) ? "unavailable" : "retry" };
  }
}
