import { randomUUID } from "node:crypto";
import type { LineGateway } from "../line-agent/line/client";
import type { FlexBubble, FlexButton, LineAction, LineEvent, LineMessage } from "../line-agent/line/types";
import type { AgentStore } from "../line-agent/store";
import { ansimCard, cardColors, DRUG_INFO_LABEL, MFDS_SEARCH } from "./cards";
import branding from "./branding.json";
import menu from "./menu.json";
import { Trace, type Outcome, type Reporter } from "./telemetry";

type ClinicReference = { url: string; checkedAt: string };
export type Clinic = {
  name: string;
  address: string;
  aliases: string[];
  opening: ClinicReference;
  foreignRegistration?: ClinicReference;
};

type DrugCandidate = { name: string; item_seq: string };
export type DrugMatch = { input: string; status: string; name?: string; item_seq?: string | null; matched_by?: string; candidate_items?: DrugCandidate[] };
export type DrugPhotoReading = { name: string; candidates?: string[]; products?: DrugCandidate[]; exactProduct?: DrugCandidate };
type Caution = { title: string; items: string[] };
type DrugInfo = {
  status: "ok" | "no_document";
  product: DrugCandidate;
  ingredients: { code?: string; ko: string; ja: string }[];
  amounts?: Record<string, string> | null;
  per?: string | null;
  per_ja?: string | null;
  unrecognized_ingredients?: string[];
  efficacy?: string[] | null;
  cautions?: Caution[] | null;
  source?: { efficacy: string[]; cautions: Caution[] };
};

export interface DrugLookup {
  match(names: string[]): Promise<DrugMatch[]>;
  info(code: string): Promise<DrugInfo | null>;
  photo?(image: Buffer): Promise<DrugPhotoReading[]>;
}

export const MAX_DRUG_PHOTO_NAMES = 10;

type ClinicCandidate = Pick<Clinic, "name" | "address"> & Partial<Pick<Clinic, "opening" | "foreignRegistration">> & {
  select?: () => Promise<Clinic | null>;
};
export type ClinicLookup = (text: string) => Promise<{ candidates: ClinicCandidate[]; confirmed: Clinic | null }>;

export interface MatchingLookup {
  clinic: ClinicLookup;
  drug(name: string): Promise<DrugMatch | null>;
}

