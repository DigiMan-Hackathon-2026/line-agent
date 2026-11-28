// LINE events through an SQS FIFO queue. The web service checks the signature
// and enqueues every event of a webhook call before answering 200; workers read
// the queue and run the agent. One message group per chat keeps each user's
// events in order across workers, and the event id deduplicates LINE's
// redeliveries. A failed event becomes visible again and goes to the dead-letter
// queue after the queue's receive limit; the agent's own event claim keeps a
// retried event from answering twice.
import type { LineEvent } from "../line/types";
import { deduplicationIdFor, messageGroupFor, type QueueMessage, type SqsQueue } from "./sqs";

export type QueuedEvent = { event: LineEvent; receivedAt: number };

type Queue = Pick<SqsQueue, "send" | "receive" | "delete" | "extend">;
type Log = (event: string, data: Record<string, string | number | boolean | null>) => void;

export async function enqueueEvents(queue: Pick<SqsQueue, "send">, events: readonly LineEvent[], receivedAt: number): Promise<void> {
  await Promise.all(events.map((event) => queue.send(
    JSON.stringify({ event, receivedAt } satisfies QueuedEvent),
    messageGroupFor(event.source),
    deduplicationIdFor(event.webhookEventId),
  )));
}

export function parseQueued(body: string): QueuedEvent | null {
  try {
    const value = JSON.parse(body) as Partial<QueuedEvent>;
    const event = value.event as LineEvent | undefined;
    if (!event || typeof event !== "object" || typeof event.type !== "string" || typeof event.webhookEventId !== "string"
        || typeof event.timestamp !== "number" || typeof event.source !== "object") return null;
    return { event, receivedAt: typeof value.receivedAt === "number" ? value.receivedAt : event.timestamp };
  } catch {
    return null;
  }
}

export type WorkerOptions = {
  queue: Queue;
  handle: (event: LineEvent) => Promise<void>;
  log: Log;
  /** Messages handled at once by this worker (each a different chat, by FIFO rules). */
  concurrency: number;
  /** While an event is still being handled, its visibility is extended this often. */
  heartbeatMs?: number;
  now?: () => number;
};

export class LineEventWorker {
  private stopping = false;
  private readonly running = new Set<Promise<void>>();

  constructor(private readonly options: WorkerOptions) {}

  start(): void {
    for (let slot = 0; slot < this.options.concurrency; slot++) {
      const loop = this.loop(slot).finally(() => this.running.delete(loop));
      this.running.add(loop);
    }
    this.options.log("line.worker_started", { concurrency: this.options.concurrency });
  }

  /** Stops asking for new events and waits for the ones in hand (ECS gives 30 s after SIGTERM). */
  async stop(): Promise<void> {
    this.stopping = true;
    await Promise.allSettled([...this.running]);
  }

  /** One receive-and-handle pass; exported for tests. Returns how many messages it handled. */
  async poll(waitSeconds = 20): Promise<number> {
    const messages = await this.options.queue.receive(1, waitSeconds);
    for (const message of messages) await this.process(message);
    return messages.length;
  }

  private async loop(slot: number): Promise<void> {
    let backoff = 1_000;
    while (!this.stopping) {
      try {
        await this.poll();
        backoff = 1_000;
      } catch {
        this.options.log("line.worker_receive_failed", { slot });
        await new Promise((resolve) => setTimeout(resolve, backoff));
        backoff = Math.min(backoff * 2, 30_000);
      }
    }
  }

  private async process(message: QueueMessage): Promise<void> {
    const now = this.options.now ?? Date.now;
    const queued = parseQueued(message.body);
    if (!queued) {
      // Nothing can ever handle it: drop instead of cycling to the dead-letter queue.
      this.options.log("line.worker_bad_message", { receiveCount: message.receiveCount });
      await this.options.queue.delete(message.receiptHandle);
      return;
    }
    const waited = Math.max(0, now() - queued.receivedAt);
    const heartbeat = setInterval(() => {
      void this.options.queue.extend(message.receiptHandle, 120).catch(() => undefined);
    }, this.options.heartbeatMs ?? 60_000);
    const started = now();
    try {
      await this.options.handle(queued.event);
      await this.options.queue.delete(message.receiptHandle);
      this.options.log("line.worker_handled", { type: queued.event.type, waitedMs: waited, handledMs: now() - started, attempt: message.receiveCount });
    } catch (error) {
      // Left in the queue: it comes back after the visibility timeout, then to the dead-letter queue.
      this.options.log("line.worker_failed", { type: queued.event.type, attempt: message.receiveCount, error: error instanceof Error ? error.name : "unknown" });
    } finally {
      clearInterval(heartbeat);
    }
  }
}
