import { randomUUID } from "node:crypto";
import type { CallTarget } from "../admin/call-targets/types";
import type { LineGateway } from "../line-agent/line/client";
import type { FlexButton, LineMessage } from "../line-agent/line/types";
import type { TranscriptTurn } from "../line-agent/outcome";
import type { Queryable } from "../line-agent/postgres-store";
import { CallPlacementRejected, type CallFinished } from "../line-agent/telephony";
import type { Clinic } from "./agent";
import branding from "./branding.json";
import { ansimCard, cardColors } from "./cards";

export const CLINIC_CALL_PREFIX = "clinic-";
export const CLINIC_CALL_DATA = "ansim-call:";
const QUESTION = "今日、日本語の通訳を利用できる時間はありますか？\n오늘 일본어 통역을 이용할 수 있는 시간이 있나요?";
const UNAVAILABLE = "この支店には電話できません。\n受付に見せる質問をご利用ください。\n\n이 지점에 전화를 걸 수 없어요.\n접수처에 보여줄 질문을 이용해 주세요.";
const EXPIRED = "このカードの期限が切れたか、操作済みです。\n\n카드의 사용 시간이 지났거나 이미 처리됐어요.";
const RECAP = "통역 시간 확인";
const NO_INTERPRETER = "오늘 통역 불가";
const STARTED = "クリニックへの電話を依頼しました。\n終わったら、このトークに結果を送ります。\n\n클리닉에 전화를 요청했어요.\n통화 결과는 이 채팅에 보내 드릴게요.";

type Result = { status: "available"; hours: string } | { status: "unavailable" | "unknown" | "no_answer" };
type ClinicDetails = Pick<Clinic, "name" | "address" | "opening">;
type Call = {
  id: string;
  user_id: string;
  clinic_ref: string;
  clinic_name: string;
  address: string;
  phone_ref: string;
  state: "offered" | "reviewed" | "calling" | "cancelled" | "finished";
  result: Result | null;
};

function clinicId(clinic: ClinicDetails): string | null {
  const source = URL.parse(clinic.opening.url);
  if (source?.protocol !== "https:" || !/(^|\.)hira\.or\.kr$/u.test(source.hostname)) return null;
  return source.searchParams.get("ykiho");
}

function callButton(id: string, step: "review" | "confirm" | "cancel", label: string): FlexButton {
  return {
    type: "button", style: step === "cancel" ? "secondary" : "primary", height: "sm", color: cardColors.forest,
    action: { type: "postback", label, data: `${CLINIC_CALL_DATA}${step}:${id}` },
  };
}

function status(text: string): LineMessage {
  return { type: "text", text };
}

export function clinicCallInstructions(): string {
  return `당신은 ${branding.ko} AI 안내입니다. 한국어로 짧고 공손하게 말하세요.
첫마디는 "안녕하세요, ${branding.ko} AI 안내입니다. 오늘 일본어 통역을 이용할 수 있는 시간이 있을까요?"입니다.
이 통화에서는 오늘의 일본어 통역 가능 시간만 확인하세요. 예약이나 변경을 요청하지 마세요. 사람의 이름, 전화번호, 증상, 치료 관련 정보는 묻거나 말하지 마세요.
직원이 오늘 통역 가능 시간을 분명히 말하면 "${RECAP}: 오전 10시부터 오후 6시까지입니다. 맞을까요?"와 같은 형식으로 지금부터 이용 가능한 가장 이른 한 구간만 복창하세요. 모르는 시간과 조건은 추측하지 마세요. 오전·오후를 둘 다 말하세요.
오늘 통역을 전혀 이용할 수 없다는 답을 받으면 "${RECAP}: ${NO_INTERPRETER}입니다. 맞을까요?"라고 복창하세요.
복창 후 답을 기다리세요. 직원이 수정하면 수정 사항을 짧게 복창하세요. 확실한 답이 없거나 상대가 통화를 원치 않으면 정중히 종료하세요.`;
}

function clockTime(period: string, hour: string, minute?: string): string {
  const h = Number(hour) % 12 + (period === "오후" ? 12 : 0);
  return `${String(h).padStart(2, "0")}:${String(minute ?? 0).padStart(2, "0")}`;
}

