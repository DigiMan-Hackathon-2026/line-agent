import { afterEach, describe, expect, it, vi } from "vitest";
import { RecordingLineGateway } from "../line-agent/line/client";
import type { FlexComponent, LineAction, LineEvent, LineMessage } from "../line-agent/line/types";
import { MemoryAgentStore } from "../line-agent/store";
import { kusuriLookup } from "./adapters.server";
import { parseClinicPilots } from "./clinic-pilot";
import { AnsimAgent, type DrugLookup, type MatchingLookup } from "./agent";
import { cardColors } from "./cards";
import { drugDetailLiffId, formatDrugInfo } from "./drug-info";
import { chikumyeonLookup, kurinikkuLookup, kurinikkuPhotoLookup, kurinikkuSelect } from "./matching.server";
import menu from "./menu.json";
import type { Event } from "./telemetry";
import { MemoryUserStateStore } from "./user-state";

vi.mock("server-only", () => ({}));
afterEach(() => vi.unstubAllGlobals());

const item = { name: "타이레놀정500밀리그람(아세트아미노펜)", item_seq: "202106092" };
const clinic = {
  name: "예시클리닉", address: "서울 예시로 1", aliases: ["例クリニック"],
  opening: { url: "https://www.hira.or.kr/", checkedAt: "2026-11-28" },
};
function image(id: string, group = false): Extract<LineEvent, { type: "message" }> {
  return {
    type: "message", webhookEventId: id, timestamp: 0, replyToken: id,
    source: group ? { type: "group", groupId: "group", userId: "user" } : { type: "user", userId: "user" },
    message: { type: "image", id },
  };
}
function setup(matching?: MatchingLookup | null, clinicLookup = kurinikkuLookup(undefined),
  photos?: Partial<Pick<ConstructorParameters<typeof AnsimAgent>[0], "loadImage" | "clinicPhoto" | "drugPhoto" | "flexCards" | "drugDetailLiffId" | "clinicCalls" | "clinicDemoAllowed" | "clock" | "state" | "clinicSelect" | "clinicPilots" | "onPilotEvent" | "sponsors" | "adTrigger">>) {
  const names = new Map([["clinic", "例クリニック 서울 예시로 1 2층"], ["unclear", "例クリニック"], ["wrong-address", "例クリニック 서울 예시로 10"], ["sub-address", "例クリニック 서울 예시로 1-1"], ["decimal", "예시약정2.5mg"], ["medicine", "이름 홍길동 타이레놀 정 500밀리그램 아세트아미노펜"], ["ambiguous", "타이레놀정"]]);
  const readImage = vi.fn(async (id: string) => names.get(id) ?? null);
  const match = vi.fn<DrugLookup["match"]>(async ([input]) => input === "타이레놀정"
    ? [{ input, status: "found", item_seq: null, candidate_items: [item] }]
    : [{ ...item, input, status: "found", matched_by: "product_name" }]);
  const info = vi.fn<DrugLookup["info"]>(async () => ({
    status: "ok", product: item, ingredients: [{ ko: "아세트아미노펜", ja: "アセトアミノフェン" }],
    source: { efficacy: ["공식 원문"], cautions: [] },
  }));
  const line = new RecordingLineGateway();
  const events: Event[] = [];
  const agent = new AnsimAgent({
    line, store: new MemoryAgentStore(), clock: () => "2026-11-28T00:00:00Z",
    readImage, clinics: async () => [clinic], drugs: { match, info }, clinicLookup, matching, report: (event) => events.push(event), ...photos,
  });
  const output = () => line.sent.map(({ message }) => message.type === "text" ? message.text : message.altText).join("\n");
  return { agent, readImage, match, info, output, line, events };
}

function textEvent(id: string, text: string): LineEvent {
  return { ...image(id), type: "message", message: { type: "text", id, text } };
}

function selectPhoto(agent: AnsimAgent, kind: "clinic" | "drug", id: string) {
  return agent.handleEvent(textEvent(id, menu[kind].text));
}

function bubbles(message: LineMessage) {
  if (message.type !== "flex") return [];
  return message.contents.type === "bubble" ? [message.contents] : message.contents.contents;
}

function candidateActions(message: LineMessage) {
  const postbacks = (node: FlexComponent): Extract<LineAction, { type: "postback" }>[] => {
    if (node.type === "box") return node.contents.flatMap(postbacks);
    return (node.type === "button" || node.type === "text") && node.action?.type === "postback" ? [node.action] : [];
  };
  return bubbles(message).flatMap(({ body }) => postbacks(body));
}

function chooseDrug(id: string, data: string, userId = "user"): LineEvent {
  return { ...image(id), source: { type: "user", userId }, type: "postback", postback: { data } };
}

it("runs the clinic demo for the permitted user without a real call or pilot event", async () => {
  const clinicCalls = { offer: vi.fn(), handle: vi.fn(), offerByName: vi.fn() };
  const onPilotEvent = vi.fn();
  const { agent, line, output } = setup(null, null, {
    flexCards: true, clinicDemoAllowed: (id) => id === "user", clinicCalls, onPilotEvent,
  });
  expect(JSON.stringify(agent.welcomeMessage())).not.toContain("병원 안내 데모");
  expect(JSON.stringify(agent.welcomeMessage(false, true))).toContain("병원 안내 데모");
  await agent.handleEvent(chooseDrug("demo-other", "ansim-clinic-demo:report", "other"));
  expect(line.sent).toHaveLength(0);

  await agent.handleEvent(textEvent("demo-start", "!클리닉데모"));
  for (const [index, expected] of ["interpret", "result", "contact", "report"].entries()) {
    const message = line.sent.at(-1)!.message;
    const actions = candidateActions(message);
    expect(actions).toHaveLength(1);
    expect(actions[0].data).toBe(`ansim-clinic-demo:${expected}`);
    const event = chooseDrug(`demo-step-${index}`, actions[0].data);
    await agent.handleEvent(event);
    await agent.handleEvent(event);
  }
  expect(line.sent).toHaveLength(5);
  expect(output()).toContain("DigiMan 의원");
  expect(output()).toContain("병원용 월간 리포트");
  expect(JSON.stringify(line.sent[2].message)).toContain("오후 3시부터 5시까지");
  expect(JSON.stringify(line.sent[4].message)).toContain("59만 원");
  expect(clinicCalls.offer).not.toHaveBeenCalled();
  expect(clinicCalls.handle).not.toHaveBeenCalled();
  expect(clinicCalls.offerByName).not.toHaveBeenCalled();
  expect(onPilotEvent).not.toHaveBeenCalled();
});

it("completes and cancels a booking from LINE cards, with a shop settlement example", async () => {
  const clinicCalls = { offer: vi.fn(), handle: vi.fn(), offerByName: vi.fn() };
  const onPilotEvent = vi.fn();
  const { agent, line } = setup(null, null, {
    flexCards: true, clinicCalls, onPilotEvent,
  });
  expect(JSON.stringify(agent.welcomeMessage())).toContain("뷰티 예약");
  expect(JSON.stringify(agent.welcomeMessage(true))).not.toContain("뷰티 예약");

  await agent.handleEvent(textEvent("beauty-start", "!퍼스널컬러데모"));
  const latest = () => line.sent.at(-1)!.message;
  const current = () => JSON.stringify(latest());
  const press = async (key: string) => {
    const action = candidateActions(latest()).find(({ data }) => data.endsWith(":" + key));
    expect(action).toBeDefined();
    await agent.handleEvent(chooseDrug("beauty-" + line.sent.length, action!.data));
    return action!.data;
  };

  expect(current()).toContain("DigiMan 컬러 스튜디오");
  expect(current()).toContain("드레이프룸 성수");
  await press("color-note");
  await press("makeup");
  await press("page");
  expect(current()).toContain("이전 주 보기");
  await press("page");
  expect(candidateActions(latest()).some(({ data }) => data.endsWith(":2026-11-30"))).toBe(false);
  await press("2026-12-01");
  expect(current()).not.toContain("16:00");
  const slotButtons = bubbles(latest())[0].body.contents.filter((node) => node.type === "button");
  expect(slotButtons[0]).toMatchObject({ style: "primary", color: cardColors.forest });
  await press("2");
  await press("2");
  expect(current()).toContain("컬러노트 명동");
  expect(current()).toContain("13:00");
  expect(current()).toContain("2명");
  expect(current()).toContain("340,000원");
  expect(current()).toContain("일본어 응대");
  expect(current()).toContain("무료 취소");

  const save = await press("book");
  expect(current()).toContain("데모 예약을 저장했어요");
  await press("visited");
  await press("settlement");
  expect(current()).toContain("숍 부담 예약 수수료");
  expect(current()).toContain("15% · 51,000ウォン · 51,000원");
  await press("booked");
  await press("cancel");
  await press("booked");
  expect(current()).toContain("데모 예약을 저장했어요");
  await press("cancel");
  await press("cancelled");
  expect(current()).toContain("데모 예약을 취소했어요");
  await agent.handleEvent(chooseDrug("beauty-stale-save", save));
  expect(current()).toContain("데모 예약을 취소했어요");
  expect(current()).toContain("현재 단계의 카드를 다시 보냈어요");
  expect(line.sent.every(({ message }) => !JSON.stringify(message).includes('"type":"uri"'))).toBe(true);
  expect(clinicCalls.offer).not.toHaveBeenCalled();
  expect(clinicCalls.handle).not.toHaveBeenCalled();
  expect(clinicCalls.offerByName).not.toHaveBeenCalled();
  expect(onPilotEvent).not.toHaveBeenCalled();
});

