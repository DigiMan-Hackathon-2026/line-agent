import { describe, expect, it } from "vitest";
import { signedFakeWebhook } from "./fake-webhook";
import { verifyLineSignature } from "./signature";
import { parseWebhookBody } from "./webhook";

const secret = "test-channel-secret";

describe("signedFakeWebhook", () => {
  it("builds a text event the webhook route accepts", () => {
    const { body, signature } = signedFakeWebhook({ text: "使い方" }, secret, 1_700_000_000_000);
    expect(verifyLineSignature(body, signature, secret)).toBe(true);
    const parsed = parseWebhookBody(body);
    expect(parsed?.events).toHaveLength(1);
    expect(parsed?.events[0]).toMatchObject({ type: "message", timestamp: 1_700_000_000_000, source: { type: "user" }, message: { type: "text", text: "使い方" } });
  });

  it("builds a postback event", () => {
    const { body } = signedFakeWebhook({ postback: "action=ping" }, secret, 0);
    expect(parseWebhookBody(body)?.events[0]).toMatchObject({ type: "postback", postback: { data: "action=ping" } });
  });

  it("gives every call a new event id so dedupe does not drop it", () => {
    const id = (body: string) => parseWebhookBody(body)?.events[0]?.webhookEventId;
    expect(id(signedFakeWebhook({ text: "a" }, secret, 0).body)).not.toBe(id(signedFakeWebhook({ text: "a" }, secret, 0).body));
  });

  it("fails signature checks against another secret", () => {
    const { body, signature } = signedFakeWebhook({ text: "a" }, secret, 0);
    expect(verifyLineSignature(body, signature, "other-secret")).toBe(false);
  });
});
