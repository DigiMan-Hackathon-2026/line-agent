// JSON-lines webhook log for device verification (verify-bot): one line per
// event with what the user sent and what the bot replied. Never the user id.
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { LineGateway } from "./client";
import type { LineEvent, LineMessage } from "./types";

export type EventLogEntry = {
  receivedAt: string;
  type: LineEvent["type"];
  text?: string;
  postbackData?: string;
  reply?: string;
  error?: string;
  skipped?: string;
};

type EventHandler = { handleEvent(event: LineEvent): Promise<void> };
type Sent = { reply?: string; error?: string };

const messageText = (message: LineMessage) => (message.type === "text" ? message.text : message.altText);
const errorText = (error: unknown) => (error instanceof Error ? error.message : "unknown");

/** Gives the handler a gateway that remembers each reply, and logs every event once it is handled. */
export function withEventLog(
  line: LineGateway,
  makeHandler: (line: LineGateway) => EventHandler,
  append: (entry: EventLogEntry) => void,
  now: () => string = () => new Date().toISOString(),
): EventHandler {
  const sent = new Map<string, Sent>();
  const recording: LineGateway = {
    push: (to, messages, retryKey) => line.push(to, messages, retryKey),
    showLoading: line.showLoading && ((userId, seconds) => line.showLoading!(userId, seconds)),
    async reply(replyToken, messages) {
      try {
        await line.reply(replyToken, messages);
        sent.set(replyToken, { reply: messages.slice(0, 5).map(messageText).join("\n\n") });
      } catch (error) {
        sent.set(replyToken, { error: errorText(error) });
        throw error;
      }
    },
  };
  const handler = makeHandler(recording);
  return {
    async handleEvent(event) {
      const receivedAt = now();
      const replyToken = "replyToken" in event ? event.replyToken : "";
      let thrown: unknown;
      try {
        await handler.handleEvent(event);
      } catch (error) {
        thrown = error;
        throw error;
      } finally {
        const result = sent.get(replyToken) ?? (thrown === undefined ? {} : { error: errorText(thrown) });
        sent.delete(replyToken);
        append({
          receivedAt,
          type: event.type,
          ...(event.type === "message" && event.message.type === "text" ? { text: event.message.text } : {}),
          ...(event.type === "postback" ? { postbackData: event.postback.data } : {}),
          ...result,
          ...(result.reply === undefined && result.error === undefined ? { skipped: "no reply" } : {}),
        });
      }
    },
  };
}

export function appendJsonLine(path: string): (entry: EventLogEntry) => void {
  return (entry) => {
    mkdirSync(dirname(path), { recursive: true });
    appendFileSync(path, `${JSON.stringify(entry)}\n`, "utf8");
  };
}