it("opens the rich-menu booking message and offers a shop and service in every category", async () => {
  const { agent, line } = setup(null, null, { flexCards: true });
  const latest = () => line.sent.at(-1)!.message;
  const press = async (key: string) => {
    const action = candidateActions(latest()).find(({ data }) => data.endsWith(":" + key));
    expect(action).toBeDefined();
    await agent.handleEvent(chooseDrug("beauty-category-" + line.sent.length, action!.data));
  };
  await agent.handleEvent(textEvent("booking-rich-menu", menu.booking.text));
  expect(JSON.stringify(latest())).toContain("뷰티 분야 선택");
  const examples = [
    ["color", "digiman", "퍼스널컬러 진단"],
    ["hair", "layer-room", "커트 + 드라이"],
    ["makeup", "mood-studio", "촬영 메이크업"],
    ["nails", "nail-note", "원컬러 젤네일"],
    ["eyes", "arch-lash", "속눈썹 펌"],
    ["skin", "dear-skin", "보습 페이셜 관리"],
  ];
  expect(candidateActions(latest()).map(({ data }) => data.split(":").at(-1))).toEqual(examples.map(([category]) => category));
  for (const [category, shop, service] of examples) {
    await press(category);
    expect(candidateActions(latest()).some(({ data }) => data.endsWith(":digiman"))).toBe(category === "color");
    await press(shop);
    expect(JSON.stringify(latest())).toContain(service);
    await press("shops");
    await press("categories");
  }
  await press("nails");
  await press("nail-note");
  await press("gelNails");
  await press("2026-12-01");
  await press("2");
  await press("2");
  expect(JSON.stringify(latest())).toContain("110,000원");
  await press("book");
  await agent.handleEvent(textEvent("booking-rich-menu-resume", menu.booking.text));
  expect(JSON.stringify(latest())).toContain("데모 예약을 저장했어요");
  await press("cancel");
  await press("cancelled");
  await agent.handleEvent(textEvent("booking-rich-menu-restart", menu.booking.text));
  expect(JSON.stringify(latest())).toContain("뷰티 분야 선택");
});

it("lets unrelated LINE users open their own beauty demo without the clinic tester permission", async () => {
  const { agent, line } = setup(null, null, { clinicDemoAllowed: () => false });
  const response = () => line.sent.at(-1)!.message;
  await agent.handleEvent(textEvent("beauty-first-open", "!퍼스널컬러데모"));
  const firstShop = candidateActions(response())[0];
  await agent.handleEvent(chooseDrug("beauty-first-shop", firstShop.data));
  expect(JSON.stringify(response())).toContain("메뉴 선택");

  const guest = { type: "user" as const, userId: "other" };
  await agent.handleEvent({ ...textEvent("beauty-second-open", "!カラー診断デモ"), source: guest });
  expect(JSON.stringify(response())).toContain("숍 선택");
  const secondShop = candidateActions(response())[0];
  expect(secondShop.data).not.toBe(firstShop.data);
  await agent.handleEvent(chooseDrug("beauty-wrong-session", firstShop.data, guest.userId));
  expect(JSON.stringify(response())).toContain("숍 선택");
  await agent.handleEvent(chooseDrug("beauty-second-shop", secondShop.data, guest.userId));
  expect(JSON.stringify(response())).toContain("메뉴 선택");
  const replies = line.sent.length;
  await agent.handleEvent({ ...textEvent("beauty-guest-clinic", "!클리닉데모"), source: guest });
  expect(line.sent).toHaveLength(replies);
});

it("resumes a beauty demo across workers and opens a new session after expiry", async () => {
  const state = new MemoryUserStateStore();
  let now = "2026-11-28T00:00:00Z";
  const options = { state, clock: () => now };
  const first = setup(null, null, options);
  await first.agent.handleEvent(chooseDrug("older-card", "ansim-beauty-demo:slots"));
  const shop = candidateActions(first.line.sent[0].message)[0];
  const second = setup(null, null, options);
  await second.agent.handleEvent(chooseDrug("beauty-store", shop.data));
  expect(second.output()).toContain("메뉴 선택");
  await first.agent.handleEvent(textEvent("beauty-resume", "!カラー診断デモ"));
  const message = first.line.sent.at(-1)!.message;
  expect(JSON.stringify(message)).toContain("메뉴 선택");
  now = "2026-11-29T00:00:01Z";
  await second.agent.handleEvent(chooseDrug("beauty-expired", candidateActions(message)[0].data));
  expect(JSON.stringify(second.line.sent.at(-1)!.message)).toContain("뷰티 분야 선택");
});

describe("clinic pilot", () => {
  const clinic = {
    slug: "demo-clinic",
    name: { ja: "デモ医院", ko: "데모 의원" },
    hours: { ja: "平日10時から18時までです。", ko: "평일 오전 10시부터 오후 6시까지예요." },
    arrival: { ja: "受付で予約時の名前をお伝えください。", ko: "접수처에서 예약 이름을 말씀해 주세요." },
    interpreting: {
      date: "2026-11-28",
      answer: { ja: "日本語通訳を利用できます。", ko: "일본어 통역을 이용할 수 있어요." },
    },
    contactUrl: "https://example.com/contact",
  };
  it("opens a clinic from the LINE link, replies in both languages, and counts each accepted event once", async () => {
    const onPilotEvent = vi.fn();
    const { agent, line } = setup(null, null, {
      clinicPilots: async () => parseClinicPilots([clinic]), flexCards: true, onPilotEvent,
    });
    await agent.handleEvent(textEvent("pilot-start", "!来院案内 demo-clinic"));
    const actions = candidateActions(line.sent[0].message);
    expect(actions.map(({ data }) => data)).toContain("ansim-pilot:demo-clinic:interpreting");

    const interpreting = chooseDrug("pilot-interpreting", "ansim-pilot:demo-clinic:interpreting");
    await agent.handleEvent(interpreting);
    await agent.handleEvent(interpreting);
    expect(JSON.stringify(line.sent[1].message)).toContain("日本語通訳を利用できます");
    expect(JSON.stringify(line.sent[1].message)).toContain("일본어 통역을 이용할 수 있어요");
    expect(onPilotEvent.mock.calls.map(([event]) => event)).toEqual([
      { slug: "demo-clinic", topic: "start", result: "shown" },
      { slug: "demo-clinic", topic: "interpreting", result: "shown" },
    ]);
  });

  it("does not present stale interpreting hours as current and offers the approved contact", async () => {
    const onPilotEvent = vi.fn();
    const { agent, line } = setup(null, null, {
      clinicPilots: async () => parseClinicPilots([{ ...clinic, interpreting: { ...clinic.interpreting, date: "2026-11-27" } }]),
      onPilotEvent,
    });
    await agent.handleEvent(chooseDrug("pilot-stale", "ansim-pilot:demo-clinic:interpreting"));
    expect(line.sent[0].message).toMatchObject({
      type: "text", text: expect.stringContaining("오늘 통역 시간을 아직 확인하지 못했어요"),
    });
    await agent.handleEvent(chooseDrug("pilot-staff", "ansim-pilot:demo-clinic:staff"));
    expect(line.sent[1].message.quickReply?.items[0].action).toMatchObject({ type: "uri", uri: "https://example.com/contact" });
    expect(onPilotEvent.mock.calls.map(([event]) => event.result)).toEqual(["unconfirmed", "staff_requested"]);
  });

  it("rejects duplicate clinic slugs and non-HTTPS contact links", () => {
    expect(() => parseClinicPilots([clinic, clinic])).toThrow(/unique/);
    expect(() => parseClinicPilots([{ ...clinic, contactUrl: "http://example.com" }])).toThrow(/HTTPS/);
  });
});

