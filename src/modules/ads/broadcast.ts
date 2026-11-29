// Daily sponsored broadcast to every friend of the channel. Broadcasts count
// against the monthly quota, so each send carries a retry key that LINE
// remembers for 24 hours: a retried or restarted send never goes out twice.
import { createHash } from "node:crypto";
import type { LineGateway } from "../line-agent/line/client";
import { activeSponsors, recommendMessage, type Sponsor } from "./recommend";

export type BroadcastTime = { hour: number; minute: number };
type Send = (retryKey: string) => Promise<void>;

const WINDOW_MINUTES = 5;
const KST_OFFSET_MS = 9 * 3_600_000;

/** `ANSIM_AD_BROADCAST_AT`: unset = 12:00 (UTC+9), "HH:MM" = that time, "off" = no daily broadcast. */
export function parseBroadcastTime(value: string | undefined): BroadcastTime | null {
  const text = value?.trim() || "12:00";
  if (text === "off") return null;
  const [, hour, minute] = /^([01]\d|2[0-3]):([0-5]\d)$/u.exec(text) ?? [];
  if (!hour || !minute) throw new Error("ANSIM_AD_BROADCAST_AT must be HH:MM or off");
  return { hour: Number(hour), minute: Number(minute) };
}

/** A UUID derived from the seed: the same send always gets the same LINE retry key. */
export function retryKeyFor(seed: string): string {
  const hex = createHash("sha256").update(seed).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** Sends the sponsored card to every friend. Throws when no contract is active or the gateway cannot broadcast. */
export function adBroadcaster(options: { line: LineGateway; sponsors: () => Promise<Sponsor[]>; clock: () => string; flex: boolean }): Send {
  return async (retryKey) => {
    const sponsors = activeSponsors(await options.sponsors(), options.clock());
    if (!sponsors.length) throw new Error("No active sponsor to broadcast");
    if (!options.line.broadcast) throw new Error("This LINE gateway cannot broadcast");
    await options.line.broadcast([recommendMessage(sponsors, options.flex)], retryKey);
  };
}

/** Call `tick` every minute or so. It sends once per day, only in the first five minutes after `at` (UTC+9). */
/** A failed send is reported and tried again on the next tick inside the window, with the same key. */
export function dailyAdBroadcast(at: BroadcastTime, send: Send, onError: (error: unknown) => void = () => undefined) {
  let sentDay: string | null = null;
  return {
    async tick(now: string) {
      const local = new Date(Date.parse(now) + KST_OFFSET_MS);
      const day = local.toISOString().slice(0, 10);
      const minutesLate = local.getUTCHours() * 60 + local.getUTCMinutes() - (at.hour * 60 + at.minute);
      if (sentDay === day || minutesLate < 0 || minutesLate >= WINDOW_MINUTES) return;
      try {
        await send(retryKeyFor(`ansim-ad-broadcast:${day}`));
        sentDay = day;
      } catch (error) {
        onError(error);
      }
    },
  };
}
