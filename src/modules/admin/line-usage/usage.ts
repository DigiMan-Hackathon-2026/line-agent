// LINE message usage for the admin dashboard. Everything here is a GET on the
// Messaging API, which sends nothing and costs no quota. Replies are free;
// push, multicast and broadcast count toward the monthly limit, which resets on
// the 1st (Japan/Korea time, UTC+9).

const API = "https://api.line.me/v2/bot";
const KST_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export type DeliveryKind = "reply" | "push" | "multicast" | "broadcast";
export const DELIVERY_KINDS: readonly DeliveryKind[] = ["reply", "push", "multicast", "broadcast"];

export type DayUsage = { date: string; counts: Record<DeliveryKind, number | null>; ready: boolean };
export type Followers = { followers: number | null; targetedReaches: number | null; blocks: number | null; date: string };

export type LineUsage = {
  /** null: unlimited ("none") or not readable. */
  limit: number | null;
  limitType: "limited" | "none" | null;
  used: number | null;
  /** Rough month-end total if the pace so far continues. */
  projected: number | null;
  resetsOn: string;
  days: DayUsage[];
  followers: Followers | null;
  errors: string[];
  fetchedAt: string;
};

type Fetcher = typeof fetch;

/** "20261128" for the Korea/Japan calendar day of an instant. */
export function lineDate(instantMs: number): string {
  return new Date(instantMs + KST_MS).toISOString().slice(0, 10).replace(/-/g, "");
}

/** Month progress in UTC+9: days elapsed (incl. today), days in month, and the next 1st as "YYYY-MM-DD". */
export function monthInKst(nowMs: number): { elapsedDays: number; daysInMonth: number; resetsOn: string } {
  const local = new Date(nowMs + KST_MS);
  const year = local.getUTCFullYear();
  const month = local.getUTCMonth();
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const next = new Date(Date.UTC(year, month + 1, 1));
  return { elapsedDays: local.getUTCDate(), daysInMonth, resetsOn: next.toISOString().slice(0, 10) };
}

export function project(used: number | null, nowMs: number): number | null {
  if (used === null) return null;
  const { elapsedDays, daysInMonth } = monthInKst(nowMs);
  return Math.round((used / Math.max(1, elapsedDays)) * daysInMonth);
}

const number = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null);

/** Past days that LINE reported as ready never change, so they are kept for the life of the process. */
const readyDays = new Map<string, DayUsage>();
let recent: { key: string; at: number; usage: LineUsage } | null = null;

export function clearLineUsageCache(): void {
  readyDays.clear();
  recent = null;
}

export async function readLineUsage(token: string, options: { nowMs?: number; fetcher?: Fetcher; days?: number; cacheMs?: number } = {}): Promise<LineUsage> {
  const nowMs = options.nowMs ?? Date.now();
  const fetcher = options.fetcher ?? fetch;
  const dayCount = options.days ?? 7;
  const cacheKey = `${token.slice(-6)}:${dayCount}`;
  if (recent && recent.key === cacheKey && nowMs - recent.at < (options.cacheMs ?? 60_000)) return recent.usage;

  const errors: string[] = [];
  const get = async (path: string): Promise<Record<string, unknown> | null> => {
    try {
      const response = await fetcher(`${API}${path}`, { headers: { authorization: `Bearer ${token}` }, redirect: "error", signal: AbortSignal.timeout(5_000), cache: "no-store" });
      if (!response.ok) {
        errors.push(`${path.split("?")[0]} HTTP ${response.status}`);
        return null;
      }
      const body: unknown = await response.json();
      return typeof body === "object" && body !== null ? (body as Record<string, unknown>) : null;
    } catch {
      errors.push(`${path.split("?")[0]} 응답 없음`);
      return null;
    }
  };

  // Completed days only: LINE has no numbers for today yet.
  const dates = Array.from({ length: dayCount }, (_, index) => lineDate(nowMs - (index + 1) * DAY_MS));
  const day = async (date: string): Promise<DayUsage> => {
    const cached = readyDays.get(date);
    if (cached) return cached;
    const results = await Promise.all(DELIVERY_KINDS.map((kind) => get(`/message/delivery/${kind}?date=${date}`)));
    const ready = results.every((result) => result?.status === "ready");
    const counts = Object.fromEntries(DELIVERY_KINDS.map((kind, index) => [kind, results[index]?.status === "ready" ? (number(results[index]?.success) ?? 0) : null])) as Record<DeliveryKind, number | null>;
    const usage = { date, counts, ready };
    if (ready) readyDays.set(date, usage);
    return usage;
  };

  const [quota, consumption, days, insight] = await Promise.all([
    get("/message/quota"),
    get("/message/quota/consumption"),
    Promise.all(dates.map(day)),
    get(`/insight/followers?date=${dates[0]}`),
  ]);

  const limitType = quota?.type === "limited" || quota?.type === "none" ? quota.type : null;
  const used = number(consumption?.totalUsage);
  const usage: LineUsage = {
    limit: limitType === "limited" ? number(quota?.value) : null,
    limitType,
    used,
    projected: project(used, nowMs),
    resetsOn: monthInKst(nowMs).resetsOn,
    days,
    // Follower insight exists only for some account types; a refusal just hides it.
    followers: insight?.status === "ready" ? { followers: number(insight.followers), targetedReaches: number(insight.targetedReaches), blocks: number(insight.blocks), date: dates[0]! } : null,
    errors: errors.filter((error) => !error.startsWith("/insight")),
    fetchedAt: new Date(nowMs).toISOString(),
  };
  recent = { key: cacheKey, at: nowMs, usage };
  return usage;
}