describe("쿠리토모 LINE flow", () => {
  it("links the verified drug title to its LIFF detail while preserving the MFDS source", async () => {
    const liffId = drugDetailLiffId("https://liff.line.me/1234567890-fixture");
    const { agent, line } = setup(null, null, { flexCards: true, drugDetailLiffId: liffId });
    await agent.handleEvent(textEvent("liff-medication", "!약 타이레놀정500mg"));
    const card = bubbles(line.sent[0].message)[0];
    expect(card.header?.contents[1]).toMatchObject({
      text: item.name,
      action: { type: "uri", uri: `https://liff.line.me/1234567890-fixture?item=${item.item_seq}` },
    });
    expect(card.body.contents).toMatchObject([
      { type: "text", text: expect.stringContaining("약사님의 설명을 따라주세요") },
      { action: { type: "uri", uri: expect.stringContaining(`itemSeq=${item.item_seq}`) } },
    ]);
    expect(JSON.stringify(card)).not.toContain("공식 원문");
  });

  it("rejects non-LIFF URLs and LIFF URLs with extra path or query information", () => {
    for (const url of [
      undefined, "http://liff.line.me/12345-id", "https://liff.line.me.example.test/12345-id",
      "https://user@liff.line.me/12345-id", "https://liff.line.me/12345-id/path", "https://liff.line.me/12345-id?extra=1",
    ]) expect(drugDetailLiffId(url)).toBeNull();
  });

  it("shows a short bilingual official purpose above ingredients after opening a recognized drug", async () => {
    const { agent, line, info } = setup(null, null, {
      flexCards: true, loadImage: async () => Buffer.from("photo"),
      drugPhoto: async () => [{ name: "타이레놀정500mg", exactProduct: item }],
    });
    const purpose = { ja: "対象年齢の条件付きで使われます。", ko: "대상 연령 조건에서 사용합니다." };
    const productInfo = {
      status: "ok" as const, product: item, ingredients: [],
      efficacy: ["1. 主な効能・効果", purpose.ja], cautions: [{ title: "注意", items: ["注意の例"] }],
      source: { efficacy: ["1. 주효능·효과", purpose.ko], cautions: [{ title: "주의", items: ["주의 예시"] }] },
    };
    info.mockResolvedValue(productInfo);
    await selectPhoto(agent, "drug", "purpose-mode");
    await agent.handleEvent(image("purpose-photo"));
    expect(JSON.stringify(line.sent.at(-1)!.message)).not.toContain(purpose.ja);
    const [open] = candidateActions(line.sent.at(-1)!.message);
    await agent.handleEvent(chooseDrug("open-purpose", open.data));
    const detail = JSON.stringify(line.sent.at(-1)!.message);
    expect(detail).toMatch(/어떤 약인가요\?.*対象年齢の条件付きで使われます。.*대상 연령 조건에서 사용합니다\..*성분.*주의 예시/u);
    expect(detail.split(purpose.ja)).toHaveLength(2);
    expect(detail).toContain(`itemSeq=${item.item_seq}`);
    expect(formatDrugInfo({ ...productInfo, efficacy: null }).purpose).toBeNull();
    expect(formatDrugInfo({ ...productInfo, efficacy: ["使われます。".repeat(40), purpose.ja],
      source: { ...productInfo.source, efficacy: ["사용합니다.".repeat(40), purpose.ko] },
    }).purpose).toBeNull();
  });

  it("shows both photo modes on the bilingual welcome card", () => {
    const { agent } = setup(null, null, {
      flexCards: true, clinicPhoto: async () => ({ candidates: [], confirmed: null }), drugPhoto: async () => [],
    });
    expect(JSON.stringify(agent.welcomeMessage())).toMatch(/쿠리토모라고 해요.*ansim:photo:clinic.*ansim:photo:drug/u);
  });

  it("offers the native camera and the photo picker in both photo modes", async () => {
    const { agent, line } = setup(null, null, { flexCards: true });
    for (const mode of ["clinic", "drug"] as const) {
      await selectPhoto(agent, mode, `mode-${mode}`);
      expect(line.sent.at(-1)?.message.quickReply?.items.map(({ action }) => action.type))
        .toEqual(["camera", "cameraRoll"]);
    }
  });

  it("lets the owner choose an official candidate or retake without reselecting the drug mode", async () => {
    const alternative = { name: "타이레놀정650밀리그램", item_seq: "202100001" };
    const scan = vi.fn<NonNullable<DrugLookup["photo"]>>()
      .mockResolvedValueOnce([{ name: "타이레놀", candidates: [item.name, alternative.name], products: [item, alternative] }])
      .mockResolvedValueOnce([{ name: "타이레놀정500mg", exactProduct: item }]);
    const { agent, info, line } = setup(null, null, {
      flexCards: true, loadImage: async () => Buffer.from("image"), drugPhoto: scan,
    });
    await agent.handleEvent(textEvent("choose-mode", "薬の箱の写真を確認 · 약 포장 사진 확인"));
    await agent.handleEvent(image("partial-name"));
    const summary = line.sent.at(-1)!.message;
    expect(JSON.stringify(summary)).toContain('"text":"・타이레놀"');
    const [review] = candidateActions(summary);
    await agent.handleEvent(chooseDrug("review", review.data));
    const card = line.sent.at(-1)!.message;
    expect(JSON.stringify(card)).toContain("이름 일부만 읽음");
    expect(JSON.stringify(card)).not.toContain("/searchDrug");
    const [first, second] = candidateActions(card);
    expect([first.label, second.label]).toEqual(["타이레놀정500밀리그람", alternative.name]);
    expect(info).not.toHaveBeenCalled();
    await agent.handleEvent(chooseDrug("other-user", first.data, "other-user"));
    expect(info).not.toHaveBeenCalled();

    await agent.handleEvent(chooseDrug("choose-first", first.data));
    expect(info).toHaveBeenCalledWith(item.item_seq);
    expect(JSON.stringify(line.sent.at(-1)?.message)).toContain(`itemSeq=${item.item_seq}`);
    await agent.handleEvent(chooseDrug("stale-offer", second.data));
    expect(info).toHaveBeenCalledTimes(1);
    await agent.handleEvent(image("retake-exact"));
    expect(scan).toHaveBeenCalledTimes(2);
    expect(info).toHaveBeenCalledTimes(2);
    const [official] = candidateActions(line.sent.at(-1)!.message);
    await agent.handleEvent(chooseDrug("open-retaken-official", official.data));
    expect(JSON.stringify(line.sent.at(-1)?.message)).toContain(`itemSeq=${item.item_seq}`);
  });

  it("offers clinic address confirmation before the official Flex card", async () => {
    const remoteClinic = { ...clinic, name: "별도예시의원", aliases: [] };
    const clinicLookup = vi.fn(async () => ({ candidates: [remoteClinic], confirmed: remoteClinic }));
    const { agent, line } = setup(null, clinicLookup, {
      flexCards: true, loadImage: async () => Buffer.from("image"), clinicPhoto: clinicLookup,
    });
    await agent.handleEvent(textEvent("clinic-mode", "クリニック広告の写真を確認 · 클리닉 광고 사진 확인"));
    await agent.handleEvent(image("clinic-photo"));
    const candidate = line.sent.at(-1)?.message;
    expect(candidate).toMatchObject({ type: "flex", altText: expect.stringContaining("이 주소인가요?") });
    const action = candidate?.type === "flex" && candidate.contents.type === "bubble"
      ? candidate.contents.body?.contents.find((component) => component.type === "button")?.action : null;
    expect(action).toMatchObject({ type: "message", text: `!클리닉 ${remoteClinic.name} ${remoteClinic.address}` });
    expect(clinicLookup).toHaveBeenCalledTimes(1);
    if (action && action.type === "message") await agent.handleEvent(textEvent("address-confirmed", action.text));
    expect(clinicLookup).toHaveBeenCalledTimes(2);
    expect(line.sent.at(-2)?.message).toMatchObject({ type: "flex", altText: expect.stringContaining("클리닉 정보 확인 결과") });
  });

  it("opens only the explicitly selected clinic branch through the Kurinikku candidate API", async () => {
    const north = { id: "NORTH123", name: "가상클리닉", address: "서울 마포구 가상로 13", ref_date: "2026-11-01" };
    const south = { id: "SOUTH123", name: "가상클리닉", address: "서울 강남구 가상로 23", ref_date: "2026-11-02" };
    const reading = { clinic_name: "ガサン医院", region_hint: "ソウル" };
    const fetcher = vi.fn()
      .mockResolvedValueOnce(Response.json({ status: "candidates", reading, candidates: [
        { id: north.id, label: "가상클리닉・마포", address: north.address },
        { id: south.id, label: "가상클리닉・강남", address: south.address },
      ] }))
      .mockResolvedValueOnce(Response.json({ status: "confirmed", clinic: north }))
      .mockResolvedValueOnce(Response.json({ status: "confirmed", clinic: { ...south, address: north.address } }))
      .mockResolvedValueOnce(Response.json({ status: "confirmed", clinic: south }));
    vi.stubGlobal("fetch", fetcher);
    const offer = vi.fn(async () => undefined);
    const { agent, line } = setup(null, null, {
      loadImage: async () => Buffer.from("89504e470d0a1a0a", "hex"), flexCards: true,
      clinicPhoto: kurinikkuPhotoLookup("http://127.0.0.1:8000", "fixture"),
      clinicSelect: kurinikkuSelect("http://127.0.0.1:8000", "fixture"),
      clinicCalls: { offer, handle: vi.fn() },
    });
    await selectPhoto(agent, "clinic", "branch-mode");
    await agent.handleEvent(image("multi-branch"));
    const offered = line.sent.at(-1)!.message;
    expect(JSON.stringify(offered)).toContain(north.address);
    expect(JSON.stringify(offered)).toContain(south.address);
    expect(JSON.stringify(offered)).not.toContain("ykiho=");
    const pick = candidateActions(offered).find(({ label }) => label.includes("2번 지점 선택"))!;
    const select = (id: string, userId = "user") => agent.handleEvent({
      ...image(id), source: { type: "user", userId }, type: "postback", postback: { data: pick.data },
    });
    await select("foreign-branch", "another-user");
    expect(fetcher).toHaveBeenCalledTimes(1);
    await select("wrong-branch-id");
    expect(JSON.stringify(line.sent.at(-1)!.message)).not.toContain("ykiho=");
    await select("wrong-branch-address");
    expect(JSON.stringify(line.sent.at(-1)!.message)).not.toContain("ykiho=");
    expect(offer).not.toHaveBeenCalled();
    await select("right-branch");
    const confirmed = JSON.stringify(line.sent.at(-2)!.message);
    expect(confirmed).toContain(south.address);
    expect(confirmed).toContain(`ykiho=${south.id}`);
    expect(confirmed).not.toContain(`ykiho=${north.id}`);
    expect(offer).toHaveBeenCalledExactlyOnceWith("user", expect.objectContaining({ address: south.address }));
    expect(fetcher).toHaveBeenLastCalledWith(new URL("http://127.0.0.1:8000/v1/clinic/select"), expect.objectContaining({
      body: JSON.stringify({ candidate_id: south.id, reading }),
      headers: { "content-type": "application/json", authorization: "Bearer fixture" },
    }));
    await select("used-branch");
    expect(fetcher).toHaveBeenCalledTimes(4);
  });

  it("keeps the clinic mode on retake and invalidates branch buttons from the previous photo", async () => {
    const alternate = { ...clinic, address: "서울 예시로 14", opening: { ...clinic.opening, url: "https://www.hira.or.kr/?branch=14" } };
    const read = vi.fn().mockResolvedValueOnce({ candidates: [clinic, alternate], confirmed: null })
      .mockResolvedValueOnce({ candidates: [alternate], confirmed: alternate });
    const { agent, line, readImage } = setup(null, null, {
      clinicPhoto: read, loadImage: async () => Buffer.from("image"), flexCards: true,
    });
    await selectPhoto(agent, "clinic", "retake-mode");
    await agent.handleEvent(image("cropped-address"));
    const [pick, , retake] = candidateActions(line.sent.at(-1)!.message);
    await agent.handleEvent({ ...image("retake-action"), type: "postback", postback: { data: retake.data } });
    expect(line.sent.at(-1)!.message.quickReply).toMatchObject({ items: [{ action: { type: "camera" } }] });
    expect(JSON.stringify(line.sent.at(-1)!.message)).toContain("병원 이름과 주소가 보이는");
    await agent.handleEvent(image("address-in-frame"));
    expect(read).toHaveBeenCalledTimes(2);
    expect(readImage).not.toHaveBeenCalled();
    expect(JSON.stringify(line.sent.at(-1)!.message)).toContain(alternate.address);
    await agent.handleEvent({ ...image("old-branch"), type: "postback", postback: { data: pick.data } });
    expect(line.sent.at(-1)!.message).toMatchObject({ type: "text", text: expect.stringContaining("선택 시간이 지났어요") });
  });

  it("lists all unverified products in one card with retake actions", async () => {
    const { agent, line, match, info } = setup(null, null, {
      flexCards: true, loadImage: async () => Buffer.from("image"),
      drugPhoto: async () => [
        { name: "타이레놀정500mg" }, { name: "가스모틴정5mg" },
        { name: "테스트약소", candidates: ["테스트약소아용시럽", "테스트약소프트캡슐"] },
      ],
    });
    await agent.handleEvent(textEvent("drug-mode", "薬の箱の写真を確認 · 약 포장 사진 확인"));
    const before = line.sent.length;
    await agent.handleEvent(image("drug-photo"));
    const reply = line.sent.slice(before).map(({ message }) => message);
    expect(reply).toHaveLength(1);
    expect(reply[0]).toMatchObject({ type: "flex", contents: { type: "bubble" } });
    const card = JSON.stringify(reply[0]);
    expect(card).toMatch(/"text":"・타이레놀정".*"text":"・가스모틴정".*"text":"・테스트약소"/u);
    expect(card).not.toMatch(/테스트약소아용시럽|테스트약소프트캡슐|500mg|5mg/u);
    expect(card).not.toContain("/searchDrug");
    const actions = reply.flatMap(candidateActions);
    expect(actions).toHaveLength(3);
    expect(actions.every(({ data }) => data.endsWith(":retake"))).toBe(true);
    expect(match).not.toHaveBeenCalled();
    expect(info).not.toHaveBeenCalled();
  });

  it("resolves a batch by product and keeps other rows available when one is retaken or selected", async () => {
    const labelA = { name: "가상나정5밀리그램", item_seq: "100000001" };
    const labelB = { name: "가상나정10밀리그램", item_seq: "100000002" };
    const labelC = { name: "가상다정3밀리그램", item_seq: "100000003" };
    const other = [labelA, labelB];
    const scan = vi.fn<NonNullable<DrugLookup["photo"]>>()
      .mockResolvedValueOnce([
        { name: "타이레놀정500mg", exactProduct: item },
        { name: "타이레놀정 500밀리그램", exactProduct: item },
        { name: "가상나정", candidates: other.map((product) => product.name), products: other },
        { name: "가상다정" },
      ])
      .mockResolvedValueOnce([{ name: "가상나정10mg", exactProduct: labelB }])
      .mockResolvedValueOnce([{ name: "가상다정3mg", exactProduct: labelC }]);
    const { agent, info, line, readImage } = setup(null, null, {
      flexCards: true, loadImage: async () => Buffer.from("photo"), drugPhoto: scan,
    });
    info.mockImplementation(async (code) => ({
      status: "ok", product: [item, labelA, labelB, labelC].find(({ item_seq }) => code === item_seq)!,
      ingredients: [],
    }));
    await selectPhoto(agent, "drug", "batch-mode");
    await agent.handleEvent(image("batch"));
    const batch = line.sent.slice(1).map(({ message }) => message);
    expect(batch).toHaveLength(1);
    expect(info.mock.calls).toEqual([[item.item_seq]]);
    expect(JSON.stringify(batch[0])).toContain("타이레놀정500밀리그람");
    expect(JSON.stringify(batch[0])).not.toContain("nedrug.mfds.go.kr");
    const [officialA, reviewB, retakeC] = candidateActions(batch[0]);
    await agent.handleEvent(chooseDrug("review-b", reviewB.data));
    const pickB = candidateActions(line.sent.at(-1)!.message).find(({ label }) => label === labelB.name)!;

    await agent.handleEvent(chooseDrug("retake-other-user", retakeC.data, "another-user"));
    expect(readImage).not.toHaveBeenCalled();
    await agent.handleEvent(chooseDrug("retake-c", retakeC.data));
    expect(JSON.stringify(line.sent.at(-1)?.message)).toContain(labelC.name.replace("3밀리그램", ""));
    await agent.handleEvent(image("wrong-retake"));
    expect(line.sent.at(-1)?.message).toMatchObject({ type: "text", text: expect.stringContaining("그 약 상자만") });
    expect(info.mock.calls).toEqual([[item.item_seq]]);
    await agent.handleEvent(image("right-retake"));
    const [officialC] = candidateActions(line.sent.at(-1)!.message);
    await agent.handleEvent(chooseDrug("open-c-after-retake", officialC.data));
    expect(JSON.stringify(line.sent.at(-1)?.message)).toContain(`itemSeq=${labelC.item_seq}`);
    await agent.handleEvent(chooseDrug("pick-b-after-retake", pickB.data));
    expect(JSON.stringify(line.sent.at(-1)?.message)).toContain(`itemSeq=${labelB.item_seq}`);
    await agent.handleEvent(chooseDrug("open-a-after-retake", officialA.data));
    expect(JSON.stringify(line.sent.at(-1)?.message)).toContain(`itemSeq=${item.item_seq}`);
    expect(info.mock.calls).toEqual([[item.item_seq], [labelC.item_seq], [labelC.item_seq], [labelB.item_seq], [item.item_seq]]);
    expect(readImage).not.toHaveBeenCalled();
  });

  it("fits ten recognized products in one LINE bubble", async () => {
    const { agent, line } = setup(null, null, {
      flexCards: true, loadImage: async () => Buffer.from("image"),
      drugPhoto: async () => Array.from({ length: 11 }, (_, index) => ({ name: `테스트약품${index}정` })),
    });
    await selectPhoto(agent, "drug", "large-batch-mode");
    await agent.handleEvent(image("large-batch"));
    const reply = line.sent.slice(1).map(({ message }) => message);
    expect(reply).toHaveLength(1);
    expect(reply[0]).toMatchObject({ type: "flex", contents: { type: "bubble" } });
    expect(reply.flatMap(candidateActions)).toHaveLength(10);
    expect(Buffer.byteLength(JSON.stringify(bubbles(reply[0])[0]))).toBeLessThan(30_000);
  });

  it("keeps separately read strengths attached to the correct Kusuri photo product", async () => {
    const small = { name: "가상약정5밀리그램", item_seq: "100000001" };
    const large = { name: "가상약정10밀리그램", item_seq: "100000002" };
    const found = (input: string, product: typeof small) => ({
      input, status: "found", matched_by: "product_name", ...product,
    });
    const products = [small, large];
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      status: "ok", read: [{ name: "가상약정", strength: "5mg" }, { name: "가상약정", strength: "10mg" }],
      drugs: [found("가상약정 5mg", small), found("가상약정 10mg", large)],
    })));
    const { agent, info, line } = setup(null, null, {
      flexCards: true, loadImage: async () => Buffer.from("photo"), drugPhoto: kusuriLookup("http://127.0.0.1:8100")?.photo,
    });
    info.mockImplementation(async (code) => ({
      status: "ok", product: products.find(({ item_seq }) => item_seq === code)!, ingredients: [],
    }));
    await selectPhoto(agent, "drug", "split-strength-mode");
    await agent.handleEvent(image("split-strength"));
    expect(info.mock.calls).toEqual([[small.item_seq], [large.item_seq]]);
    const summary = line.sent.at(-1)!.message;
    expect(JSON.stringify(summary)).toMatch(/가상약정5밀리그램.*가상약정10밀리그램/u);
    const [openSmall, openLarge] = candidateActions(summary);
    await agent.handleEvent(chooseDrug("open-small", openSmall.data));
    expect(JSON.stringify(line.sent.at(-1)?.message)).toContain(`itemSeq=${small.item_seq}`);
    await agent.handleEvent(chooseDrug("open-large", openLarge.data));
    expect(JSON.stringify(line.sent.at(-1)?.message)).toContain(`itemSeq=${large.item_seq}`);
  });

  it("sends only the selected photo type to a team reader and keeps clinic results provisional", async () => {
    const bytes = Buffer.from("image");
    const clinicPhoto = vi.fn(async () => ({ candidates: [clinic], confirmed: clinic }));
    const drugPhoto = vi.fn(async () => []);
    const { agent, readImage, output } = setup(null, null, { loadImage: async () => bytes, clinicPhoto, drugPhoto });
    await agent.handleEvent(textEvent("clinic-choice", "クリニック広告の写真を確認 · 클리닉 광고 사진 확인"));
    await agent.handleEvent(image("first-photo"));
    expect(clinicPhoto).toHaveBeenCalledExactlyOnceWith(bytes);
    expect(drugPhoto).not.toHaveBeenCalled();
    expect(readImage).not.toHaveBeenCalled();
    expect(output()).toContain("지점을 확인하지 못했어요");
    expect(output()).not.toContain("심평원 자료에서 확인");
    await agent.handleEvent(image("unclear"));
    expect(readImage).not.toHaveBeenCalled();
    expect(output()).toContain("어떤 사진인가요?");
    expect(clinicPhoto).toHaveBeenCalledTimes(1);
  });

  it("shows names without strength and falls back to local OCR with the same photo bytes", async () => {
    const bytes = Buffer.from("image");
    const drugPhoto = vi.fn<NonNullable<DrugLookup["photo"]>>()
      .mockResolvedValueOnce(["타이레놀정", "타이레놀정500밀리그람", "시험시럽100mg/5mL", "비타민B12"].map((name) => ({ name })))
      .mockRejectedValueOnce(new Error("Reader offline"));
    const { agent, readImage, match, info, output } = setup(null, null, { loadImage: async () => bytes, drugPhoto });
    const choose = (id: string) => textEvent(id, "薬の箱の写真を確認 · 약 포장 사진 확인");
    await agent.handleEvent(choose("drug-choice"));
    await agent.handleEvent(image("drug-photo"));
    expect(output()).toContain("사진에서 읽은 약 이름");
    expect(output().match(/・타이레놀정/g)).toHaveLength(1);
    expect(output()).toContain("시험시럽");
    expect(output()).toContain("비타민B12");
    expect(output()).not.toMatch(/500밀리그람|100mg|5mL|의약품 공식 정보/);
    expect(readImage).not.toHaveBeenCalled();
    await agent.handleEvent(choose("drug-retry"));
    await agent.handleEvent(image("medicine"));
    expect(readImage).toHaveBeenCalledWith("medicine", expect.anything(), bytes);
    expect(output()).toContain("・타이레놀 정");
    expect(output()).not.toContain("홍길동");
    expect(match).not.toHaveBeenCalled();
    expect(info).not.toHaveBeenCalled();
  });

  it("routes retakes to Kusuri until it reads a drug name, then clears the selection", async () => {
    const initial = Buffer.from("first photo");
    const retry = Buffer.from("retaken photo");
    const drugPhoto = vi.fn<NonNullable<DrugLookup["photo"]>>()
      .mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce([{ name: "테스트약정" }]);
    const { agent, line, readImage, info } = setup(null, null, {
      loadImage: async (id) => id === "first" ? initial : retry, drugPhoto,
    });
    await agent.handleEvent(textEvent("drug-mode", "薬の箱の写真を確認 · 약 포장 사진 확인"));
    for (const id of ["first", "first-retake"]) {
      await agent.handleEvent(image(id));
      expect(line.sent.at(-1)?.message).toMatchObject({
        type: "text", text: expect.stringContaining("글자가 선명하게 보이도록"),
        quickReply: { items: [{ type: "action", action: { type: "cameraRoll", label: "写真を送る · 사진 보내기" } }] },
      });
    }
    await agent.handleEvent(image("second-retake"));
    expect(line.sent.at(-1)?.message).toMatchObject({ type: "text", text: expect.stringContaining("테스트약정") });
    expect(drugPhoto.mock.calls).toEqual([[initial], [retry], [retry]]);
    expect(readImage).toHaveBeenCalledTimes(2);
    await agent.handleEvent(image("after-success"));
    expect(drugPhoto).toHaveBeenCalledTimes(3);
    expect(info).not.toHaveBeenCalled();
  });

  it("does not restore the drug route if the user switches to clinic while OCR is running", async () => {
    const reading = Promise.withResolvers<Awaited<ReturnType<NonNullable<DrugLookup["photo"]>>>>();
    const started = Promise.withResolvers<void>();
    const drugPhoto = vi.fn(() => {
      started.resolve();
      return reading.promise;
    });
    const clinicPhoto = vi.fn(async () => ({ candidates: [clinic], confirmed: clinic }));
    const { agent } = setup(null, null, { loadImage: async () => Buffer.from("image"), drugPhoto, clinicPhoto });
    await agent.handleEvent(textEvent("drug-mode", "薬の箱の写真を確認 · 약 포장 사진 확인"));
    const pending = agent.handleEvent(image("drug-photo"));
    await started.promise;
    await agent.handleEvent(textEvent("clinic-mode", "クリニック広告の写真を確認 · 클리닉 광고 사진 확인"));
    reading.resolve([]);
    await pending;
    await agent.handleEvent(image("clinic-photo"));
    expect(drugPhoto).toHaveBeenCalledTimes(1);
    expect(clinicPhoto).toHaveBeenCalledTimes(1);
  });

  it.each([[4, false], [10, true]])("shows all %i readable drug names with manual lookup instructions", async (count, hasReadings) => {
    const readings = Array.from({ length: count }, (_, index) => ({
      name: `테스트약${index}정`, strength: null,
    }));
    const response = hasReadings
      ? { status: "ok", read: readings, drugs: [] }
      : { status: "ok", drugs: readings.map(({ name }) => ({ input: name, status: "ambiguous" })) };
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(response)));
    const { agent, info, line, readImage } = setup(null, null, {
      loadImage: async () => Buffer.from("image"),
      drugPhoto: kusuriLookup("http://127.0.0.1:8100")?.photo,
    });
    await agent.handleEvent(textEvent("photo-mode", "薬の箱の写真を確認 · 약 포장 사진 확인"));
    const before = line.sent.length;
    await agent.handleEvent(image("many-products"));
    const reply = line.sent.slice(before).map(({ message }) => message);
    expect(reply).toHaveLength(1);
    expect(reply[0].type).toBe("text");
    if (reply[0].type === "text") {
      for (const { name } of readings) expect(reply[0].text).toContain(name);
      expect(reply[0].text.length).toBeLessThanOrEqual(5000);
      expect(reply[0].text).toContain("!薬 名前 規格");
      expect(reply[0].text).toContain("!약 이름 함량");
      expect(reply[0].text).not.toContain("/searchDrug");
    }
    expect(info).not.toHaveBeenCalled();
    expect(readImage).not.toHaveBeenCalled();
  });

  it("cleans clipped labels and distinguishes unique continuations from partial names", async () => {
    const names = [
      "삼아탄툼액(벤지다", "세플러캡슐(세파클", "맥스펜정(덱시부프", "코푸정_(1정)", "스트렌정(애엽",
      "아스케어정10밀리", "일동아목시실린수화", "테스트약소", "다른약이름",
    ];
    const read = names.map((name) => ({ name }));
    const drugs = names.map((input) => ({ input, status: "not_found" }));
    const ambiguous = (input: string, candidates: string[]) => ({
      input, status: "ambiguous", candidate_items: candidates.map((name, i) => ({ name, item_seq: String(100000000 + i) })),
    });
    const response = {
      status: "ok", read, drugs: [
        ...drugs.slice(0, 6),
        ambiguous(names[6], ["일동아목시실린수화물캡슐250밀리그램"]),
        ambiguous(names[7], ["테스트약소아용시럽", "테스트약소프트캡슐"]),
        ambiguous("다른 사진의 제품", ["다른약이름캡슐"]),
      ],
    };
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(response)));
    const { agent, info, output } = setup(null, null, {
      loadImage: async () => Buffer.from("image"),
      drugPhoto: kusuriLookup("http://127.0.0.1:8100")?.photo,
    });
    await agent.handleEvent(textEvent("clipped-label-mode", "薬の箱の写真を確認 · 약 포장 사진 확인"));
    await agent.handleEvent(image("clipped-label"));
    for (const name of ["삼아탄툼액", "세플러캡슐", "맥스펜정", "코푸정", "스트렌정", "아스케어정"]) {
      expect(output()).toContain(`・${name}\n`);
    }
    expect(output()).toContain("・일동아목시실린수화물캡슐（候補 · 이름 후보）");
    expect(output()).toContain("・테스트약소（名前の一部のみ読み取り · 이름 일부만 읽음）\n");
    expect(output()).toContain("・다른약이름\n");
    expect(output()).not.toMatch(/벤지다|\(1정\)|10밀리|250밀리그램|테스트약소아용시럽|다른약이름캡슐/);
    expect(info).not.toHaveBeenCalled();
  });

  it("reads medicine names after a clinic photo and reserves the official card for a text lookup", async () => {
    const { agent, match, info, output } = setup();
    await selectPhoto(agent, "clinic", "clinic-mode");
    await agent.handleEvent(image("clinic"));
    await selectPhoto(agent, "drug", "drug-mode");
    await agent.handleEvent(image("medicine"));
    expect(output()).toContain("접수처에 보여줄 질문");
    expect(output()).toContain("사진에서 읽은 약 이름");
    expect(info).not.toHaveBeenCalled();
    await agent.handleEvent(textEvent("medicine-info", "!약 타이레놀 정 500밀리그램"));
    expect(match).toHaveBeenCalledWith(["타이레놀 정 500밀리그램"]);
    expect(info).toHaveBeenCalledWith(item.item_seq);
    expect(output()).toContain("공식 원문");
    expect(output()).toContain("약사에게 보여줄 질문");
    expect(output()).toContain("확인해 주실 수 있나요?\n제가 이미 복용 중인 약과 함께 사용해도 되는지도 확인 부탁드립니다.");
  });

  it("shows names without a strength and ignores group photos and duplicate webhook events", async () => {
    const { agent, readImage, info, output } = setup();
    await agent.handleEvent(image("clinic", true));
    await selectPhoto(agent, "clinic", "clinic-mode");
    await agent.handleEvent(image("unclear"));
    await agent.handleEvent(image("unclear"));
    await selectPhoto(agent, "drug", "drug-mode");
    await agent.handleEvent(image("ambiguous"));
    expect(readImage.mock.calls.map(([id]) => id)).toEqual(["unclear", "ambiguous"]);
    expect(output()).not.toContain("심평원 자료에서 확인");
    expect(output()).toContain("지점을 확인하지 못했어요");
    expect(output()).toContain("・타이레놀정");
    expect(output()).not.toContain("제품을 특정하지 못했어요");
    expect(info).not.toHaveBeenCalled();
  });

  it("asks for the type without fetching the attachment or starting a reader", async () => {
    const loadImage = vi.fn(async () => Buffer.from("image"));
    const drugPhoto = vi.fn(async () => [{ name: "타이레놀정" }]);
    const clinicPhoto = vi.fn(async () => ({ candidates: [clinic], confirmed: clinic }));
    const { agent, line, readImage, events } = setup(null, null, { loadImage, clinicPhoto, drugPhoto, flexCards: true });
    await agent.handleEvent(image("direct-photo"));
    expect(loadImage).not.toHaveBeenCalled();
    expect(clinicPhoto).not.toHaveBeenCalled();
    expect(drugPhoto).not.toHaveBeenCalled();
    expect(readImage).not.toHaveBeenCalled();
    expect(line.sent).toHaveLength(1);
    const prompt = line.sent[0].message;
    expect(prompt).toMatchObject({ type: "flex", altText: expect.stringContaining("어떤 사진인가요") });
    expect(JSON.stringify(prompt)).toContain("사진을 다시 보내 주세요");
    const actions = prompt.type === "flex" && prompt.contents.type === "bubble"
      ? prompt.contents.body.contents.filter((component) => component.type === "button").map(({ action }) => action)
      : [];
    expect(actions).toEqual([
      expect.objectContaining({ type: "postback", data: "ansim:photo:clinic" }),
      expect.objectContaining({ type: "postback", data: "ansim:photo:drug" }),
    ]);
    expect(events.map(({ stage }) => stage)).toEqual(["received", "deduplication", "reply", "total"]);
    await agent.handleEvent({ ...image("drug-button"), type: "postback", postback: { data: "ansim:photo:drug" } });
    expect(line.sent.at(-1)?.message).toMatchObject({
      type: "flex", altText: expect.stringContaining("약 포장 사진 보내기"),
      quickReply: { items: [
        { action: { type: "camera", label: "写真を撮る · 이미지 찍기" } },
        { action: { type: "cameraRoll", label: "写真を選ぶ · 이미지 고르기" } },
      ] },
    });
    const notice = line.sent.at(-1)?.message;
    const detail = notice?.type === "flex" && notice.contents.type === "bubble" ? notice.contents.body.contents[0] : null;
    expect(detail).toMatchObject({
      type: "text",
      text: expect.stringContaining("画像を1枚送ってください。\n大切な個人情報の取り扱いにご注意ください。"),
    });
    expect(detail).toMatchObject({
      text: expect.stringContaining("이미지를 한 장 보내주세요.\n소중한 개인정보는 조심해 주세요."),
    });
    expect(detail).toMatchObject({ text: expect.stringContaining("Gemini가 사진을 읽어요.") });
    expect(loadImage).not.toHaveBeenCalled();
    await agent.handleEvent(image("drug-after-button"));
    expect(drugPhoto).toHaveBeenCalledExactlyOnceWith(Buffer.from("image"));
    expect(readImage).not.toHaveBeenCalled();
  });

  it("waits for the external processing notice before accepting an image for the selected mode", async () => {
    const bytes = Buffer.from("image");
    const loadImage = vi.fn(async () => bytes);
    const drugPhoto = vi.fn(async () => [{ name: "타이레놀정" }]);
    const { agent, line, readImage } = setup(null, null, { loadImage, drugPhoto });
    const notice = Promise.withResolvers<void>();
    const sending = Promise.withResolvers<void>();
    vi.spyOn(line, "reply").mockImplementationOnce(async () => {
      sending.resolve();
      await notice.promise;
    });
    const pending = selectPhoto(agent, "drug", "early-choice");
    await sending.promise;
    await agent.handleEvent(image("early-photo"));
    expect(loadImage).not.toHaveBeenCalled();
    expect(drugPhoto).not.toHaveBeenCalled();
    notice.resolve();
    await pending;
    await agent.handleEvent(image("consented-photo"));
    expect(loadImage).toHaveBeenCalledExactlyOnceWith("consented-photo", expect.anything());
    expect(drugPhoto).toHaveBeenCalledExactlyOnceWith(bytes);
    expect(readImage).not.toHaveBeenCalled();
  });

  it("keeps product names on separate OCR rows and omits dosage descriptions when the selected reader fails", async () => {
    const bytes = Buffer.from("image");
    const drugPhoto = vi.fn(async () => []);
    const { agent, line, readImage } = setup(null, null, { flexCards: true, loadImage: async () => bytes, drugPhoto });
    readImage.mockResolvedValueOnce([
      "약품명", "펠루비에스정", "[비스테", "밝은 노란색 원형 필름코팅 열을 내려", "정",
      "레마이드정 100mg", "흰색 원형 필름코팅정", "코대원정", "흰색원형정제",
      "엘도테인정", "흰색 타원형 필름코팅정", "일동아목시실린수화",
    ].join("\n"));
    await selectPhoto(agent, "drug", "fallback-drug-mode");
    await agent.handleEvent(image("fallback-drug-photo"));
    expect(drugPhoto).toHaveBeenCalledExactlyOnceWith(bytes);
    expect(readImage).toHaveBeenCalledExactlyOnceWith("fallback-drug-photo", expect.anything(), bytes);
    expect(line.sent).toHaveLength(2);
    const drugCard = JSON.stringify(line.sent[1]?.message);
    for (const name of ["펠루비에스정", "레마이드정", "코대원정", "엘도테인정"]) expect(drugCard).toContain(`"text":"・${name}"`);
    expect(drugCard).not.toMatch(/필름코팅정|원형정|일동아목시실린수화/);
    expect(drugCard).not.toContain("/searchDrug");
  });

  it("keeps an explicit drug photo mode when an unrelated message arrives first", async () => {
    const bytes = Buffer.from("image");
    const drugPhoto = vi.fn(async () => [{ name: "타이레놀정" }]);
    const { agent, readImage } = setup(null, null, { loadImage: async () => bytes, drugPhoto });
    await agent.handleEvent(textEvent("mode-before-help", "薬の箱の写真を確認 · 약 포장 사진 확인"));
    await agent.handleEvent(textEvent("unrelated-help", "使い方"));
    await agent.handleEvent(image("photo-after-help"));
    expect(drugPhoto).toHaveBeenCalledExactlyOnceWith(bytes);
    expect(readImage).not.toHaveBeenCalled();
  });
  it("answers bilingual text commands with a bang and accepts earlier command forms", async () => {
    const { agent, readImage, match, info, output } = setup();
    await agent.handleEvent(textEvent("clinic-command", "!클리닉 예시클리닉 서울 예시로 1"));
    await agent.handleEvent(textEvent("clinic-command-ja", "！クリニック 例クリニック 서울 예시로 1"));
    await agent.handleEvent(textEvent("drug-command", "!약 타이레놀정500밀리그람"));
    await agent.handleEvent(textEvent("drug-command-ja", "!薬 타이레놀정500밀리그람"));
    await agent.handleEvent(textEvent("legacy-command", "약 타이레놀정500밀리그람"));
    expect(output().match(/심평원 자료에서 확인/g)).toHaveLength(2);
    expect(match).toHaveBeenCalledTimes(3);
    expect(info).toHaveBeenCalledWith(item.item_seq);
    expect(readImage).not.toHaveBeenCalled();
  });

  it("looks up a named clinic from Korean and Japanese questions without sending the surrounding text", async () => {
    const lookup = vi.fn(async () => ({ candidates: [clinic], confirmed: clinic }));
    const { agent, output } = setup(null, lookup);
    await agent.handleEvent(textEvent("natural-clinic-ko", "혹시 예시클리닉 주소 알려줘"));
    await agent.handleEvent(textEvent("natural-clinic-ja", "すみません、例クリニックの住所はどこですか？"));
    expect(lookup.mock.calls).toEqual([["예시클리닉"], ["例クリニック"]]);
    expect(output().match(/지점을 확인하지 못했어요/g)).toHaveLength(2);
    expect(output()).not.toContain("심평원 자료에서 확인");
    await agent.handleEvent(textEvent("natural-clinic-address", "예시클리닉 서울 예시로 1"));
    expect(output()).toContain("심평원 자료에서 확인");
  });

  it("routes spaced and mistyped clinic names in information and visit requests", async () => {
    const hongdae = { ...clinic, name: "홍대아이디의원", address: "서울 마포구 양화로 140" };
    const lookup = vi.fn(async () => ({ candidates: [hongdae], confirmed: hongdae }));
    const { agent, output } = setup(null, lookup);
    await agent.handleEvent(textEvent("spaced-clinic", "홍대아이디 의원 정보"));
    await agent.handleEvent(textEvent("mistyped-clinic", "홍대아이디ㅣ 의원 가고싶어"));
    expect(lookup.mock.calls).toEqual([["홍대아이디 의원"], ["홍대아이디ᅵ 의원"]]);
    expect(output().match(/홍대아이디의원/g)).toHaveLength(2);
    expect(output()).not.toContain("심평원 자료에서 확인");
  });

  it("looks up the product in a natural-language question and leaves unrelated text in help", async () => {
    const { agent, match, info, output } = setup();
    await agent.handleEvent(textEvent("natural-drug-ko", "타이레놀정 500mg 성분이 뭐야?"));
    await agent.handleEvent(textEvent("natural-drug-ja", "타이레놀정500밀리그람の成分は何ですか？"));
    await agent.handleEvent(textEvent("natural-unrelated", "내일 서울 일정 알려줘"));
    expect(match.mock.calls).toEqual([[["타이레놀정 500mg"]], [["타이레놀정500밀리그람"]]]);
    expect(info).toHaveBeenCalledTimes(2);
    expect(output()).toContain("의약품 공식 정보");
    expect(output()).toContain("쿠리토모를 시작해주세요!");
  });

  it("requires the full clinic building number", async () => {
    const { agent, output } = setup();
    await selectPhoto(agent, "clinic", "wrong-address-mode");
    await agent.handleEvent(image("wrong-address"));
    await selectPhoto(agent, "clinic", "sub-address-mode");
    await agent.handleEvent(image("sub-address"));
    expect(output()).not.toContain("심평원 자료에서 확인");
    expect(output().match(/지점을 확인하지 못했어요/g)).toHaveLength(2);
  });

  it("keeps a decimal strength distinct from the larger strength", async () => {
    const { agent, match, info, output } = setup();
    match.mockResolvedValueOnce([{ input: "예시약정2.5mg", status: "found", matched_by: "product_name", name: "예시약정25밀리그램", item_seq: "202106092" }]);
    await agent.handleEvent(textEvent("decimal", "!약 예시약정2.5mg"));
    expect(info).not.toHaveBeenCalled();
    expect(output()).toContain("제품을 특정하지 못했어요");
  });

  it("uses a model clinic match but asks for the branch when the address is absent", async () => {
    const row = { name: "다른의원", address: "서울 다른로 13", ykiho: "ABC123" };
    const fetchMock = vi.fn(async () => Response.json({
      card_code: "confirm", top1: row, candidates: [row],
      blocked: { out_of_scope: false, branch_unclear: false, short_acronym: false },
    }));
    vi.stubGlobal("fetch", fetchMock);
    const { agent, readImage, output } = setup(chikumyeonLookup("http://127.0.0.1:8101"));
    readImage.mockResolvedValueOnce("別の医院").mockResolvedValueOnce("別の医院 서울 다른로 13");
    await selectPhoto(agent, "clinic", "model-unclear-mode");
    await agent.handleEvent(image("model-unclear"));
    expect(output()).toContain("지점을 확인하지 못했어요");
    expect(output()).not.toContain("심평원 자료에서 확인");
    await selectPhoto(agent, "clinic", "model-address-mode");
    await agent.handleEvent(image("model-address"));
    expect(output()).toContain("심평원 자료에서 확인");
    expect(output()).toContain("ykiho=ABC123");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("never requests drug details for model candidates or a different strength", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ card_code: "candidates", top1: item, candidates: [item] }))
      .mockResolvedValueOnce(Response.json({ card_code: "confirm", source: "model", top1: item, candidates: [item] }));
    vi.stubGlobal("fetch", fetchMock);
    const { agent, match, info, output } = setup(chikumyeonLookup("http://127.0.0.1:8101"));
    match.mockResolvedValue([]);
    await agent.handleEvent(textEvent("medicine", "!약 타이레놀 정 500밀리그램"));
    await agent.handleEvent(textEvent("ambiguous", "!약 타이레놀정"));
    expect(info).not.toHaveBeenCalled();
    expect(output()).toContain("제품을 특정하지 못했어요");
    expect(fetchMock.mock.calls.map(([url, options]) => [url.pathname, JSON.parse(options.body).front]))
      .toEqual([["/drug", "타이레놀 정 500밀리그램"], ["/drug", "타이레놀정"]]);
  });

  it("keeps the catalog recovery when the model service fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Unavailable")));
    const { agent, output } = setup(chikumyeonLookup("http://127.0.0.1:8101"));
    await selectPhoto(agent, "clinic", "catalog-mode");
    await agent.handleEvent(image("unclear"));
    expect(output()).toContain("지점을 확인하지 못했어요");
    expect(output()).toContain(clinic.name);
  });

  it("uses the authenticated Kurinikku reading API and still requires the branch address", async () => {
    const fetchMock = vi.fn(async () => Response.json({
      status: "confirmed",
      clinic: { name: "다른의원", address: "서울 다른로 13", id: "KURI123", ref_date: "2026-09-01" },
    }));
    vi.stubGlobal("fetch", fetchMock);
    const { agent, readImage, output } = setup(null, kurinikkuLookup("http://127.0.0.1:8000", "fixture"));
    readImage.mockResolvedValueOnce("別の医院").mockResolvedValueOnce("別の医院 서울 다른로 13");
    await selectPhoto(agent, "clinic", "kurinikku-retry-mode");
    await agent.handleEvent(image("kurinikku-retry"));
    expect(output()).toContain("지점을 확인하지 못했어요");
    expect(output()).not.toContain("ykiho=");
    await selectPhoto(agent, "clinic", "kurinikku-confirmed-mode");
    await agent.handleEvent(image("kurinikku-confirmed"));
    expect(output()).toContain("ykiho=KURI123");
    expect(output()).toContain("2026-09-01");
    expect(fetchMock).toHaveBeenCalledWith(new URL("http://127.0.0.1:8000/v1/clinic/identify-reading"), expect.objectContaining({
      headers: { "content-type": "application/json", authorization: "Bearer fixture" },
      body: JSON.stringify({ clinic_name: "別の医院" }),
    }));
  });

  it("skips both upstreams for an exact local clinic address", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error("Unexpected upstream call"));
    vi.stubGlobal("fetch", fetchMock);
    const { agent, output } = setup(chikumyeonLookup("http://127.0.0.1:8101"), kurinikkuLookup("http://127.0.0.1:8000"));
    await selectPhoto(agent, "clinic", "exact-address-mode");
    await agent.handleEvent(image("clinic"));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(output()).toContain("심평원 자료에서 확인");
  });

  it("records a Kurinikku outage before tracing a safe model fallback", async () => {
    const row = { name: "다른의원", address: "서울 다른로 13", ykiho: "ABC123" };
    const fetchMock = vi.fn().mockRejectedValueOnce(new Error("Endpoint down"))
      .mockResolvedValueOnce(Response.json({ card_code: "candidates", candidates: [row] }));
    vi.stubGlobal("fetch", fetchMock);
    const { agent, readImage, output, events } = setup(chikumyeonLookup("http://127.0.0.1:8101"), kurinikkuLookup("http://127.0.0.1:8000"));
    readImage.mockResolvedValueOnce("別の医院");
    await selectPhoto(agent, "clinic", "fallback-mode");
    await agent.handleEvent(image("fallback"));
    expect(output()).toContain("지점을 확인하지 못했어요");
    expect(output()).not.toContain("심평원 자료에서 확인");
    expect(events).toEqual(expect.arrayContaining([
      expect.objectContaining({ stage: "kurinikku", outcome: "error" }),
      expect.objectContaining({ stage: "clinic_model", outcome: "ok" }),
    ]));
  });

  it("correlates only operational data and records a LINE reply failure", async () => {
    const { agent, events, line } = setup();
    vi.spyOn(line, "reply").mockRejectedValueOnce(new Error("Secret upstream text"));
    await expect(agent.handleEvent(textEvent("medicine", "!약 타이레놀정500밀리그람"))).rejects.toThrow();
    expect(new Set(events.map(({ id }) => id)).size).toBe(1);
    expect(events.map(({ stage, outcome }) => [stage, outcome])).toEqual([
      ["received", "ok"], ["deduplication", "ok"],
      ["drug_match", "ok"], ["drug_info", "ok"], ["reply", "error"], ["total", "error"],
    ]);
    for (const event of events) expect(Object.keys(event).sort()).toEqual(["at", "id", "ms", "outcome", "stage"]);
    expect(JSON.stringify(events)).not.toMatch(/Secret upstream text|타이레놀|홍길동|medicine/);
  });
});

