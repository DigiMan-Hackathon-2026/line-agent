// A signed webhook body shaped like LINE's, for exercising the webhook route
// without the LINE app (verify-bot Drive ②). Its reply token is fake, so the
// bot's reply call fails with 400 by design.
import { randomUUID } from "node:crypto";
import { lineSignature } from "./signature";

export type FakeInput = { text: string } | { postback: string };

export function signedFakeWebhook(input: FakeInput, channelSecret: string, now = Date.now()): { body: string; signature: string } {
  const common = {
    webhookEventId: `fake-${randomUUID()}`,
    timestamp: now,
    replyToken: randomUUID().replace(/-/g, ""),
    mode: "active",
    source: { type: "user", userId: "Ufake000000000000000000000000000" },
    deliveryContext: { isRedelivery: false },
  };
  const event = "text" in input
    ? { ...common, type: "message", message: { type: "text", id: `${now}`, text: input.text } }
    : { ...common, type: "postback", postback: { data: input.postback } };
  const body = JSON.stringify({ destination: "Ufakedestination", events: [event] });
  return { body, signature: lineSignature(body, channelSecret) };
}
