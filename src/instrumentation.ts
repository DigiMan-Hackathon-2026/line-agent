// Next.js calls this once when the server starts. Worker containers
// (LINE_EVENT_WORKER=on) start reading the LINE event queue here.
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.LINE_EVENT_WORKER !== "on") return;
  const { startLineEventWorker } = await import("./modules/line-agent/queue/worker.server");
  startLineEventWorker();
}
