// Keeps answers from disappearing when a photo takes long or the event waited in
// the queue. A reply token only works for a short while after the event, so:
// within the window we reply (free); past it, or when LINE refuses the token
// (400), the same messages go out as a push to that chat with a retry key, so a
// retried push is not delivered twice. Other failures are not turned into a
// push, because the reply may have been delivered after all.
import { createHash } from "node:crypto";
import type { LineGateway } from "./client";
import type { LineEvent, LineMessage } from "./types";

/** LINE does not promise how long a token lives; past this age a push is used instead. */
export const REPLY_WINDOW_MS = 50_000;

type Origin = { to: string; at: number; eventId: string; replied: boolean; pushes: number };

export class ReplyFallbackGateway implements LineGateway {
  private readonly origins = new Map<string, Origin>();

  constructor(
    private readonly inner: LineGateway,
    private readonly now: () => number = Date.now,
    private readonly onPush: (reason: "expired" | "refused") => void = () => undefined,
  ) {}

  /** Call before handling an event so its reply token can be traced back to the chat. */
  remember(event: LineEvent): void {
    if (!("replyToken" in event) || !event.replyToken) return;
    const source = event.source;
    const to = source.type === "group" ? source.groupId : source.type === "room" ? source.roomId : source.userId;
    if (!to) return;
    this.origins.set(event.replyToken, { to, at: event.timestamp, eventId: event.webhookEventId, replied: false, pushes: 0 });
    if (this.origins.size > 2000) this.origins.delete(this.origins.keys().next().value!);
  }

  forget(event: LineEvent): void {
    if ("replyToken" in event && event.replyToken) this.origins.delete(event.replyToken);
  }

  async reply(replyToken: string, messages: LineMessage[]): Promise<void> {
    const origin = this.origins.get(replyToken);
    if (!origin) return this.inner.reply(replyToken, messages);
    // A token works once: a second answer for the same event goes out as a push.
    if (origin.replied || this.now() - origin.at > REPLY_WINDOW_MS) return this.pushFor(origin, messages, "expired");
    origin.replied = true;
    try {
      await this.inner.reply(replyToken, messages);
    } catch (error) {
      if (!(error instanceof Error) || !/\(400\)/.test(error.message)) throw error;
      await this.pushFor(origin, messages, "refused");
    }
  }

  push(to: string, messages: LineMessage[], retryKey?: string): Promise<void> {
    return this.inner.push(to, messages, retryKey);
  }

  showLoading(userId: string, seconds: number): Promise<void> {
    return this.inner.showLoading?.(userId, seconds) ?? Promise.resolve();
  }

  private async pushFor(origin: Origin, messages: LineMessage[], reason: "expired" | "refused"): Promise<void> {
    this.onPush(reason);
    // Five messages per retried push; LINE keeps the retry key for 24 hours.
    for (let index = 0; index < messages.length; index += 5) {
      await this.inner.push(origin.to, messages.slice(index, index + 5), retryKeyFor(origin.eventId, origin.pushes++));
    }
  }
}

/** A stable UUID-shaped key per event and batch, as X-Line-Retry-Key requires. */
export function retryKeyFor(eventId: string, batch: number): string {
  const hex = createHash("sha256").update(`${eventId}:${batch}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
