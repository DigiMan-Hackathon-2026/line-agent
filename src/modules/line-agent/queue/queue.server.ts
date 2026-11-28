import "server-only";

import { SqsQueue } from "./sqs";

let queue: SqsQueue | null | undefined;

/** The LINE event queue when LINE_EVENT_QUEUE_URL is set; null keeps the in-process path. */
export function lineEventQueue(): SqsQueue | null {
  if (queue === undefined) {
    const url = process.env.LINE_EVENT_QUEUE_URL?.trim();
    queue = url ? new SqsQueue(url) : null;
  }
  return queue;
}
