import { createHmac, randomUUID } from "node:crypto";

const [domain, mode = "verify", previousHost] = process.argv.slice(2);
if (!/^[a-z0-9]+\.cloudfront\.net$/.test(domain ?? "") || !["verify", "cutover"].includes(mode)
    || (mode === "cutover" && !previousHost)) {
  throw new Error("Usage: node --env-file=ENV verify-production.mjs CLOUDFRONT_DOMAIN [verify|cutover PREVIOUS_HOST]");
}
const { LINE_CHANNEL_ACCESS_TOKEN: accessToken, LINE_CHANNEL_SECRET: lineSecret,
  KAT_WEBHOOK_SECRET: katSecret, VOICE_BRIDGE_SECRET: attemptSecret } = process.env;
if (!accessToken || !lineSecret || !katSecret || !attemptSecret) throw new Error("Required provider credentials are missing");

const webhookPath = "/api/v1/integrations/line/webhook";
const origin = `https://${domain}`;
const endpoint = origin + webhookPath;
const api = "https://api.line.me/v2/bot/channel/webhook";
const hmac = (secret, value, digest) => createHmac("sha256", secret).update(value).digest(digest);
const json = { "content-type": "application/json" };
const expect = (actual, expected, check) => {
  if (actual !== expected) throw new Error(`${check}: expected ${expected}, got ${actual}`);
};

function request(url, options = {}) {
  return fetch(url, { ...options, redirect: "error", signal: AbortSignal.timeout(20_000) });
}

async function lineRequest(path, method = "GET", body) {
  const response = await request(api + path, {
    method, headers: { ...json, authorization: `Bearer ${accessToken}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  expect(response.status, 200, `LINE API ${method} ${path}`);
  const content = await response.text();
  return content ? JSON.parse(content) : {};
}

async function verifyWebSocket(headers) {
  await new Promise((resolve, reject) => {
    const socket = new WebSocket(`wss://${domain}/kat`, { headers });
    const timer = setTimeout(() => { socket.close(); reject(new Error("KAT WebSocket timed out")); }, 15_000);
    socket.addEventListener("open", () => {
      clearTimeout(timer);
      socket.close();
      resolve();
    }, { once: true });
    socket.addEventListener("error", () => {
      clearTimeout(timer);
      reject(new Error("KAT signed WebSocket handshake failed"));
    }, { once: true });
  });
}

expect((await request(origin + "/healthz")).status, 200, "Application health");
expect((await request(origin + "/dev/line-agent")).status, 404, "Private operator console");
const body = JSON.stringify({ destination: "aws-production-check", events: [] });
expect((await request(endpoint, { method: "POST", headers: json, body })).status, 401, "Unsigned LINE request");
const lineSignature = hmac(lineSecret, body, "base64");
expect((await request(endpoint, { method: "POST", headers: { ...json, "x-line-signature": lineSignature }, body })).status, 200, "Signed LINE request");

const timestamp = String(Math.floor(Date.now() / 1000));
const callId = randomUUID();
const streamId = randomUUID();
await verifyWebSocket({
  "x-webhook-timestamp": timestamp,
  "x-webhook-signature": `v1=${hmac(katSecret, `${timestamp}.${callId}.${streamId}`, "hex")}`,
  "x-kat-call-id": callId,
  "x-kat-stream-id": streamId,
});
const attemptId = randomUUID();
const attemptToken = hmac(attemptSecret, `attempt:${attemptId}`, "base64url");
const statusUrl = `${origin}/api/v1/integrations/voice/attempts/${attemptId}/status?t=${attemptToken}`;
const statusBody = JSON.stringify({ data: { type: "media_stream.call.ringing" } });
expect((await request(statusUrl, { method: "POST", headers: json, body: statusBody })).status, 401, "Unsigned KAT status");
const statusHeaders = {
  ...json, "x-webhook-timestamp": timestamp,
  "x-webhook-signature": `v1=${hmac(katSecret, `${timestamp}.${statusBody}`, "hex")}`,
};
expect((await request(statusUrl, { method: "POST", headers: statusHeaders, body: statusBody })).status, 204, "Signed KAT status");

const eventId = `aws-check-${randomUUID()}`;
const testEvent = JSON.stringify({ destination: "aws-production-check", events: [{
  type: "follow", timestamp: Date.now(), webhookEventId: eventId,
  source: { type: "user", userId: "U00000000000000000000000000000000" },
}] });
const eventHeaders = { ...json, "x-line-signature": hmac(lineSecret, testEvent, "base64") };
for (const check of ["LINE event intake", "LINE event redelivery"]) {
  expect((await request(endpoint, { method: "POST", headers: eventHeaders, body: testEvent })).status, 200, check);
}

const verify = async (candidate) => {
  const result = await lineRequest("/test", "POST", candidate ? { endpoint: candidate } : {});
  if (!result.success || result.statusCode !== 200) throw new Error(`LINE webhook verification failed (${result.statusCode ?? "no status"})`);
};
await verify(endpoint);
console.log("Public HTTPS, LINE provider, private console, KAT signed WebSocket and status verified");
console.log(`LINE test event ID ${eventId}`);

if (mode === "cutover") {
  const old = await lineRequest("/endpoint");
  if (!old.active) throw new Error("LINE webhook is not active");
  if (old.endpoint !== endpoint && old.endpoint !== `https://${previousHost}${webhookPath}`) {
    throw new Error("The existing LINE endpoint is different from the expected rollback endpoint");
  }
  let switchAttempted = false;
  try {
    if (old.endpoint !== endpoint) {
      switchAttempted = true;
      await lineRequest("/endpoint", "PUT", { endpoint });
    }
    const active = await lineRequest("/endpoint");
    expect(active.endpoint, endpoint, "Active LINE webhook destination");
    expect(active.active, true, "LINE webhook activation");
    await verify();
    console.log("Active LINE webhook verified after cutover");
  } catch (error) {
    if (switchAttempted) {
      await lineRequest("/endpoint", "PUT", { endpoint: old.endpoint });
      expect((await lineRequest("/endpoint")).endpoint, old.endpoint, "Restored LINE webhook destination");
      console.error("Restored the previous LINE webhook endpoint");
    }
    throw error;
  }
}
