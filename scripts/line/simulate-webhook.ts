// Sends one signed fake LINE webhook to the local verify-server (verify-bot Drive ②).
// The reply token is fake, so the log line shows the reply error "LINE reply failed (400)".
//
//   npx tsx scripts/line/simulate-webhook.ts --text 使い方
//   npx tsx scripts/line/simulate-webhook.ts --postback action=ping
import { parseArgs } from "node:util";
import { signedFakeWebhook } from "../../src/modules/line-agent/line/fake-webhook";

async function main() {
  const { values } = parseArgs({ options: { text: { type: "string" }, postback: { type: "string" } } });
  const input = values.text !== undefined ? { text: values.text } : values.postback !== undefined ? { postback: values.postback } : null;
  if (!input) throw new Error("usage: simulate-webhook.ts --text T | --postback DATA");
  process.loadEnvFile(".env");
  const secret = process.env.LINE_CHANNEL_SECRET;
  if (!secret) throw new Error("LINE_CHANNEL_SECRET is missing in .env");
  const { body, signature } = signedFakeWebhook(input, secret);
  const port = Number(process.env.VERIFY_PORT ?? 3100);
  const response = await fetch(`http://localhost:${port}/api/v1/integrations/line/webhook`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-line-signature": signature },
    body,
  });
  console.info(`-> ${response.status}`);
  process.exitCode = response.ok ? 0 : 1;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