describe("쿠리토모 across queue workers", () => {
  function worker(line: RecordingLineGateway, store: MemoryAgentStore, state: MemoryUserStateStore) {
    const match = vi.fn<DrugLookup["match"]>(async ([input]) => [{ ...item, input, status: "found", matched_by: "product_name" }]);
    const readImage = vi.fn(async () => "타이레놀 정 500밀리그램 아세트아미노펜");
    const info = vi.fn<DrugLookup["info"]>(async () => ({
      status: "ok", product: item, ingredients: [{ ko: "아세트아미노펜", ja: "アセトアミノフェン" }],
      source: { efficacy: ["공식 원문"], cautions: [] },
    }));
    const agent = new AnsimAgent({
      line, store, clock: () => "2026-11-28T00:00:00Z", state,
      readImage, clinics: async () => [clinic], drugs: { match, info },
    });
    return { agent, readImage };
  }

  it("continues a user's drug photo on another worker when they share the state store", async () => {
    const line = new RecordingLineGateway();
    const store = new MemoryAgentStore();
    const shared = new MemoryUserStateStore();
    const a = worker(line, store, shared);
    const b = worker(line, store, shared);
    await selectPhoto(a.agent, "drug", "choose-on-a");
    await b.agent.handleEvent(image("photo-on-b"));
    // Worker B knows the user chose a drug photo on A, so it reads the photo.
    expect(b.readImage).toHaveBeenCalledOnce();
    expect(JSON.stringify(line.sent.at(-1)?.message)).not.toContain("どちらの写真ですか");
  });

  it("would ask again which photo it is if each worker kept its own memory", async () => {
    const line = new RecordingLineGateway();
    const store = new MemoryAgentStore();
    const a = worker(line, store, new MemoryUserStateStore());
    const b = worker(line, store, new MemoryUserStateStore());
    await selectPhoto(a.agent, "drug", "choose-on-a");
    await b.agent.handleEvent(image("photo-on-b"));
    expect(b.readImage).not.toHaveBeenCalled();
    expect(JSON.stringify(line.sent.at(-1)?.message)).toContain("どちらの写真ですか");
  });
});