export function clinicCallResult(transcript: TranscriptTurn[]): Result {
  for (let index = transcript.length - 1; index >= 0; index--) {
    const turn = transcript[index]!;
    if (turn.speaker !== "ai" || !turn.text.includes(RECAP)) continue;
    const answer = transcript[index + 1];
    if (answer?.speaker !== "shop" || !/^(?:(?:네|예)[,.!\s]*(?:(?:맞습니다|맞아요|그렇습니다|그렇게\s*됩니다)[.!\s]*)?|(?:맞습니다|맞아요|그렇습니다)[.!\s]*)$/u.test(answer.text.trim())) break;
    if (/^통역 시간 확인\s*[:：]?\s*오늘 통역 불가입니다[.\s]+맞을까요[?？]?$/u.test(turn.text.trim())) return { status: "unavailable" };
    const times = /^통역 시간 확인\s*[:：]?\s*(오전|오후)\s*(1[0-2]|[1-9])시\s*(?:([0-5]?\d)분\s*)?부터\s*(오전|오후)\s*(1[0-2]|[1-9])시\s*(?:([0-5]?\d)분\s*)?까지입니다[.\s]+맞을까요[?？]?$/u.exec(turn.text.trim());
    if (!times) break;
    const starts = clockTime(times[1]!, times[2]!, times[3]);
    const ends = clockTime(times[4]!, times[5]!, times[6]);
    if (starts < ends) return { status: "available", hours: `${starts}–${ends}` };
    break;
  }
  return { status: "unknown" };
}

function resultCard(call: Call): LineMessage {
  const result = call.result;
  const detail = result?.status === "available"
    ? `クリニックが案内した本日の時間（韓国時間）\n클리닉이 안내한 오늘의 시간(한국 시간)\n\n${result.hours}`
    : result?.status === "unavailable" ? "クリニックによると、本日の日本語通訳は利用できません。\n\n클리닉에서 오늘은 일본어 통역을 이용할 수 없다고 안내했어요."
    : result?.status === "no_answer" ? "クリニックにつながりませんでした。\n\n클리닉과 연결되지 않았어요."
    : "通訳の時間を確認できませんでした。\n\n일본어 통역 가능 시간을 확인하지 못했어요.";
  return ansimCard({
    tone: "clinic", title: "電話の結果 · 전화 결과",
    rows: [{ label: call.clinic_name, value: call.address }], detail,
  });
}

export type ClinicCallGateway = Pick<ClinicCalls, "offer" | "handle"> & Partial<Pick<ClinicCalls, "offerByName">>;

/**
 * "!전화 DigiMan의원" / "！電話 DigiMan医院" always ask for a call (strict). "!클리닉 …" is
 * also the clinic information command, so it asks for a call only when the name is a
 * callable clinic in the phone book and otherwise falls back to the lookup.
 */
export function clinicCallCommand(text: string): { name: string; strict: boolean } | null {
  const match = /^[!！]\s*(전화|電話|클리닉|병원|クリニック|病院)\s+(.{1,60})$/u.exec(text.trim());
  return match ? { name: match[2]!.trim(), strict: match[1] === "전화" || match[1] === "電話" } : null;
}

/** Spaces and case do not matter when matching a phone book name ("DigiMan 의원" = "digiman의원"). */
export function sameClinicName(a: string, b: string): boolean {
  const key = (value: string) => value.normalize("NFKC").replace(/\s+/gu, "").toLowerCase();
  return key(a) === key(b);
}

/** The operator that places clinic calls: the same task by default, or the call service by its private DNS name. */
export function clinicCallOperatorUrl(value: string | undefined): string {
  const url = URL.parse(value?.trim() || "http://127.0.0.1:3121");
  if (!url || url.protocol !== "http:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash
      || !(url.hostname === "127.0.0.1" || /^[a-z0-9-]+\.doredore\.internal$/.test(url.hostname))) {
    throw new Error("ANSIM_CLINIC_CALL_URL must be http://127.0.0.1:<port> or a doredore.internal name");
  }
  return new URL("/api/v1/integrations/voice/clinic-calls", url).href;
}

export function clinicCallProxy(token: string, endpoint = clinicCallOperatorUrl(undefined)): ClinicCallGateway {
  const request = async (body: object, timeout: number) => {
    const response = await fetch(endpoint, {
      method: "POST", redirect: "error", cache: "no-store",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(body), signal: AbortSignal.timeout(timeout),
    });
    if (!response.ok) throw new Error("Clinic call operator unavailable");
    return response;
  };
  return {
    async offer(userId, { name, address, opening }) {
      const response = await request({ kind: "offer", userId, clinic: { name, address, opening } }, 2000);
      const result: { action?: FlexButton } = await response.json();
      return result.action;
    },
    async offerByName(userId, name, strict) {
      const response = await request({ kind: "name", userId, name, strict }, 3000);
      const result: { message?: LineMessage | null } = await response.json();
      return result.message ?? null;
    },
    async handle(userId, data, replyToken) {
      await request({ kind: "action", userId, data, replyToken }, 25_000);
    },
  };
}

