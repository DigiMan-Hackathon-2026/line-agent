// A small Amazon SQS client for the LINE event queue: SendMessage, ReceiveMessage,
// DeleteMessage and ChangeMessageVisibility over the JSON protocol, signed with
// SigV4 by hand so the app needs no AWS SDK. Credentials come from the ECS task
// role (container credentials endpoint) or, locally, from AWS_* variables.
import { createHash, createHmac } from "node:crypto";

export type Credentials = { accessKeyId: string; secretAccessKey: string; sessionToken: string | null; expiresAt: number | null };
export type CredentialSource = () => Promise<Credentials>;
type Fetcher = typeof fetch;

const sha256 = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");
const hmac = (key: string | Buffer, value: string) => createHmac("sha256", key).update(value, "utf8").digest();

/** Task role credentials on ECS, refreshed five minutes before they expire; AWS_* variables otherwise. */
export function defaultCredentials(env: Readonly<Record<string, string | undefined>> = process.env, fetcher: Fetcher = fetch): CredentialSource {
  let cached: Credentials | null = null;
  return async () => {
    if (cached && (cached.expiresAt === null || cached.expiresAt - Date.now() > 5 * 60_000)) return cached;
    const relative = env.AWS_CONTAINER_CREDENTIALS_RELATIVE_URI;
    const full = env.AWS_CONTAINER_CREDENTIALS_FULL_URI;
    if (relative || full) {
      const url = relative ? `http://169.254.170.2${relative}` : full!;
      const token = env.AWS_CONTAINER_AUTHORIZATION_TOKEN;
      const response = await fetcher(url, { headers: token ? { authorization: token } : {}, signal: AbortSignal.timeout(3_000) });
      if (!response.ok) throw new Error(`Container credentials failed (${response.status})`);
      const body = (await response.json()) as { AccessKeyId?: string; SecretAccessKey?: string; Token?: string; Expiration?: string };
      if (!body.AccessKeyId || !body.SecretAccessKey) throw new Error("Container credentials were incomplete");
      cached = { accessKeyId: body.AccessKeyId, secretAccessKey: body.SecretAccessKey, sessionToken: body.Token ?? null, expiresAt: body.Expiration ? Date.parse(body.Expiration) : null };
      return cached;
    }
    if (env.AWS_ACCESS_KEY_ID && env.AWS_SECRET_ACCESS_KEY) {
      cached = { accessKeyId: env.AWS_ACCESS_KEY_ID, secretAccessKey: env.AWS_SECRET_ACCESS_KEY, sessionToken: env.AWS_SESSION_TOKEN ?? null, expiresAt: null };
      return cached;
    }
    throw new Error("No AWS credentials for SQS");
  };
}

