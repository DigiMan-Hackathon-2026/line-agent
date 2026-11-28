// Operator switches. For now one: "ai_calls", the emergency stop for every AI
// phone call. Storage is append-only (the latest row is the state), so the
// history of who stopped calls and why is never lost. No row means on.

export const SWITCH_KEYS = ["ai_calls"] as const;
export type SwitchKey = (typeof SWITCH_KEYS)[number];

export type SwitchEvent = { id: number; key: SwitchKey; enabled: boolean; reason: string | null; at: string };

export interface SwitchStore {
  /** The latest event for the key, or null if it was never switched. */
  current(key: SwitchKey): Promise<SwitchEvent | null>;
  record(key: SwitchKey, enabled: boolean, reason: string | null, at: string): Promise<SwitchEvent>;
  history(key: SwitchKey, limit: number): Promise<SwitchEvent[]>;
}

export class MemorySwitchStore implements SwitchStore {
  private readonly events: SwitchEvent[] = [];

  async current(key: SwitchKey): Promise<SwitchEvent | null> {
    return this.events.findLast((event) => event.key === key) ?? null;
  }

  async record(key: SwitchKey, enabled: boolean, reason: string | null, at: string): Promise<SwitchEvent> {
    const event = { id: this.events.length + 1, key, enabled, reason, at };
    this.events.push(event);
    return event;
  }

  async history(key: SwitchKey, limit: number): Promise<SwitchEvent[]> {
    return this.events.filter((event) => event.key === key).slice(-limit).reverse();
  }
}

type QueryResult<T> = { rows: T[] };
type Queryable = { query<T = Record<string, unknown>>(text: string, values?: unknown[]): Promise<QueryResult<T>> };
type Row = { id: string; key: SwitchKey; enabled: boolean; reason: string | null; at: Date };

const toEvent = (row: Row): SwitchEvent => ({ id: Number(row.id), key: row.key, enabled: row.enabled, reason: row.reason, at: row.at.toISOString() });

export class PostgresSwitchStore implements SwitchStore {
  constructor(private readonly db: Queryable) {}

  async current(key: SwitchKey): Promise<SwitchEvent | null> {
    const result = await this.db.query<Row>("select id, key, enabled, reason, at from admin_switch_events where key = $1 order by at desc, id desc limit 1", [key]);
    return result.rows[0] ? toEvent(result.rows[0]) : null;
  }

  async record(key: SwitchKey, enabled: boolean, reason: string | null, at: string): Promise<SwitchEvent> {
    const result = await this.db.query<Row>(
      "insert into admin_switch_events (key, enabled, reason, at) values ($1, $2, $3, $4) returning id, key, enabled, reason, at",
      [key, enabled, reason, at],
    );
    return toEvent(result.rows[0]!);
  }

  async history(key: SwitchKey, limit: number): Promise<SwitchEvent[]> {
    const result = await this.db.query<Row>("select id, key, enabled, reason, at from admin_switch_events where key = $1 order by at desc, id desc limit $2", [key, limit]);
    return result.rows.map(toEvent);
  }
}

/**
 * The AI call switch as the caller sees it. `stopped` is a cached, synchronous
 * answer for deciding whether to offer calls (reloaded every 10 s and after a
 * write here). `stoppedNow()` asks the store right before a call is dialled, so
 * a stop made in another task takes effect at once; if the store cannot answer
 * it falls back to the last known state.
 */
export class CallSwitch {
  private stoppedCache = false;
  private failing = false;

  constructor(
    private readonly store: SwitchStore,
    private readonly onError: (error: unknown) => void = () => undefined,
  ) {}

  get stopped(): boolean {
    return this.stoppedCache;
  }

  async stoppedNow(): Promise<boolean> {
    await this.refresh();
    return this.stoppedCache;
  }

  async refresh(): Promise<void> {
    try {
      const event = await this.store.current("ai_calls");
      this.stoppedCache = event !== null && !event.enabled;
      this.failing = false;
    } catch (error) {
      if (!this.failing) this.onError(error);
      this.failing = true;
    }
  }

  start(intervalMs = 10_000): void {
    void this.refresh();
    setInterval(() => void this.refresh(), intervalMs).unref();
  }
}

export const CALLS_STOPPED_MESSAGE = "관리자 화면에서 AI 전화를 꺼 두었습니다";
