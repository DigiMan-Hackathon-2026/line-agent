// Per-user conversation state for the Ansim LINE agent (which photo the user is
// about to send, the drug choices on screen, the clinic branches offered). It
// used to live in one process's memory; with several workers reading the event
// queue, the next event of a user may land on another worker, so the state is
// kept here instead. Values are plain JSON and expire on their own.
import { createHmac } from "node:crypto";

// liff_photo is keyed by its random URL token instead of a user id (see liff-photo.server.ts).
export type UserStateKind = "photo" | "clinic_offer" | "liff_photo";

export interface UserStateStore {
  get<T>(kind: UserStateKind, user: string, nowMs: number): Promise<T | null>;
  set(kind: UserStateKind, user: string, value: unknown, expiresAtMs: number): Promise<void>;
  delete(kind: UserStateKind, user: string): Promise<void>;
}

/** One process only (tests, local runs). Keeps at most 512 users per kind, like before. */
export class MemoryUserStateStore implements UserStateStore {
  private readonly values = new Map<string, { json: string; expiresAt: number }>();

  async get<T>(kind: UserStateKind, user: string, nowMs: number): Promise<T | null> {
    const entry = this.values.get(`${kind}:${user}`);
    if (!entry) return null;
    if (entry.expiresAt <= nowMs) {
      this.values.delete(`${kind}:${user}`);
      return null;
    }
    return JSON.parse(entry.json) as T;
  }

  async set(kind: UserStateKind, user: string, value: unknown, expiresAtMs: number): Promise<void> {
    const key = `${kind}:${user}`;
    this.values.delete(key);
    this.values.set(key, { json: JSON.stringify(value), expiresAt: expiresAtMs });
    const sameKind = [...this.values.keys()].filter((existing) => existing.startsWith(`${kind}:`));
    if (sameKind.length > 512) this.values.delete(sameKind[0]!);
  }

  async delete(kind: UserStateKind, user: string): Promise<void> {
    this.values.delete(`${kind}:${user}`);
  }
}

type Queryable = { query<T = Record<string, unknown>>(text: string, values?: unknown[]): Promise<{ rows: T[]; rowCount: number | null }> };

/** Shared by every worker (migration 0014). LINE user ids are stored only as a keyed hash. */
export class PostgresUserStateStore implements UserStateStore {
  constructor(private readonly db: Queryable, private readonly keySecret: string) {}

  private key(user: string): string {
    return createHmac("sha256", this.keySecret).update(`ansim-user:${user}`).digest("base64url").slice(0, 43);
  }

  async get<T>(kind: UserStateKind, user: string, nowMs: number): Promise<T | null> {
    const result = await this.db.query<{ value: T }>(
      "select value from ansim_user_state where user_key = $1 and kind = $2 and expires_at > $3",
      [this.key(user), kind, new Date(nowMs).toISOString()],
    );
    return result.rows[0]?.value ?? null;
  }

  async set(kind: UserStateKind, user: string, value: unknown, expiresAtMs: number): Promise<void> {
    await this.db.query(
      `insert into ansim_user_state (user_key, kind, value, expires_at, updated_at) values ($1, $2, $3::jsonb, $4, now())
       on conflict (user_key, kind) do update set value = excluded.value, expires_at = excluded.expires_at, updated_at = now()`,
      [this.key(user), kind, JSON.stringify(value), new Date(expiresAtMs).toISOString()],
    );
  }

  async delete(kind: UserStateKind, user: string): Promise<void> {
    await this.db.query("delete from ansim_user_state where user_key = $1 and kind = $2", [this.key(user), kind]);
  }

  async purgeExpired(nowMs: number): Promise<number> {
    const result = await this.db.query("delete from ansim_user_state where expires_at <= $1", [new Date(nowMs).toISOString()]);
    return result.rowCount ?? 0;
  }
}