const photoHelp = "種類を選んでから写真を送ってください。\n診療所の名前や薬の名前と規格を入力して調べることもできます。\n\n사진 유형을 고른 뒤 사진을 보내 주세요.\n병원 이름이나 약 이름·함량을 입력해서 조회할 수도 있어요.";
const choosePhotoFirst = "下のボタンで種類を選んでから、写真を送り直してください。\n\n아래 버튼에서 사진 유형을 고른 뒤 사진을 다시 보내 주세요.";
const photoActions = { clinic: menu.clinic, drug: menu.drug };
type PhotoKind = keyof typeof photoActions;
const photoChoice: Record<PhotoKind, Extract<LineAction, { type: "postback" }>> = {
  clinic: { type: "postback", label: "広告写真 · 클리닉 광고", displayText: "広告写真 · 클리닉 광고", data: "ansim:photo:clinic" },
  drug: { type: "postback", label: "薬の箱 · 약 포장", displayText: "薬の箱 · 약 포장", data: "ansim:photo:drug" },
};
const clinicRetakeData = "ansim:photo:clinic:retake";
const clinicRetakeButton: FlexButton = {
  type: "button", height: "sm", style: "link", color: cardColors.forest,
  action: { type: "postback", label: "広告を撮り直す · 광고 다시 찍기", data: clinicRetakeData },
};
type ClinicOffer = { id: string; candidates: ClinicCandidate[]; expires: number; processing?: boolean };
type DrugChoices = { id: string; name: string; products: DrugCandidate[]; scoped?: boolean };
type PendingPhoto = { kind: PhotoKind; expires: number; processing?: boolean; choices?: DrugChoices[]; retake?: DrugChoices };
const PHOTO_SELECTION_TTL_MS = 120_000;
type Answer = { messages: LineMessage[]; outcome: Outcome; choices?: DrugChoices[]; clinicOffer?: ClinicOffer };
const photoNotice = {
  clinic: {
    title: "広告の写真を送る · 광고 사진 보내기",
    detail: "クリニック名と住所が見える写真を1枚選んでください。\n個人情報は隠してください。\n\n병원 이름과 주소가 보이는 사진 한 장을 골라 주세요.\n개인정보는 가려 주세요.",
    external: "画像は外部AIで読み取ります。\n외부 AI가 사진을 읽어요.",
  },
  drug: {
    title: "薬の箱の写真を送る · 약 포장 사진 보내기",
    detail: "薬の名前と含有量（mgなど）が見える写真を1枚選んでください。\n処方箋や個人情報の写った写真は送らないでください。\n\n약 이름과 함량(mg 등)이 보이는 사진 한 장을 골라 주세요.\n처방전이나 개인정보가 보이는 사진은 보내지 마세요.",
    external: "画像はGeminiで読み取ります。\nGemini가 사진을 읽어요.",
  },
};
const retry = "名前・支店名、または薬の名前が見える写真をもう一度送ってください。\n이름과 지점명 또는 약 이름이 보이는 사진을 다시 보내 주세요.";
const drugPhotoRetry = "薬の名前を読み取れませんでした。\n名前がはっきり見える写真を送ってください。\n약 이름을 읽지 못했어요.\n이름이 잘 보이도록 다시 찍어 주세요.";
const drugPhotoSource = "公式サイトで製品名を検索すると、成分や承認情報が確認できます。\n\n공식 사이트 ‘의약품안전나라’에서 제품명으로 검색하면 성분과 허가 정보를 확인할 수 있어요.";
const expiredChoices = "この項目は確認済みか、選択期限が切れています。\n이 항목은 이미 확인했거나 선택 시간이 지났어요.";
const retakeMismatch = "選んだ薬を確認できませんでした。\nその箱だけを撮ってください。\n선택한 약을 확인하지 못했어요.\n그 약 상자만 다시 찍어 주세요.";
const retakePhoto: LineMessage["quickReply"] = {
  items: [{ type: "action", action: { type: "camera", label: "撮り直す · 다시 찍기" } }],
};
const drugRetry = "公式情報を調べるには、箱に書かれた名前と規格を「!薬 名前 規格」の形で送ってください。\n공식 정보를 조회하려면 포장에 적힌 이름과 함량을 ‘!약 이름 함량’ 형식으로 보내 주세요.";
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

function drugChoices(reading: DrugPhotoReading, name: string, id = randomUUID()): DrugChoices {
  const stem = key(name);
  const related = stem.length >= 3 ? (reading.products ?? [])
    .filter((product) => /^\d{9}$/.test(product.item_seq) && key(photoDrugName(product.name)).startsWith(stem)) : [];
  return { id, name, products: [...new Map(related.map((product) => [product.item_seq, product])).values()].slice(0, 3) };
}

const mfdsSearchButton: FlexButton = { type: "button", height: "sm", style: "link", color: cardColors.forest,
  action: { type: "uri", label: "食薬処 · 식약처 공식 검색", uri: MFDS_SEARCH } };

function drugChoiceCard(choice: DrugChoices, partial: boolean, scoped: boolean) {
  const labels = choice.products.map(({ name }) => name.replace(/\s*\([^()]*\)\s*$/u, ""));
  const numbered = labels.some((label) => Array.from(label).length > 40) || new Set(labels).size < labels.length;
  const actions: FlexButton[] = labels.map((label, index) => ({
    type: "button", height: "sm", style: "secondary",
    action: { type: "postback", label: numbered ? `候補 · 후보 ${index + 1}` : label, data: `ansim-drug:${choice.id}:${index}` },
  }));
  if (scoped) actions.push({
    type: "button", height: "sm", style: "link", color: cardColors.forest,
    action: { type: "postback", label: "この薬を撮り直す · 이 약 다시 찍기", data: `ansim-drug:${choice.id}:retake` },
  });
  return ansimCard({
    tone: "drug",
    title: partial ? "名前の一部のみ読み取り · 이름 일부만 읽음" : "薬の規格を確認 · 약품 함량 확인",
    list: [`・${choice.name}`, ...(numbered ? labels.map((label, index) => `${index + 1}. ${label} (${choice.products[index].item_seq})`) : [])],
    detail: labels.length
      ? "箱の名前と含有量が同じ候補を選んでください。\n포장에 적힌 이름과 함량이 같은 후보를 골라 주세요."
      : "名前と含有量が見えるように、この箱だけを撮ってください。\n이름과 함량이 보이도록 이 약 상자만 찍어 주세요.",
    actions: [...actions, mfdsSearchButton],
  }, scoped ? undefined : retakePhoto);
}

