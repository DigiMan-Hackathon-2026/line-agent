// PostgreSQL storage for the admin call log (migration 0011). finish() locks
// the row and applies the same rules as the memory store.
import type { CallOutcomeKind } from "../../line-agent/types";
import type { TranscriptTurn } from "../../line-agent/outcome";
import { acceptsFinish, applyFinish, FAILED_STATUSES, type CallRecordStore } from "./store";
import type { CallRecord, CallRecordFilter, CallRecordFinish, CallRecordStart, CallRecordStatus, CallStats, Carrier } from "./types";

type QueryResult<T> = { rows: T[]; rowCount: number | null };
type Queryable = { query<T = Record<string, unknown>>(text: string, values?: unknown[]): Promise<QueryResult<T>> };
type Connectable = Queryable & { connect(): Promise<Queryable & { release(): void }> };

type Row = {
  attempt_id: string; request_id: string | null; phone_ref: string; target_name: string; phone_masked: string | null; carrier: string;
  provider_call_id: string | null; status: string; outcome_kind: string | null; outcome_summary: string | null; offered_time: string | null;
  confirmed_time: string | null; party_size: number | null; transcript: TranscriptTurn[]; error: string | null; placed_at: Date;
  answered_at: Date | null; ended_at: Date | null; expires_at: Date;
};

const COLUMNS =
  "attempt_id, request_id, phone_ref, target_name, phone_masked, carrier, provider_call_id, status, outcome_kind, outcome_summary, offered_time, " +
  "confirmed_time, party_size, transcript, error, placed_at, answered_at, ended_at, expires_at";

function toRecord(row: Row): CallRecord {
  return {
    attemptId: row.attempt_id, requestId: row.request_id, phoneRef: row.phone_ref, targetName: row.target_name, phoneMasked: row.phone_masked,
    carrier: row.carrier as Carrier, providerCallId: row.provider_call_id, status: row.status as CallRecordStatus,
    outcomeKind: row.outcome_kind as CallOutcomeKind | null, outcomeSummary: row.outcome_summary, offeredTime: row.offered_time,
    confirmedTime: row.confirmed_time, partySize: row.party_size, transcript: Array.isArray(row.transcript) ? row.transcript : [], error: row.error,
    placedAt: row.placed_at.toISOString(), answeredAt: row.answered_at?.toISOString() ?? null, endedAt: row.ended_at?.toISOString() ?? null,
    expiresAt: row.expires_at.toISOString(),
  };
}

export class PostgresCallRecordStore implements CallRecordStore {
  /** Pass a pg Pool to get a transaction per finish; a Client runs statements as given (tests wrap them in their own transaction). */
  constructor(private readonly db: Queryable | Connectable, private readonly options: { pool: boolean } = { pool: false }) {}

  async start(record: CallRecordStart): Promise<void> {
    await this.db.query(
      `insert into admin_call_records (attempt_id, phone_ref, target_name, phone_masked, carrier, status, placed_at, expires_at)
       values ($1, $2, $3, $4, $5, 'placing', $6, $7) on conflict (attempt_id) do nothing`,
      [record.attemptId, record.phoneRef, record.targetName, record.phoneMasked, record.carrier, record.placedAt, record.expiresAt],
    );
  }

  async placed(attemptId: string, providerCallId: string): Promise<void> {
    await this.db.query("update admin_call_records set provider_call_id = $2, status = 'ringing' where attempt_id = $1 and status = 'placing'", [attemptId, providerCallId]);
  }

  async failedToPlace(attemptId: string, error: string, at: string): Promise<void> {
    await this.db.query(
      "update admin_call_records set status = 'failed_to_place', error = $2, ended_at = $3 where attempt_id = $1 and status in ('placing', 'ringing')",
      [attemptId, error, at],
    );
  }

  async finish(result: CallRecordFinish): Promise<void> {
    await this.transaction(async (db) => {
      const current = await db.query<Row>(`select ${COLUMNS} from admin_call_records where attempt_id = $1 for update`, [result.attemptId]);
      if (!current.rows[0]) return;
      const record = toRecord(current.rows[0]);
      if (!acceptsFinish(record, result)) return;
      const next = applyFinish(record, result);
      await db.query(
        `update admin_call_records set request_id = $2, status = $3, outcome_kind = $4, outcome_summary = $5, offered_time = $6, confirmed_time = $7,
           party_size = $8, transcript = $9::jsonb, answered_at = $10, ended_at = $11 where attempt_id = $1`,
        [
          next.attemptId, next.requestId, next.status, next.outcomeKind, next.outcomeSummary, next.offeredTime, next.confirmedTime, next.partySize,
          JSON.stringify(next.transcript), next.answeredAt, next.endedAt,
        ],
      );
    });
  }

  async get(attemptId: string): Promise<CallRecord | null> {
    const result = await this.db.query<Row>(`select ${COLUMNS} from admin_call_records where attempt_id = $1`, [attemptId]);
    return result.rows[0] ? toRecord(result.rows[0]) : null;
  }

  async list(filter: CallRecordFilter): Promise<CallRecord[]> {
    const where: string[] = [];
    const values: unknown[] = [];
    if (filter.phoneRef) {
      values.push(filter.phoneRef);
      where.push(`phone_ref = $${values.length}`);
    }
    if (filter.outcome === "failed") {
      values.push(FAILED_STATUSES);
      where.push(`status = any($${values.length}::text[])`);
    } else if (filter.outcome) {
      values.push(filter.outcome);
      where.push(`outcome_kind = $${values.length}`);
    }
    values.push(filter.limit);
    const result = await this.db.query<Row>(
      `select ${COLUMNS} from admin_call_records ${where.length ? `where ${where.join(" and ")}` : ""} order by placed_at desc limit $${values.length}`,
      values,
    );
    return result.rows.map(toRecord);
  }

  async stats(since: string): Promise<CallStats> {
    const result = await this.db.query<{ total: string; connected: string; confirmed: string; failed: string }>(
      `select count(*) as total,
              count(*) filter (where answered_at is not null or transcript @> '[{"speaker":"shop"}]'::jsonb) as connected,
              count(*) filter (where outcome_kind = 'confirmed') as confirmed,
              count(*) filter (where status = any($2::text[])) as failed
         from admin_call_records where placed_at >= $1`,
      [since, FAILED_STATUSES],
    );
    const row = result.rows[0];
    return { total: Number(row?.total ?? 0), connected: Number(row?.connected ?? 0), confirmed: Number(row?.confirmed ?? 0), failed: Number(row?.failed ?? 0) };
  }

  async purge(now: string): Promise<number> {
    const result = await this.db.query("delete from admin_call_records where expires_at <= $1", [now]);
    return result.rowCount ?? 0;
  }

  private async transaction(work: (db: Queryable) => Promise<void>): Promise<void> {
    if (!this.options.pool) return work(this.db);
    const client = await (this.db as Connectable).connect();
    try {
      await client.query("begin");
      await work(client);
      await client.query("commit");
    } catch (error) {
      await client.query("rollback").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
}
