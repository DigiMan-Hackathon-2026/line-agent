// The call list as the caller sees it. The agent and the KAT placer ask
// synchronously, so the list is held in memory: reloaded at start, after every
// admin write in this process, and every 30 s for edits made in other tasks.
import type { CallTargetStore } from "./store";

/** callable: dial this number; blocked: the admin list knows the ref and says no; null: not on the admin list. */
export type PhoneDecision = { state: "callable"; phone: string } | { state: "blocked" } | null;

export class PhoneBook {
  private entries = new Map<string, PhoneDecision & object>();
  private loaded = false;
  private failing = false;
  private refreshVersion = 0;

  constructor(
    private readonly store: CallTargetStore,
    private readonly onError: (error: unknown) => void = () => undefined,
  ) {}

  lookup(phoneRef: string): PhoneDecision {
    if (!this.loaded || this.failing) return { state: "blocked" };
    return this.entries.get(phoneRef) ?? null;
  }

  async refresh(): Promise<void> {
    const version = ++this.refreshVersion;
    try {
      const targets = await this.store.list();
      if (version !== this.refreshVersion) return;
      this.entries = new Map(targets.map((target) => [target.phoneRef, target.callable && target.consent === "consented" ? { state: "callable", phone: target.phone } : { state: "blocked" }]));
      this.loaded = true;
      this.failing = false;
    } catch (error) {
      if (version !== this.refreshVersion) return;
      // Report once per outage, not every 30 s (e.g. a database without migration 0010).
      if (!this.failing) this.onError(error);
      this.failing = true;
    }
  }

  /** Reloads now and then every intervalMs; the timer does not keep the process alive. */
  start(intervalMs = 30_000): void {
    void this.refresh();
    setInterval(() => void this.refresh(), intervalMs).unref();
  }
}

/**
 * Combines the admin list with the env allowlist (LINE_AGENT_PHONE_ALLOWLIST).
 * The admin list wins: a ref it marks blocked is never dialled even when the env
 * still lists it, so an operator can stop calls to a number without a redeploy.
 */
export function resolvePhone(book: PhoneBook, envAllowlist: Readonly<Record<string, string>>, phoneRef: string): string | null {
  const decision = book.lookup(phoneRef);
  if (decision) return decision.state === "callable" ? decision.phone : null;
  return envAllowlist[phoneRef] ?? null;
}
