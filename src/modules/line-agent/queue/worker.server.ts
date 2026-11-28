import "server-only";

import { getLineAgentRuntime } from "../runtime.server";
import { LineEventWorker } from "./line-events";
import { lineEventQueue } from "./queue.server";

function log(event: string, data: Record<string, string | number | boolean | null>): void {
  console.info(JSON.stringify({ at: new Date().toISOString(), event, ...data }));
}

/** Runs in worker containers (LINE_EVENT_WORKER=on): reads the LINE event queue until the task stops. */
export function startLineEventWorker(): void {
  const queue = lineEventQueue();
  if (!queue) {
    log("line.worker_disabled", { reason: "LINE_EVENT_QUEUE_URL missing" });
    return;
  }
  const runtime = getLineAgentRuntime();
  const concurrency = Math.min(16, Math.max(1, Number(process.env.LINE_EVENT_WORKER_CONCURRENCY ?? 4) || 4));
  const worker = new LineEventWorker({ queue, handle: (event) => runtime.lineEvents.handleEvent(event), log, concurrency });
  worker.start();
  const stop = () => void worker.stop().then(() => log("line.worker_stopped", {}));
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
}