function drugPhotoAnswer(readings: DrugPhotoReading[], flex = false): Answer {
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
    messages: [flex ? { type: "text", text: drugPhotoRetry, quickReply: retakePhoto } : message(drugPhotoRetry, true)], outcome: "retry",
  };
  const suffix: Record<PhotoDrugLabel["status"], string> = {
    read: "", candidate: "（候補 · 이름 후보）", partial: "（名前の一部のみ読み取り · 이름 일부만 읽음）",
  };
  const list = [...names.values()].slice(0, MAX_DRUG_PHOTO_NAMES)
    .map(({ name, status }) => `・${name}${suffix[status]}`);
  const compare = "パッケージに書かれた名前と見比べてください。\n포장에 적힌 이름과 비교해 주세요.";
  const reading = readings.length === 1 ? readings[0] : null;
  const choice = flex && reading ? drugChoices(reading, photoReadName(reading)) : null;
  const partial = [...names.values()].some(({ status }) => status === "partial");
  if (choice && choice.products.length > 1) {
    return { messages: [drugChoiceCard(choice, partial, false)], outcome: "partial", choices: [choice] };
  }
  if (flex) return {
    messages: [
      ansimCard({
        tone: "drug", title: "読み取った薬の名前 · 사진에서 읽은 약 이름", list, detail: compare,
      }),
      ansimCard({
        tone: "official", eyebrow: "公的な情報源 · 공식 출처", title: "食品医薬品安全処 · 식품의약품안전처",
        detail: drugPhotoSource,
        actions: [{ type: "button", height: "sm", style: "primary", color: cardColors.forest,
          action: { type: "uri", label: "公式検索 · 공식 검색", uri: MFDS_SEARCH } }],
      }, partial ? retakePhoto : undefined),
    ],
    outcome: partial ? "partial" : "ok",
  };
  return {
    messages: [
      message(`写真から読み取った薬の名前 · 사진에서 읽은 약 이름\n\n${list.join("\n")}\n\n${compare}`),
      message(`食品医薬品安全処 · 식품의약품안전처\n\n${drugPhotoSource}\n\n${MFDS_SEARCH}`),
    ],
    outcome: "ok",
  };
}

