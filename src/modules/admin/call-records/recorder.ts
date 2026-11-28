// Turns the caller's events into call-log rows. Recording must never get in
// the way of a call, so every method logs and swallows its own failures.
import type { BoardCall } from "../../line-agent/call-board";
import type { CallFinished } from "../../line-agent/telephony";
import type { DiningRequest } from "../../line-agent/types";
import { maskKoreanPhone } from "../call-targets/phone";
import type { CallRecordStore } from "./store";
import type { CallRecordFinish, Carrier } from "./types";

const DAY_MS = 24 * 60 * 60 * 1000;

export function readRecordDays(value: string | undefined): number {
  const days = Number(value);
  return Number.isInteger(days) && days >= 1 && days <= 365 ? days : 30;
}

/** Korean numbers keep the area code and last four digits; others only the last four. */
export function maskAnyPhone(phone: string | null): string | null {
  if (!phone) return null;
  if (/^\+82\d{8,10}$/.test(phone)) return maskKoreanPhone(phone);
  return `***-${phone.slice(-4)}`;
}

export function finishFrom(result: CallFinished, request: DiningRequest | null, board: BoardCall | null, now: string): CallRecordFinish {
  const attempt = request?.attempts.find((item) => item.id === result.attemptId) ?? null;
  const outcome = attempt?.outcome ?? null;
  const transcript = "transcript" in result && result.transcript.length > 0 ? result.transcript : (board?.turns ?? []);
  const answeredAt = board?.answeredAt != null ? new Date(board.answeredAt).toISOString() : null;
  const status: CallRecordFinish["status"] =
    "lost" in result ? "lost" : "failed" in result || (transcript.length === 0 && answeredAt === null) ? "not_connected" : "ended";
  return {
    attemptId: result.attemptId,
    requestId: request?.id ?? null,
    status,
    outcomeKind: outcome?.kind ?? null,
    outcomeSummary: outcome?.summaryKo ?? null,
    offeredTime: outcome?.offeredTime ?? null,
    confirmedTime: outcome?.confirmedTime ?? null,
    partySize: outcome?.partySize ?? null,
    transcript: transcript.slice(0, 200).map((turn) => ({ speaker: turn.speaker, text: turn.text.slice(0, 1000) })),
    answeredAt,
    endedAt: now,
  };
}

export class CallRecorder {
  constructor(
    private readonly store: CallRecordStore,
    private readonly options: { days: number; now: () => string; log: (event: string) => void },
  ) {}

  async started(job: { attemptId: string; phoneRef: string; targetName: string }, carrier: Carrier, phone: string | null): Promise<void> {
    const placedAt = this.options.now();
    const expiresAt = new Date(Date.parse(placedAt) + this.options.days * DAY_MS).toISOString();
    await this.guard(() =>
      this.store.start({ attemptId: job.attemptId, phoneRef: job.phoneRef, targetName: job.targetName.slice(0, 120), phoneMasked: maskAnyPhone(phone), carrier, placedAt, expiresAt }),
    );
  }

  async placed(attemptId: string, providerCallId: string): Promise<void> {
    await this.guard(() => this.store.placed(attemptId, providerCallId.slice(0, 200)));
  }

  async failedToPlace(attemptId: string, error: unknown): Promise<void> {
    const message = error instanceof Error ? error.message : "Unknown error";
    await this.guard(() => this.store.failedToPlace(attemptId, message.slice(0, 200), this.options.now()));
  }

  async finished(result: CallFinished, request: DiningRequest | null, board: BoardCall | null): Promise<void> {
    await this.guard(() => this.store.finish(finishFrom(result, request, board, this.options.now())));
  }

  async purge(): Promise<void> {
    await this.guard(() => this.store.purge(this.options.now()));
  }

  private async guard(work: () => Promise<unknown>): Promise<void> {
    try {
      await work();
    } catch {
      this.options.log("admin.call_record_failed");
    }
  }
}