/** SigV4 headers for one JSON-protocol request. Exported for tests. */
export function signedHeaders(options: { credentials: Credentials; region: string; target: string; body: string; now: Date }): Record<string, string> {
  const { credentials, region, target, body, now } = options;
  const host = `sqs.${region}.amazonaws.com`;
  const amzDate = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const day = amzDate.slice(0, 8);
  const headers: Record<string, string> = {
    "content-type": "application/x-amz-json-1.0",
    host,
    "x-amz-date": amzDate,
    "x-amz-target": `AmazonSQS.${target}`,
    ...(credentials.sessionToken ? { "x-amz-security-token": credentials.sessionToken } : {}),
  };
  const names = Object.keys(headers).sort();
  const canonical = ["POST", "/", "", ...names.map((name) => `${name}:${headers[name]}`), "", names.join(";"), sha256(body)].join("\n");
  const scope = `${day}/${region}/sqs/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256(canonical)].join("\n");
  const key = hmac(hmac(hmac(hmac(`AWS4${credentials.secretAccessKey}`, day), region), "sqs"), "aws4_request");
  const signature = createHmac("sha256", key).update(toSign, "utf8").digest("hex");
  return { ...headers, authorization: `AWS4-HMAC-SHA256 Credential=${credentials.accessKeyId}/${scope}, SignedHeaders=${names.join(";")}, Signature=${signature}` };
}

export type QueueMessage = { id: string; receiptHandle: string; body: string; receiveCount: number; sentAt: number | null };

export class SqsQueue {
  readonly region: string;

  constructor(
    readonly queueUrl: string,
    private readonly credentials: CredentialSource = defaultCredentials(),
    private readonly fetcher: Fetcher = fetch,
  ) {
    const match = /^https:\/\/sqs\.([a-z0-9-]+)\.amazonaws\.com\/\d{12}\/[A-Za-z0-9_-]+\.fifo$/.exec(queueUrl);
    if (!match) throw new Error("LINE event queue must be an SQS FIFO queue URL");
    this.region = match[1]!;
  }

  private async call<T>(target: string, payload: Record<string, unknown>, timeoutMs = 10_000): Promise<T> {
    const body = JSON.stringify({ QueueUrl: this.queueUrl, ...payload });
    const headers = signedHeaders({ credentials: await this.credentials(), region: this.region, target, body, now: new Date() });
    const response = await this.fetcher(`https://sqs.${this.region}.amazonaws.com/`, { method: "POST", headers, body, signal: AbortSignal.timeout(timeoutMs) });
    const text = await response.text();
    if (!response.ok) {
      const type = (() => {
        try {
          return String((JSON.parse(text) as { __type?: string }).__type ?? "").split("#").pop();
        } catch {
          return "";
        }
      })();
      throw new Error(`SQS ${target} failed (${response.status}${type ? ` ${type}` : ""})`);
    }
    return (text ? JSON.parse(text) : {}) as T;
  }

  /** FIFO: one group per chat keeps its events in order; the dedup id drops LINE's redeliveries for five minutes. */
  async send(body: string, groupId: string, deduplicationId: string): Promise<void> {
    await this.call("SendMessage", { MessageBody: body, MessageGroupId: groupId, MessageDeduplicationId: deduplicationId });
  }

  async receive(max: number, waitSeconds: number): Promise<QueueMessage[]> {
    const result = await this.call<{ Messages?: { MessageId: string; ReceiptHandle: string; Body: string; Attributes?: Record<string, string> }[] }>(
      "ReceiveMessage",
      { MaxNumberOfMessages: max, WaitTimeSeconds: waitSeconds, MessageSystemAttributeNames: ["ApproximateReceiveCount", "SentTimestamp"] },
      (waitSeconds + 10) * 1000,
    );
    return (result.Messages ?? []).map((message) => ({
      id: message.MessageId,
      receiptHandle: message.ReceiptHandle,
      body: message.Body,
      receiveCount: Number(message.Attributes?.ApproximateReceiveCount ?? 1),
      sentAt: message.Attributes?.SentTimestamp ? Number(message.Attributes.SentTimestamp) : null,
    }));
  }

  async delete(receiptHandle: string): Promise<void> {
    await this.call("DeleteMessage", { ReceiptHandle: receiptHandle });
  }

  async extend(receiptHandle: string, seconds: number): Promise<void> {
    await this.call("ChangeMessageVisibility", { ReceiptHandle: receiptHandle, VisibilityTimeout: seconds });
  }
}

/** Chat key for the FIFO group: the user, group or room the event came from. */
export function messageGroupFor(source: { type: string; userId?: string; groupId?: string; roomId?: string }): string {
  const id = source.type === "group" ? source.groupId : source.type === "room" ? source.roomId : source.userId;
  return (id && /^[A-Za-z0-9]{1,64}$/.test(id) ? id : "unknown").slice(0, 128);
}

/** SQS dedup ids allow letters, digits and punctuation up to 128 characters. */
export function deduplicationIdFor(webhookEventId: string): string {
  const cleaned = webhookEventId.replace(/[^A-Za-z0-9!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/g, "");
  return (cleaned || sha256(webhookEventId)).slice(0, 128);
}
