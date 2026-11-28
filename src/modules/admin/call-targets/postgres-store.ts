// PostgreSQL storage for the KAT call list (migration 0010). Each write and its
// change-log row commit together; revision is compare-and-set.
import { applyInput, describeChange, type CallTargetStore, type WriteResult } from "./store";
import type { CallTarget, CallTargetChange, CallTargetInput, ConsentState, TargetKind } from "./types";

type QueryResult<T> = { rows: T[]; rowCount: number | null };
type Queryable = { query<T = Record<string, unknown>>(text: string, values?: unknown[]): Promise<QueryResult<T>> };
type Connectable = Queryable & { connect(): Promise<Queryable & { release(): void }> };

type Row = {
  id: string; phone_ref: string; kind: string; name_ko: string; name_ja: string | null; clinic_ref: string | null; phone: string;
  consent: string; consent_note: string | null; consented_at: Date | null; callable: boolean; note: string | null; revision: number;
  created_at: Date; updated_at: Date;
};

const COLUMNS = "id, phone_ref, kind, name_ko, name_ja, clinic_ref, phone, consent, consent_note, consented_at, callable, note, revision, created_at, updated_at";
const UNIQUE_VIOLATION = "23505";

function toTarget(row: Row): CallTarget {
  return {
    id: row.id, phoneRef: row.phone_ref, kind: row.kind as TargetKind, nameKo: row.name_ko, nameJa: row.name_ja, clinicRef: row.clinic_ref,
    phone: row.phone, consent: row.consent as ConsentState, consentNote: row.consent_note, consentedAt: row.consented_at?.toISOString() ?? null,
    callable: row.callable, note: row.note, revision: row.revision, createdAt: row.created_at.toISOString(), updatedAt: row.updated_at.toISOString(),
  };
}

function values(target: CallTarget): unknown[] {
  return [
    target.id, target.phoneRef, target.kind, target.nameKo, target.nameJa, target.clinicRef, target.phone, target.consent, target.consentNote,
    target.consentedAt, target.callable, target.note, target.revision, target.createdAt, target.updatedAt,
  ];
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: string }).code === UNIQUE_VIOLATION;
}

export class PostgresCallTargetStore implements CallTargetStore {
  /** Pass a pg Pool to get a transaction per write; a Client runs statements as given (tests wrap them in their own transaction). */
  constructor(private readonly db: Queryable | Connectable, private readonly options: { pool: boolean } = { pool: false }) {}

  async list(): Promise<CallTarget[]> {
    const result = await this.db.query<Row>(`select ${COLUMNS} from admin_call_targets order by kind, name_ko`);
    return result.rows.map(toTarget);
  }

  async get(id: string): Promise<CallTarget | null> {
    const result = await this.db.query<Row>(`select ${COLUMNS} from admin_call_targets where id = $1`, [id]);
    return result.rows[0] ? toTarget(result.rows[0]) : null;
  }

  async create(id: string, input: CallTargetInput, now: string): Promise<WriteResult> {
    const target = applyInput(null, id, input, now);
    try {
      await this.transaction(async (db) => {
        await db.query(`insert into admin_call_targets (${COLUMNS}) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`, values(target));
        await this.record(db, target.id, target.phoneRef, "create", describeChange(null, target), now);
      });
    } catch (error) {
      if (isUniqueViolation(error)) return { ok: false, reason: "duplicate_ref" };
      throw error;
    }
    return { ok: true, target };
  }

  async update(id: string, input: CallTargetInput, expectedRevision: number, now: string): Promise<WriteResult> {
    try {
      return await this.transaction(async (db): Promise<WriteResult> => {
        const current = await db.query<Row>(`select ${COLUMNS} from admin_call_targets where id = $1 for update`, [id]);
        if (!current.rows[0]) return { ok: false, reason: "not_found" };
        const previous = toTarget(current.rows[0]);
        if (previous.revision !== expectedRevision) return { ok: false, reason: "conflict" };
        const target = applyInput(previous, id, input, now);
        await db.query(
          `update admin_call_targets set phone_ref = $2, kind = $3, name_ko = $4, name_ja = $5, clinic_ref = $6, phone = $7, consent = $8,
             consent_note = $9, consented_at = $10, callable = $11, note = $12, revision = $13, updated_at = $14 where id = $1 and revision = $15`,
          [
            id, target.phoneRef, target.kind, target.nameKo, target.nameJa, target.clinicRef, target.phone, target.consent, target.consentNote,
            target.consentedAt, target.callable, target.note, target.revision, target.updatedAt, expectedRevision,
          ],
        );
        await this.record(db, id, target.phoneRef, "update", describeChange(previous, target), now);
        return { ok: true, target };
      });
    } catch (error) {
      if (isUniqueViolation(error)) return { ok: false, reason: "duplicate_ref" };
      throw error;
    }
  }

  async remove(id: string, expectedRevision: number, now: string): Promise<{ ok: boolean }> {
    return this.transaction(async (db) => {
      const deleted = await db.query<Row>(`delete from admin_call_targets where id = $1 and revision = $2 returning ${COLUMNS}`, [id, expectedRevision]);
      if (!deleted.rows[0]) return { ok: false };
      const previous = toTarget(deleted.rows[0]);
      await this.record(db, id, previous.phoneRef, "delete", describeChange(previous, null), now);
      return { ok: true };
    });
  }

  async changes(limit: number): Promise<CallTargetChange[]> {
    const result = await this.db.query<{ id: string; target_id: string; phone_ref: string; action: CallTargetChange["action"]; summary: string; at: Date }>(
      "select id, target_id, phone_ref, action, summary, at from admin_call_target_changes order by at desc, id desc limit $1",
      [limit],
    );
    return result.rows.map((row) => ({ id: Number(row.id), targetId: row.target_id, phoneRef: row.phone_ref, action: row.action, summary: row.summary, at: row.at.toISOString() }));
  }

  private async record(db: Queryable, targetId: string, phoneRef: string, action: CallTargetChange["action"], summary: string, at: string): Promise<void> {
    await db.query("insert into admin_call_target_changes (target_id, phone_ref, action, summary, at) values ($1, $2, $3, $4, $5)", [targetId, phoneRef, action, summary, at]);
  }

  private async transaction<T>(work: (db: Queryable) => Promise<T>): Promise<T> {
    if (!this.options.pool) return work(this.db);
    const client = await (this.db as Connectable).connect();
    try {
      await client.query("begin");
      const result = await work(client);
      await client.query("commit");
      return result;
    } catch (error) {
      await client.query("rollback").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
}