describe("쿠리토모 call by clinic name", () => {
  it("asks for the clinic from the rich menu and offers the call the operator prepares", async () => {
    const card = { type: "text" as const, text: "電話しますか？ · 전화하시겠습니까?" };
    const offerByName = vi.fn(async () => card);
    const { agent, line } = setup(null, undefined, { clinicCalls: { offer: vi.fn(), handle: vi.fn(), offerByName } });
    await agent.handleEvent(textEvent("menu-call", menu.call.text));
    expect(JSON.stringify(line.sent.at(-1)?.message)).toContain("!클리닉 DigiMan의원");
    await agent.handleEvent(textEvent("name-call", "!클리닉 DigiMan의원"));
    expect(offerByName).toHaveBeenCalledExactlyOnceWith("user", "DigiMan의원", false);
    expect(line.sent.at(-1)?.message).toEqual(card);
  });

  it("keeps !클리닉 as the information lookup for clinics the phone book cannot call", async () => {
    const offerByName = vi.fn(async () => null);
    const { agent, output } = setup(null, undefined, { clinicCalls: { offer: vi.fn(), handle: vi.fn(), offerByName } });
    await agent.handleEvent(textEvent("clinic-command", "!클리닉 예시클리닉 서울 예시로 1"));
    expect(offerByName).toHaveBeenCalledOnce();
    expect(output()).toContain("심평원 자료에서 확인");
  });

  it("says calls are unavailable for !전화 when no operator can place them", async () => {
    const { agent, line } = setup();
    await agent.handleEvent(textEvent("name-call", "!電話 DigiMan医院"));
    expect(JSON.stringify(line.sent.at(-1)?.message)).toContain("지금은 전화를 걸 수 없어요");
  });
});