export class ClinicCalls {
  constructor(private readonly options: {
    db: Queryable;
    line: LineGateway;
    target: (clinicRef: string) => Promise<CallTarget | null>;
    /** The one callable clinic in the phone book with this name, for "!클리닉 <name>". */
    findByName?: (name: string) => Promise<CallTarget | null>;
    place: (id: string, clinicName: string, clinicRef: string, phoneRef: string) => Promise<void>;
    log: (event: string) => void;
  }) {}

  async offer(userId: string, clinic: ClinicDetails): Promise<FlexButton | undefined> {
    const ref = clinicId(clinic);
    const target = ref ? await this.options.target(ref) : null;
    if (!ref || !target) return undefined;
    const id = CLINIC_CALL_PREFIX + randomUUID();
    await this.options.db.query(
      `insert into ansim_clinic_calls (id, user_id, clinic_ref, clinic_name, address, phone_ref, state, expires_at)
       values ($1, $2, $3, $4, $5, $6, 'offered', now() + interval '10 minutes')`,
      [id, userId, ref, clinic.name, clinic.address, target.phoneRef],
    );
    return callButton(id, "review", "通訳時間を聞く · 통역 시간 문의");
  }

  /**
   * "!클리닉 <name>" without a clinic card: when the phone book has exactly one
   * callable clinic with that name, ask "電話しますか？ · 전화하시겠습니까?" with
   * yes/cancel. "Yes" goes through the same confirm step as the card's button.
   */
  async offerByName(userId: string, name: string, strict = true): Promise<LineMessage | null> {
    const target = this.options.findByName ? await this.options.findByName(name) : null;
    if (!target?.clinicRef) {
      if (!strict) return null;
      return status(`「${name}」には電話できません。\n番号簿に登録され、AI電話がオンのクリニックだけに電話できます。\n\n「${name}」에는 전화할 수 없어요.\n번호부에 등록되고 AI 전화가 켜진 병원에만 걸 수 있어요.`);
    }
    const id = CLINIC_CALL_PREFIX + randomUUID();
    const clinicName = target.nameJa ? `${target.nameKo} · ${target.nameJa}` : target.nameKo;
    const address = "番号簿のクリニック · 번호부에 등록된 병원";
    await this.options.db.query(
      `insert into ansim_clinic_calls (id, user_id, clinic_ref, clinic_name, address, phone_ref, state, expires_at)
       values ($1, $2, $3, $4, $5, $6, 'reviewed', now() + interval '10 minutes')`,
      [id, userId, target.clinicRef, clinicName, address, target.phoneRef],
    );
    return ansimCard({
      tone: "clinic", title: "電話しますか？ · 전화하시겠습니까?",
      rows: [{ label: clinicName, value: address }, { label: "質問 · 질문", value: QUESTION }],
      detail: "「はい」を押すと、AIが韓国語で電話します。\n\n「예」를 누르면 AI가 한국어로 전화해요.",
      actions: [callButton(id, "confirm", "はい · 예"), callButton(id, "cancel", "取り消す · 취소")],
    });
  }

