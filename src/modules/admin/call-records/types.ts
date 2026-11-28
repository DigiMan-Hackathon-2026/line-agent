// One row per AI call attempt, kept for the admin call log after the dining
// request that started it expires. Numbers are stored masked; transcripts are
// kept for ADMIN_CALL_RECORD_DAYS (30 by default) and then purged.
import type { CallOutcomeKind } from "../../line-agent/types";
import type { TranscriptTurn } from "../../line-agent/outcome";

/** placing/ringing: still going. ended: talked (outcome tells how). not_connected: no answer, busy or refused by the line. lost: ended without a transcript (needs a check). failed_to_place: the carrier never took the call. */
export const CALL_RECORD_STATUSES = ["placing", "ringing", "ended", "not_connected", "lost", "failed_to_place"] as const;
export type CallRecordStatus = (typeof CALL_RECORD_STATUSES)[number];

export type Carrier = "simulator" | "kat" | "twilio";

export type CallRecord = {
  attemptId: string;
  requestId: string | null;
  phoneRef: string;
  targetName: string;
  /** "02-***-1234", or null when the carrier did not need a number (simulator). */
  phoneMasked: string | null;
  carrier: Carrier;
  providerCallId: string | null;
  status: CallRecordStatus;
  outcomeKind: CallOutcomeKind | null;
  outcomeSummary: string | null;
  offeredTime: string | null;
  confirmedTime: string | null;
  partySize: number | null;
  transcript: TranscriptTurn[];
  error: string | null;
  placedAt: string;
  answeredAt: string | null;
  endedAt: string | null;
  expiresAt: string;
};

export type CallRecordStart = Pick<CallRecord, "attemptId" | "phoneRef" | "targetName" | "phoneMasked" | "carrier" | "placedAt" | "expiresAt">;

export type CallRecordFinish = {
  attemptId: string;
  requestId: string | null;
  status: Extract<CallRecordStatus, "ended" | "not_connected" | "lost">;
  outcomeKind: CallOutcomeKind | null;
  outcomeSummary: string | null;
  offeredTime: string | null;
  confirmedTime: string | null;
  partySize: number | null;
  transcript: TranscriptTurn[];
  answeredAt: string | null;
  endedAt: string;
};

export type CallRecordFilter = { phoneRef?: string | null; outcome?: CallOutcomeKind | "failed" | null; limit: number };

export type CallStats = { total: number; connected: number; confirmed: number; failed: number };

export const OUTCOME_LABELS: Record<CallOutcomeKind, string> = {
  confirmed: "예약 확정",
  alternate_offered: "다른 시간 제안",
  walk_in: "바로 방문 가능",
  declined: "거절",
  no_answer: "받지 않음",
  unknown: "확인 필요",
};

export const STATUS_LABELS: Record<CallRecordStatus, string> = {
  placing: "거는 중",
  ringing: "신호 가는 중",
  ended: "통화 끝",
  not_connected: "연결 안 됨",
  lost: "결과 유실",
  failed_to_place: "발신 실패",
};
