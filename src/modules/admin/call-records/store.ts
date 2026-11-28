// Storage for the admin call log. A finished record only changes again when a
// lost call later gets its transcript; repeated results (the bridge's report and
// the status callback's "lost" 20 s later) are otherwise ignored.
import type { CallRecord, CallRecordFilter, CallRecordFinish, CallRecordStart, CallRecordStatus, CallStats } from "./types";

export interface CallRecordStore {
  start(record: CallRecordStart): Promise<void>;
  placed(attemptId: string, providerCallId: string): Promise<void>;
  failedToPlace(attemptId: string, error: string, at: string): Promise<void>;
  finish(result: CallRecordFinish): Promise<void>;
  get(attemptId: string): Promise<CallRecord | null>;
  list(filter: CallRecordFilter): Promise<CallRecord[]>;
  stats(since: string): Promise<CallStats>;
  purge(now: string): Promise<number>;
}

export const FAILED_STATUSES: readonly CallRecordStatus[] = ["not_connected", "lost", "failed_to_place"];
const OPEN: readonly CallRecordStatus[] = ["placing", "ringing"];

/** Whether a finish report may overwrite what the record holds. */
export function acceptsFinish(current: CallRecord, result: CallRecordFinish): boolean {
  if (OPEN.includes(current.status)) return true;
  return current.status === "lost" && result.status === "ended" && result.transcript.length > 0;
}

export function applyFinish(current: CallRecord, result: CallRecordFinish): CallRecord {
  return {
    ...current,
    requestId: result.requestId ?? current.requestId,
    status: result.status,
    outcomeKind: result.outcomeKind,
    outcomeSummary: result.outcomeSummary,
    offeredTime: result.offeredTime,
    confirmedTime: result.confirmedTime,
    partySize: result.partySize,
    transcript: result.transcript.length > 0 ? result.transcript : current.transcript,
    answeredAt: result.answeredAt ?? current.answeredAt,
    endedAt: result.endedAt,
  };
}

export function matches(record: CallRecord, filter: CallRecordFilter): boolean {
  if (filter.phoneRef && record.phoneRef !== filter.phoneRef) return false;
  if (filter.outcome === "failed") return FAILED_STATUSES.includes(record.status);
  if (filter.outcome) return record.outcomeKind === filter.outcome;
  return true;
}

export function summarize(records: readonly CallRecord[]): CallStats {
  return {
    total: records.length,
    connected: records.filter((record) => record.answeredAt !== null || record.transcript.some((turn) => turn.speaker === "shop")).length,
    confirmed: records.filter((record) => record.outcomeKind === "confirmed").length,
    failed: records.filter((record) => FAILED_STATUSES.includes(record.status)).length,
  };
}

export class MemoryCallRecordStore implements CallRecordStore {
  private readonly records = new Map<string, CallRecord>();

  async start(record: CallRecordStart): Promise<void> {
    if (this.records.has(record.attemptId)) return;
    this.records.set(record.attemptId, {
      ...record, requestId: null, providerCallId: null, status: "placing", outcomeKind: null, outcomeSummary: null, offeredTime: null,
      confirmedTime: null, partySize: null, transcript: [], error: null, answeredAt: null, endedAt: null,
    });
    if (this.records.size > 2000) this.records.delete(this.records.keys().next().value!);
  }

  async placed(attemptId: string, providerCallId: string): Promise<void> {
    const record = this.records.get(attemptId);
    if (record && record.status === "placing") this.records.set(attemptId, { ...record, providerCallId, status: "ringing" });
  }

  async failedToPlace(attemptId: string, error: string, at: string): Promise<void> {
    const record = this.records.get(attemptId);
    if (record && OPEN.includes(record.status)) this.records.set(attemptId, { ...record, status: "failed_to_place", error, endedAt: at });
  }

  async finish(result: CallRecordFinish): Promise<void> {
    const record = this.records.get(result.attemptId);
    if (record && acceptsFinish(record, result)) this.records.set(result.attemptId, applyFinish(record, result));
  }

  async get(attemptId: string): Promise<CallRecord | null> {
    return this.records.get(attemptId) ?? null;
  }

  async list(filter: CallRecordFilter): Promise<CallRecord[]> {
    return [...this.records.values()].filter((record) => matches(record, filter)).sort((a, b) => b.placedAt.localeCompare(a.placedAt)).slice(0, filter.limit);
  }

  async stats(since: string): Promise<CallStats> {
    return summarize([...this.records.values()].filter((record) => record.placedAt >= since));
  }

  async purge(now: string): Promise<number> {
    let removed = 0;
    for (const [id, record] of this.records) {
      if (record.expiresAt <= now) {
        this.records.delete(id);
        removed += 1;
      }
    }
    return removed;
  }
}