  async handle(userId: string, data: string, replyToken: string): Promise<void> {
    const parsed = /^ansim-call:(review|confirm|cancel):(clinic-[\da-f-]{36})$/u.exec(data);
    const reply = (message: LineMessage) => this.options.line.reply(replyToken, [message]);
    if (!parsed) return reply(status(EXPIRED));
    const [, step, id] = parsed;
    const db = this.options.db;
    const lookup = await db.query<Call>(
      `select * from ansim_clinic_calls
       where id = $1 and user_id = $2 and expires_at > now()`, [id, userId],
    );
    const call = lookup.rows[0];
    if (!call || (call.state !== "offered" && call.state !== "reviewed")) return reply(status(EXPIRED));
    if (step === "cancel") {
      const cancelled = await db.query(
        `update ansim_clinic_calls set state = 'cancelled' where id = $1 and state in ('offered', 'reviewed')`, [id],
      );
      return reply(status(cancelled.rowCount ? "電話を取り消しました。\n\n전화 요청을 취소했어요." : EXPIRED));
    }
    const target = await this.options.target(call.clinic_ref);
    if (!target || target.phoneRef !== call.phone_ref) return reply(status(UNAVAILABLE));
    if (step === "review") {
      const reviewed = await db.query(
        `update ansim_clinic_calls set state = 'reviewed' where id = $1 and state in ('offered', 'reviewed')`, [id],
      );
      if (!reviewed.rowCount) return reply(status(EXPIRED));
      return reply(ansimCard({
        tone: "clinic", title: "AI電話の確認 · AI 전화 확인",
        rows: [{ label: call.clinic_name, value: call.address }, { label: "質問 · 질문", value: QUESTION }],
        detail: "ボタンを押すと、AIが韓国語で電話します。\n\n버튼을 누르면 AI가 한국어로 전화해요.",
        actions: [callButton(call.id, "confirm", "電話をかける · 전화 걸기"), callButton(call.id, "cancel", "取り消す · 취소")],
      }));
    }
    // The state transition also claims the one active call slot for this user and branch.
    const placed = await db.query(
      `update ansim_clinic_calls set state = 'calling', expires_at = now() + interval '8 minutes'
       where id = $1 and state = 'reviewed' and expires_at > now()
         and not exists (select 1 from ansim_clinic_calls
            where finished_at > now() - interval '10 minutes'
              and (user_id = $2 or clinic_ref = $3))`, [id, userId, call.clinic_ref],
    ).catch((error: unknown) => {
      if (error && typeof error === "object" && (error as { code?: string }).code === "23505") return null;
      throw error;
    });
    if (!placed?.rowCount) return reply(status("ほかの電話を処理中か、少し前に電話しました。\n\n통화가 이미 진행 중이거나 잠시 전에 전화를 걸었어요."));
    try {
      await this.options.place(call.id, call.clinic_name, call.clinic_ref, call.phone_ref);
    } catch (error) {
      if (error instanceof CallPlacementRejected) {
        await db.query("update ansim_clinic_calls set state = 'cancelled' where id = $1 and state = 'calling'", [id]);
        return reply(status(UNAVAILABLE));
      }
      // A provider timeout may happen after dialling. Keep the attempt available
      // for the voice bridge and reconcile it through the callback or sweeper.
      this.options.log("ansim.clinic_call_placement_uncertain");
    }
    await reply(status(STARTED)).catch(() => this.options.log("ansim.clinic_call_reply_failed"));
  }

  async instructions(id: string): Promise<string | null> {
    const result = await this.options.db.query(
      "select id from ansim_clinic_calls where id = $1 and state = 'calling' and expires_at > now()", [id],
    );
    return result.rowCount ? clinicCallInstructions() : null;
  }

  async finish(event: CallFinished): Promise<void> {
    const result = "transcript" in event
      ? (event.transcript.length ? clinicCallResult(event.transcript) : { status: "no_answer" })
      : { status: "unknown" };
    const db = this.options.db;
    await db.query(
      `update ansim_clinic_calls set state = 'finished', result = $2::jsonb, finished_at = now(), expires_at = now() + interval '23 hours'
       where id = $1 and state = 'calling'`, [event.attemptId, JSON.stringify(result)],
    );
    const { rows } = await db.query<Call>(
      `select * from ansim_clinic_calls where id = $1 and state = 'finished' and notified_at is null and expires_at > now()`,
      [event.attemptId],
    );
    for (const call of rows) await this.notify(call);
  }

  async sweep(): Promise<string[]> {
    const db = this.options.db;
    const timedOut = await db.query<{ id: string }>(
      `update ansim_clinic_calls set state = 'finished', result = '{"status":"unknown"}'::jsonb, finished_at = now(), expires_at = now() + interval '23 hours'
       where state = 'calling' and expires_at <= now() returning id`,
    );
    const { rows } = await db.query<Call>(
      "select * from ansim_clinic_calls where state = 'finished' and notified_at is null and expires_at > now() order by expires_at limit 20",
    );
    await Promise.all(rows.map((call) => this.notify(call)));
    await db.query("delete from ansim_clinic_calls where state <> 'calling' and expires_at <= now()");
    return timedOut.rows.map(({ id }) => id);
  }

  private async notify(call: Call): Promise<void> {
    try {
      await this.options.line.push(call.user_id, [resultCard(call)], call.id.slice(CLINIC_CALL_PREFIX.length));
      await this.options.db.query("update ansim_clinic_calls set notified_at = now() where id = $1", [call.id]);
    } catch {
      this.options.log("ansim.clinic_call_push_failed");
    }
  }
}
