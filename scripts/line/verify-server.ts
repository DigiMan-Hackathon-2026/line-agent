// Starts the app for verify-bot (LINE device verification): Next.js in dev
// mode on one port, /healthz for readiness, and the webhook event log on.
//
//   npx tsx scripts/line/verify-server.ts        # VERIFY_PORT (default 3100), LINE_EVENT_LOG (default logs/webhook.jsonl)
import { createServer } from "node:http";
import next from "next";

const port = Number(process.env.VERIFY_PORT ?? 3100);
const webhookPath = "/api/v1/integrations/line/webhook";
process.env.LINE_EVENT_LOG ??= "logs/webhook.jsonl";

async function main() {
  const app = next({ dev: true, hostname: "localhost", port });
  const handle = app.getRequestHandler();
  await app.prepare();
  let ready = false;
  const server = createServer((req, res) => {
    if (req.url === "/healthz") {
      res.writeHead(ready ? 200 : 503).end();
      return;
    }
    void handle(req, res);
  });
  server.listen(port, async () => {
    // Compile the webhook route before LINE's first delivery so it answers in time.
    await fetch(`http://localhost:${port}${webhookPath}`).catch(() => undefined);
    ready = true;
    console.info(`verify-server ready on http://localhost:${port}`);
  });
}

main().catch((error) => {
  console.error("verify-server failed to start:", error instanceof Error ? error.message : error);
  process.exit(1);
});