function drugPhotoCardMessages(cards: ReturnType<typeof ansimCard>[]): LineMessage[] {
  const messages: LineMessage[] = [];
  // At most ten products per photo and at most five messages in one LINE reply.
  for (let index = 0; index < cards.length; index += 2) {
    const first = cards[index];
    const second = cards[index + 1];
    if (!second) {
      messages.push(first);
      continue;
    }
    const contents: FlexBubble[] = [first.contents, second.contents];
    messages.push({
      type: "flex",
      altText: Array.from(`${first.altText} / ${second.altText}`).slice(0, 180).join(""),
      contents: { type: "carousel", contents },
    });
  }
  return messages;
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

function clinicMessages({ matches, addressed }: { matches: ClinicCandidate[]; addressed: Clinic[] }, flex = false, selected?: Clinic | null): LineMessage[] {
  if (!matches.length) {
    const title = "照合できる資料が見つかりませんでした。 · 일치하는 기관 자료를 찾지 못했어요.";
    return [flex ? ansimCard({
      tone: "clinic", title, detail: "名前と住所が入るように広告を撮ってください。\n이름과 주소가 함께 나오도록 광고를 찍어 주세요.",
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
    ? `外国人患者誘致機関リストで確認 · 외국인환자 유치기관 목록에서 확인 (${foreignRegistration.checkedAt})\n${foreignRegistration.url}`
    : "外国人患者誘致機関の登録は確認できませんでした。\n외국인환자 유치기관 등록 여부는 확인하지 못했어요.";
  const limits = "料金・通訳・施術の品質は資料からは確認できません。\n총액·통역·시술 품질은 자료에서 확인할 수 없어요.";
  return [
    flex ? ansimCard({
      tone: "clinic", eyebrow: "クリニックの公的情報 · 클리닉 공식 정보", title: name,
      rows: [{ label: "住所 · 주소", value: address }, { label: "資料の基準日 · 자료 기준일", value: opening.checkedAt }],
      detail: `${registration}\n\n${limits}`,
      actions: [{ type: "button", style: "primary", height: "sm", color: cardColors.forest,
        action: { type: "uri", label: "公的資料 · 심평원 자료", uri: opening.url } }],
    }) : message(`クリニックの公的情報 · 클리닉 공식 정보\n${name}\n${address}\n\n審査評価院の資料で確認 · 심평원 자료에서 확인 (${opening.checkedAt})\n${opening.url}\n\n${registration}\n\n${limits}`),
    message("受付に見せる質問 · 접수처에 보여줄 질문\n\n1. 부가세를 포함한 총액은 얼마인가요?\n税込みの総額はいくらですか？\n2. 일본어 통역을 이용할 수 있나요?\n日本語の通訳は利用できますか？\n3. 취소·환불 조건은 어떻게 되나요?\nキャンセル・返金の条件は何ですか？\n4. 시술 뒤 이상이 생기면 어디로 연락하나요?\n施術後に異変があった場合はどこに連絡すればよいですか？\n\n薬を受け取ったら、その写真を送れます。\n약을 받았다면 포장 사진을 보내 주세요.", true),
  ];
}

function clinicAnswer(result: { matches: ClinicCandidate[]; addressed: Clinic[] }, flex = false, selected?: Clinic | null): Answer {
  const { matches, addressed } = result;
  if (!flex || addressed.length === 1 || matches.length < 2) {
    return { messages: clinicMessages(result, flex, selected), outcome: addressed.length === 1 ? "ok" : "retry" };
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
      tone: "clinic", eyebrow: "クリニック候補 · 클리닉 후보", title: "広告と同じ住所を選ぶ · 광고와 같은 주소 선택",
      rows: candidates.map(({ name, address, opening, select }, index) => ({
        label: `${index + 1}. ${name}`,
        value: opening || select ? address : `${address}\n公的資料を開けません。\n공식 자료를 열 수 없어요.`,
      })),
      detail: "住所が途中で切れている場合は、広告を撮り直してください。\n주소가 잘렸다면 광고를 다시 찍어 주세요.",
      actions: [...choices, clinicRetakeButton],
    })],
    outcome: "partial",
    clinicOffer,
  };
}

function drugMessage(info: DrugInfo, flex: true): ReturnType<typeof ansimCard>;
function drugMessage(info: DrugInfo, flex?: boolean): LineMessage;
function drugMessage(info: DrugInfo, flex = false): LineMessage {
  const { product } = info;
  const url = `https://nedrug.mfds.go.kr/pbp/CCBBB01/getItemDetail?itemSeq=${product.item_seq}`;
  const ingredients = info.ingredients.map(({ code, ja, ko }) => {
    const amount = code && info.per ? info.amounts?.[code] : null;
    const name = ja === ko ? ko : `${ja}（${ko}）`;
    return `・${name}${amount ? ` ${amount}` : ""}`;
  }).join("\n");
  const basis = info.per && info.ingredients.some(({ code }) => code && info.amounts?.[code])
    ? `\n表示の基準 · 표시 기준: ${info.per_ja ? `${info.per_ja} / ` : ""}${info.per}\n1回の服用量ではありません。\n1회 복용량이 아니에요.` : "";
  const safeIngredients = ingredients.length <= 750 && ingredients ? ingredients : "成分は公式資料をご確認ください。\n성분은 공식 자료를 확인해 주세요.";
  const gaps = info.unrecognized_ingredients?.length ? "\n一部の成分を確認できませんでした。\n일부 성분은 확인하지 못했어요." : "";
  const excerpt = (efficacy: string[], cautions: Caution[]) => [
    efficacy.join("\n"), ...cautions.map(({ title, items }) => `${title}\n${items.join("\n")}`),
  ].filter(Boolean).join("\n\n");
  const ja = info.efficacy && info.cautions ? excerpt(info.efficacy, info.cautions) : "";
  const ko = info.source ? excerpt(info.source.efficacy, info.source.cautions) : "";
  const official = ko && ja.length + ko.length <= 2800
    ? `${ja ? `日本語訳\n${ja}\n\n` : "日本語訳を表示できませんでした。\n일본어 번역을 표시하지 못했어요.\n\n"}韓国語原文 · 한국어 원문\n${ko}`
    : "効能・注意事項は公式の添付文書でご確認ください。\n효능·주의사항은 공식 허가문서에서 확인해 주세요.";
  if (flex) return ansimCard({
    tone: "official", eyebrow: DRUG_INFO_LABEL, title: product.name,
    rows: [{ label: "成分 · 성분", value: `${safeIngredients}${safeIngredients === ingredients ? basis : ""}${gaps}` }],
    detail: official,
    actions: [{ type: "button", style: "primary", height: "sm", color: cardColors.forest,
      action: { type: "uri", label: "承認情報 · 식약처 자료", uri: url } }],
  });
  return message(`医薬品の公式情報 · 의약품 공식 정보\n${product.name}\n\n成分 · 성분\n${safeIngredients}${safeIngredients === ingredients ? basis : ""}${gaps}\n\n${official}\n\n出典 · 출처 (식약처)\n${url}`);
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
  flexCards?: boolean;
};

export class AnsimAgent {
  private readonly pendingPhotos = new Map<string, PendingPhoto>();
  private readonly pendingClinicOffers = new Map<string, ClinicOffer>();

  constructor(private readonly options: Options) {}

  welcomeMessage(resend = false): LineMessage {
    const title = resend ? "どちらの写真ですか？ · 어떤 사진인가요?"
      : "韓国の薬やクリニックを確認 · 한국 약과 클리닉 확인";
    const detail = resend ? choosePhotoFirst : photoHelp;
    if (this.options.flexCards) return ansimCard({
      tone: "guide", title, detail,
      ...(!resend ? { eyebrow: `${branding.ja} · ${branding.ko}` } : {}),
      actions: [
        { type: "button", style: "secondary", color: cardColors.mint, action: photoChoice.clinic },
        { type: "button", style: "secondary", color: cardColors.sand, action: photoChoice.drug },
      ],
    });
    const items = Object.values(photoChoice).map((action) => ({ type: "action" as const, action }));
    return { type: "text", text: `${title.replace(" · ", "\n")}\n\n${detail}`, quickReply: { items } };
  }

  private requestPhoto(kind: PhotoKind, retaking = false): LineMessage {
    const { title, detail, external } = photoNotice[kind];
    const reader = kind === "clinic" ? this.options.clinicPhoto : this.options.drugPhoto;
    const instructions = reader ? `${detail}\n\n${external}` : detail;
    const quickReply = { items: [{
      type: "action" as const, action: { type: "cameraRoll" as const, label: "写真を選ぶ · 사진 고르기" },
    }] };
    return this.options.flexCards
      ? ansimCard({ tone: kind, title, detail: instructions }, retaking ? retakePhoto : quickReply)
      : { type: "text", text: `${title}\n\n${instructions}`, quickReply };
  }

  async handleEvent(event: LineEvent) {
    if (event.source.type !== "user" || (event.type !== "message" && event.type !== "follow" && event.type !== "postback")) return;
    const text = event.type === "message" && event.message.type === "text" ? event.message.text.trim() : "";
    const data = event.type === "postback" ? event.postback.data : null;
    const clinicRetake = data === clinicRetakeData;
    const choice = text === photoActions.clinic.text || data === photoChoice.clinic.data || clinicRetake ? "clinic"
      : text === photoActions.drug.text || data === photoChoice.drug.data ? "drug" : null;
    const candidateSelection = data?.startsWith("ansim-drug:") ? data : null;
    const clinicSelection = data?.startsWith("ansim-clinic:") ? data : null;
    if (event.type === "postback" && !choice && !candidateSelection && !clinicSelection) return;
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
      const query = textLookup(text);
      const photoId = event.type === "message" && event.message.type === "image" ? event.message.id : null;
      const user = event.source.userId;
      const pending = this.pendingPhotos.get(user);
      const now = Date.now();
      const kind = pending && !pending.processing && pending.expires > now ? pending.kind : null;
      if (clinicSelection) {
        outcome = await this.selectClinic(clinicSelection, user, event.replyToken, trace);
        return;
      }
      if (choice || query || (photoId && kind)) this.pendingClinicOffers.delete(user);
      if (candidateSelection) {
        const [, id, action] = /^ansim-drug:([a-f\d-]{36}):([0-2]|retake)$/u.exec(candidateSelection) ?? [];
        const offered = kind === "drug" ? pending?.choices?.find((item) => item.id === id) : undefined;
        if (offered && pending && action === "retake") {
          pending.processing = true;
          try {
            await trace.step("reply", () => this.options.line.reply(event.replyToken, [ansimCard({
              tone: "drug", title: offered.name, detail: "この薬の箱だけを撮ってください。\n이 약 상자만 다시 찍어 주세요.",
            }, retakePhoto)]));
            if (this.pendingPhotos.get(user) === pending) {
              pending.retake = offered;
              pending.expires = Date.now() + PHOTO_SELECTION_TTL_MS;
            }
          } finally {
            pending.processing = false;
          }
          outcome = "help";
          return;
        }
        const product = offered?.products[Number(action)];
        if (product && pending) pending.processing = true;
        try {
          const lookedUp = product ? await this.loadDrugInfo(product.item_seq, trace, product.name) : null;
          const active = pending && this.pendingPhotos.get(user) === pending;
          const info = active ? lookedUp : null;
          const messages: LineMessage[] = info
            ? [{ ...drugMessage(info, this.options.flexCards), ...(!offered?.scoped ? { quickReply: retakePhoto } : {}) }]
            : [{ type: "text", text: product && active ? unavailable : expiredChoices }];
          await trace.step("reply", () => this.options.line.reply(event.replyToken, messages));
          if (info && pending && this.pendingPhotos.get(user) === pending) {
            pending.choices = pending.choices?.filter((item) => item.id !== id);
            if (pending.retake?.id === id) pending.retake = undefined;
            pending.expires = Date.now() + PHOTO_SELECTION_TTL_MS;
          }
          outcome = info ? "ok" : "retry";
        } finally {
          if (product && pending) pending.processing = false;
        }
        return;
      }
      const drugPhotoAttempt = photoId && kind === "drug" ? pending : undefined;
      if (drugPhotoAttempt) drugPhotoAttempt.processing = true;
      else if ((photoId && kind === "clinic") || query || (pending && pending.expires <= now)) this.pendingPhotos.delete(user);
      let answer: Answer;
      let clinicSearch: ClinicOffer | undefined;
      if (choice) {
        if (this.pendingPhotos.size >= 512) {
          const oldest = this.pendingPhotos.keys().next().value;
          if (oldest !== undefined) this.pendingPhotos.delete(oldest);
        }
        const selection: PendingPhoto = { kind: choice, expires: now + PHOTO_SELECTION_TTL_MS, processing: true };
        this.pendingPhotos.set(user, selection);
        await trace.step("reply", () => this.options.line.reply(event.replyToken, [this.requestPhoto(choice, clinicRetake)]));
        selection.expires = Date.now() + PHOTO_SELECTION_TTL_MS;
        selection.processing = false;
        outcome = "help";
        return;
      } else if (photoId && !kind) {
        answer = { messages: [this.welcomeMessage(true)], outcome: "help" };
      } else if (photoId || query) {
        if (kind === "clinic" && photoId || query?.kind === "clinic") {
          if (this.pendingClinicOffers.size >= 512) {
            const oldest = this.pendingClinicOffers.keys().next().value;
            if (oldest !== undefined) this.pendingClinicOffers.delete(oldest);
          }
          clinicSearch = { id: "", candidates: [], expires: 0 };
          this.pendingClinicOffers.set(user, clinicSearch);
        }
        void this.options.line.showLoading?.(user, 30);
        answer = await this.answer(photoId, query, trace, kind, drugPhotoAttempt?.retake)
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
        if (drugPhotoAttempt) drugPhotoAttempt.processing = false;
        if (clinicSearch && this.pendingClinicOffers.get(user) === clinicSearch) this.pendingClinicOffers.delete(user);
        throw error;
      }
      if (clinicSearch && this.pendingClinicOffers.get(user) === clinicSearch) {
        if (answer.clinicOffer) {
          answer.clinicOffer.expires = Date.now() + PHOTO_SELECTION_TTL_MS;
          this.pendingClinicOffers.set(user, answer.clinicOffer);
        } else {
          this.pendingClinicOffers.delete(user);
        }
      }
      // A retry keeps the chosen route only if the user has not started another request.
      if (drugPhotoAttempt && this.pendingPhotos.get(user) === drugPhotoAttempt) {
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
        } else if (answer.outcome === "partial" || answer.outcome === "retry" || answer.outcome === "unavailable") {
          drugPhotoAttempt.choices = answer.choices;
          drugPhotoAttempt.processing = false;
          drugPhotoAttempt.expires = Date.now() + PHOTO_SELECTION_TTL_MS;
        } else {
          this.pendingPhotos.delete(user);
        }
      }
      outcome = answer.outcome;
    } finally {
      trace.mark("total", outcome, start);
    }
  }

  private async selectClinic(data: string, user: string, replyToken: string, trace: Trace): Promise<Outcome> {
    const [, id, index] = /^ansim-clinic:([a-f\d-]{36}):([0-3])$/u.exec(data) ?? [];
    const offer = this.pendingClinicOffers.get(user);
    const candidate = offer && !offer.processing && offer.expires > Date.now() && offer.id === id
      ? offer.candidates[Number(index)] : undefined;
    if (!offer || !candidate || !(candidate.opening || candidate.select)) {
      await trace.step("reply", () => this.options.line.reply(replyToken, [message(expiredChoices)]));
      return "retry";
    }
    offer.processing = true;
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
      if (this.pendingClinicOffers.get(user) !== offer) {
        await trace.step("reply", () => this.options.line.reply(replyToken, [message(expiredChoices)]));
        return "retry";
      }
      const messages = branch
        ? clinicMessages({ matches: [candidate], addressed: [branch] }, this.options.flexCards)
        : [ansimCard({ tone: "clinic", title: candidate.name, detail: unavailable, actions: [clinicRetakeButton] })];
      await trace.step("reply", () => this.options.line.reply(replyToken, messages));
      if (branch && this.pendingClinicOffers.get(user) === offer) this.pendingClinicOffers.delete(user);
      return branch ? "ok" : "unavailable";
    } finally {
      offer.processing = false;
    }
  }

  private async answer(photoId: string | null, query: TextLookup | null, trace: Trace, kind: PhotoKind | null, retake?: DrugChoices): Promise<Answer> {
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
      return clinicAnswer(matches, this.options.flexCards);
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
    if (!products.length) return drugPhotoAnswer(readings, true);

    const results = await Promise.all(products.map(async ({ reading, name }) => {
      const exact = reading.exactProduct;
      if (exact && /^\d{9}$/.test(exact.item_seq) && reading.name.match(strengthLabel)
        && drugKey(reading.name) === drugKey(exact.name)) {
        const info = await this.loadDrugInfo(exact.item_seq, trace, exact.name);
        if (info) return { card: drugMessage(info, true) };
      }
      const choices = { ...drugChoices(reading, name), scoped: true };
      const partial = photoDrugLabel(name, reading.candidates ?? []).status === "partial";
      return { card: drugChoiceCard(choices, partial, true), choices };
    }));
    if (!retake && products.length === 1 && results[0].choices) {
      return drugPhotoAnswer(readings, true);
    }
    const choices = results.flatMap((result) => result.choices ? [result.choices] : []);
    return { messages: drugPhotoCardMessages(results.map(({ card }) => card)), outcome: choices.length ? "partial" : "ok", choices };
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
        if (info) return { output: drugMessage(info, this.options.flexCards), matched: true, unavailable: false };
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