describe("help recommendations", () => {
  const sponsor = {
    id: "demo-pharmacy", category: "pharmacy" as const,
    name: { ja: "デモ薬局", ko: "데모 약국" }, copy: { ja: "日本語で相談できます", ko: "일본어로 상담할 수 있어요" },
    url: "https://example.com/pharmacy", period: { start: "2026-11-01", end: "2026-11-30" },
  };

  it("offers recommendations from the help reply when sponsors are configured", async () => {
    const { agent, line } = setup(null, null, { sponsors: async () => [sponsor] });
    await agent.handleEvent(textEvent("help", "使い方"));
    const help = line.sent.at(-1)?.message;
    expect(help?.quickReply?.items.map(({ action }) => action)).toContainEqual(
      { type: "message", label: "おすすめ · 추천", text: "おすすめ · 추천" });
  });

  it("puts the recommendation button on the flex help card", () => {
    const { agent } = setup(null, null, { flexCards: true, sponsors: async () => [sponsor] });
    expect(JSON.stringify(agent.welcomeMessage())).toContain('"text":"おすすめ · 추천"');
  });

  it("answers the recommendation request with the active sponsors as an ad", async () => {
    const { agent, output } = setup(null, null, { sponsors: async () => [sponsor] });
    await agent.handleEvent(textEvent("recommend", "おすすめ · 추천"));
    expect(output()).toMatch(/^広告 · 광고[\s\S]*デモ薬局[\s\S]*https:\/\/example\.com\/pharmacy/u);
  });

  it("keeps the help reply unchanged without sponsors", async () => {
    const { agent, line, output } = setup();
    await agent.handleEvent(textEvent("recommend-off", "おすすめ · 추천"));
    expect(output()).not.toContain("広告");
    expect(JSON.stringify(line.sent.at(-1)?.message)).not.toContain("おすすめ");
  });
});

