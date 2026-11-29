import { describe, expect, it, vi } from "vitest";
import type { LineGateway } from "../line/client";
import { ReplyFallbackGateway, REPLY_WINDOW_MS, retryKeyFor } from "../line/reply-fallback";
import type { LineEvent } from "../line/types";
import { enqueueEvents, LineEventWorker, parseQueued } from "./line-events";
import { deduplicationIdFor, messageGroupFor, signedHeaders, SqsQueue, type QueueMessage } from "./sqs";

function event(id: string, source: LineEvent["source"] = { type: "user", userId: "Uabc" }, timestamp = 1_000): LineEvent {
  return { type: "message", webhookEventId: id, timestamp, replyToken: `token-${id}`, source, message: { type: "text", id, text: "hi" } } as LineEvent;
}

describe("SQS client", () => {
  it("accepts only FIFO queue URLs and keeps group and dedup ids within SQS rules", () => {
    expect(new SqsQueue("https://sqs.ap-northeast-2.amazonaws.com/123456789012/doredore-line-events.fifo", async () => ({ accessKeyId: "a", secretAccessKey: "b", sessionToken: null, expiresAt: null })).region).toBe("ap-northeast-2");
    expect(() => new SqsQueue("https://sqs.ap-northeast-2.amazonaws.com/123456789012/plain")).toThrow(/FIFO/);
    expect(messageGroupFor({ type: "user", userId: "Uabc" })).toBe("Uabc");
    expect(messageGroupFor({ type: "group", groupId: "Cgroup", userId: "Uabc" })).toBe("Cgroup");
    expect(messageGroupFor({ type: "user" })).toBe("unknown");
    expect(deduplicationIdFor("01HZXYZ")).toBe("01HZXYZ");
    expect(deduplicationIdFor("한글")).toMatch(/^[0-9a-f]{64}$/);
  });

  it("signs requests with SigV4 over the exact body", () => {
    const credentials = { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY", sessionToken: "session", expiresAt: null };
    const now = new Date("2026-11-29T00:00:00.000Z");
    const headers = signedHeaders({ credentials, region: "ap-northeast-2", target: "SendMessage", body: "{}", now });
    expect(headers["x-amz-date"]).toBe("20261129T000000Z");
    expect(headers["x-amz-target"]).toBe("AmazonSQS.SendMessage");
    expect(headers.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/20261129\/ap-northeast-2\/sqs\/aws4_request, SignedHeaders=content-type;host;x-amz-date;x-amz-security-token;x-amz-target, Signature=[0-9a-f]{64}$/);
    // Same input, same signature; another body, another signature.
    expect(signedHeaders({ credentials, region: "ap-northeast-2", target: "SendMessage", body: "{}", now }).authorization).toBe(headers.authorization);
    expect(signedHeaders({ credentials, region: "ap-northeast-2", target: "SendMessage", body: "{\"a\":1}", now }).authorization).not.toBe(headers.authorization);
  });
});

describe("LINE event queue", () => {
  it("queues each event under its chat with the event id as dedup id", async () => {
    const send = vi.fn(async () => undefined);
    await enqueueEvents({ send }, [event("e1"), event("e2", { type: "group", groupId: "Cg", userId: "Uabc" })], 5_000);
    expect(send).toHaveBeenNthCalledWith(1, expect.any(String), "Uabc", "e1");
    expect(send).toHaveBeenNthCalledWith(2, expect.any(String), "Cg", "e2");
    expect(parseQueued((send.mock.calls[0] as unknown as [string])[0])).toMatchObject({ receivedAt: 5_000, event: { webhookEventId: "e1" } });
    expect(parseQueued("not json")).toBeNull();
  });

  it("deletes handled events, leaves failed ones for a retry and drops unreadable ones", async () => {
    const messages: QueueMessage[] = [
      { id: "1", receiptHandle: "ok", body: JSON.stringify({ event: event("ok"), receivedAt: 0 }), receiveCount: 1, sentAt: 0 },
      { id: "2", receiptHandle: "fails", body: JSON.stringify({ event: event("fails"), receivedAt: 0 }), receiveCount: 2, sentAt: 0 },
      { id: "3", receiptHandle: "junk", body: "{", receiveCount: 1, sentAt: 0 },
    ];
    const queue = {
      send: vi.fn(), extend: vi.fn(async () => undefined), delete: vi.fn(async () => undefined),
      receive: vi.fn(async () => [messages.shift()!].filter(Boolean)),
    };
    const handled: string[] = [];
    const logs: string[] = [];
    const worker = new LineEventWorker({
      queue, concurrency: 1, log: (name) => logs.push(name),
      handle: async (item) => {
        if (item.webhookEventId === "fails") throw new Error("boom");
        handled.push(item.webhookEventId);
      },
    });
    await worker.poll(0);
    await worker.poll(0);
    await worker.poll(0);
    expect(handled).toEqual(["ok"]);
    expect(queue.delete.mock.calls).toEqual([["ok"], ["junk"]]);
    expect(logs).toEqual(["line.worker_handled", "line.worker_failed", "line.worker_bad_message"]);
  });
});

describe("reply or push", () => {
  function gateway(now: number, reply: LineGateway["reply"] = async () => undefined) {
    const inner = { reply: vi.fn(reply), push: vi.fn(async () => undefined) };
    const reasons: string[] = [];
    return { inner, reasons, replies: new ReplyFallbackGateway(inner, () => now, (reason) => reasons.push(reason)) };
  }
  const message = { type: "text" as const, text: "結果" };

  it("replies while the token is fresh and pushes once it is old", async () => {
    const fresh = gateway(1_000 + REPLY_WINDOW_MS - 1);
    fresh.replies.remember(event("e1"));
    await fresh.replies.reply("token-e1", [message]);
    expect(fresh.inner.reply).toHaveBeenCalledOnce();
    expect(fresh.inner.push).not.toHaveBeenCalled();

    const stale = gateway(1_000 + REPLY_WINDOW_MS + 1);
    stale.replies.remember(event("e1"));
    await stale.replies.reply("token-e1", [message]);
    expect(stale.inner.reply).not.toHaveBeenCalled();
    expect(stale.inner.push).toHaveBeenCalledWith("Uabc", [message], retryKeyFor("e1", 0));
    expect(stale.reasons).toEqual(["expired"]);
  });

  it("pushes when LINE refuses the token, but not when the outcome is unclear", async () => {
    const refused = gateway(1_000, async () => { throw new Error("LINE reply failed (400)"); });
    refused.replies.remember(event("e1", { type: "group", groupId: "Cg", userId: "Uabc" }));
    await refused.replies.reply("token-e1", [message]);
    expect(refused.inner.push).toHaveBeenCalledWith("Cg", [message], retryKeyFor("e1", 0));

    const unclear = gateway(1_000, async () => { throw new Error("LINE reply failed (500)"); });
    unclear.replies.remember(event("e2"));
    await expect(unclear.replies.reply("token-e2", [message])).rejects.toThrow("500");
    expect(unclear.inner.push).not.toHaveBeenCalled();
  });

  it("sends a second answer for the same event as a push with its own retry key", async () => {
    const { inner, replies } = gateway(1_000);
    replies.remember(event("e1"));
    await replies.reply("token-e1", [message]);
    await replies.reply("token-e1", [message]);
    expect(inner.reply).toHaveBeenCalledOnce();
    expect(inner.push).toHaveBeenCalledWith("Uabc", [message], retryKeyFor("e1", 0));
    expect(retryKeyFor("e1", 0)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(retryKeyFor("e1", 1)).not.toBe(retryKeyFor("e1", 0));
  });
});

describe("clinic call operator address", async () => {
  const { clinicCallOperatorUrl } = await import("../../ansim/clinic-calls");
  it("stays on the task by default and accepts only the private call service name", () => {
    expect(clinicCallOperatorUrl(undefined)).toBe("http://127.0.0.1:3121/api/v1/integrations/voice/clinic-calls");
    expect(clinicCallOperatorUrl("http://operator.doredore.internal:3121")).toBe("http://operator.doredore.internal:3121/api/v1/integrations/voice/clinic-calls");
    expect(() => clinicCallOperatorUrl("https://example.com")).toThrow();
    expect(() => clinicCallOperatorUrl("http://operator.evil.com:3121")).toThrow();
  });
});

describe("clinic call by name", async () => {
  const { clinicCallCommand, sameClinicName } = await import("../../ansim/clinic-calls");
  it("reads the command and matches names without spaces or case", () => {
    expect(clinicCallCommand("!클리닉 DigiMan의원")).toEqual({ name: "DigiMan의원", strict: false });
    expect(clinicCallCommand("！クリニック DigiMan医院")).toEqual({ name: "DigiMan医院", strict: false });
    expect(clinicCallCommand("!병원  가상 의원 ")).toEqual({ name: "가상 의원", strict: false });
    expect(clinicCallCommand("!전화 DigiMan의원")).toEqual({ name: "DigiMan의원", strict: true });
    expect(clinicCallCommand("！電話 DigiMan医院")).toEqual({ name: "DigiMan医院", strict: true });
    expect(clinicCallCommand("클리닉 DigiMan의원")).toBeNull();
    expect(clinicCallCommand("!클리닉")).toBeNull();
    expect(sameClinicName("DigiMan 의원", "digiman의원")).toBe(true);
    expect(sameClinicName("DigiMan의원", "DigiMan치과")).toBe(false);
  });
});