describe("ad broadcast trigger", () => {
  const phrase = "!!ad::Q7x#k2";

  it("broadcasts once for the secret phrase and confirms in the reply", async () => {
    const send = vi.fn<(retryKey: string) => Promise<void>>(async () => undefined);
    const { agent, output } = setup(null, null, { adTrigger: { phrase, send }, clinicDemoAllowed: () => true });
    await agent.handleEvent(textEvent("trigger-1", phrase));
    await agent.handleEvent(textEvent("trigger-1", phrase));
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[0]).toMatch(/^[0-9a-f-]{36}$/u);
    expect(output()).toMatch(/^広告メッセージを全員に配信しました。/u);
  });

  it("says the broadcast failed when LINE refuses it", async () => {
    const { agent, output } = setup(null, null, { adTrigger: { phrase, send: async () => { throw new Error("quota"); } }, clinicDemoAllowed: () => true });
    await agent.handleEvent(textEvent("trigger-2", phrase));
    expect(output()).toMatch(/^広告を配信できませんでした。/u);
  });

  it("ignores the phrase from users outside the demo allowlist", async () => {
    const send = vi.fn(async () => undefined);
    const { agent, output } = setup(null, null, { adTrigger: { phrase, send }, clinicDemoAllowed: () => false });
    await agent.handleEvent(textEvent("trigger-guest", phrase));
    expect(send).not.toHaveBeenCalled();
    expect(output()).not.toContain("配信");
  });

  it("treats other text as before", async () => {
    const send = vi.fn(async () => undefined);
    const { agent, output } = setup(null, null, { adTrigger: { phrase, send } });
    await agent.handleEvent(textEvent("not-trigger", "!!ad"));
    expect(send).not.toHaveBeenCalled();
    expect(output()).not.toContain("配信");
  });
});
