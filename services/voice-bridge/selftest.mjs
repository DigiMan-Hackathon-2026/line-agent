// Offline check of the voice bridge: fake app, fake GPT-Live, fake Twilio and KAT Cloud.
// Run: node services/voice-bridge/selftest.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHmac } from "node:crypto";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { acceptWebSocket } from "./ws-server.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const ports = { app: 18911, live: 18912, bridge: 18913 };
const chunk = Buffer.alloc(160, 0xff).toString("base64");
const aiAudio = Buffer.alloc(4000, 0x7f).toString("base64");
const clinicQuestion = "일본어 통역이 가능한가요? 다시 말씀을 원하시면 0번을 눌러 주세요.";
const clinicFollowup = "당일 방문 전에도 전화로 확인해야 할까요?";
const followupAudio = Buffer.alloc(2400, 0x55).toString("base64");
const farewellAudio = Buffer.alloc(4800, 0x33).toString("base64");
const token = "token-abc";
const katSecret = "whsec_selftest";
let attemptId = "attempt0001";

let seen = fresh();
// appends counts audio bytes: the shop's five 20 ms chunks (800 bytes) start the fake conversation.
function fresh() {
  return { instructionsAuth: null, result: null, resultAuth: null, start: null, appends: 0, live: [] };
}

const app = createServer(async (request, response) => {
  if (request.method === "GET" && request.url === `/api/v1/integrations/voice/attempts/${attemptId}`) {
    seen.instructionsAuth = request.headers.authorization;
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ instructions: "테스트 지시문" }));
    return;
  }
  if (request.method === "POST" && request.url === `/api/v1/integrations/voice/attempts/${attemptId}/result`) {
    let body = "";
    for await (const part of request) body += part;
    seen.result = JSON.parse(body);
    seen.resultAuth = request.headers.authorization;
    response.writeHead(202).end();
    return;
  }
  if (request.method === "POST" && request.url === `/api/v1/integrations/voice/attempts/${attemptId}/live`) {
    let body = "";
    for await (const part of request) body += part;
    seen.live.push({ auth: request.headers.authorization, transcript: JSON.parse(body).transcript });
    response.writeHead(204).end();
    return;
  }
  response.writeHead(404).end();
});
await new Promise((resolve) => app.listen(ports.app, "127.0.0.1", resolve));

const live = createServer();
live.on("upgrade", (request, socket, head) => {
  const ws = acceptWebSocket(request, socket, head);
  ws.on("message", (text) => {
    const event = JSON.parse(text);
    if (event.type === "session.start") {
      seen.start = event.session;
      setTimeout(() => ws.send(JSON.stringify({ type: "session.started", session: { id: "live_1" } })), 100);
    }
    if (event.type === "session.input_audio.append") {
      const before = seen.appends;
      seen.appends += Buffer.byteLength(event.audio, "base64");
      if (before < 800 && seen.appends >= 800) {
        // The shop's transcript lags, so its second half lands after the AI starts.
        ws.send(JSON.stringify({ type: "session.input_transcript.delta", delta: "네, 테스트 " }));
        ws.send(JSON.stringify({ type: "session.output_audio.delta", delta: aiAudio }));
        ws.send(JSON.stringify({ type: "session.output_transcript.delta", delta: "안녕하세요, AI 비서입니다. " }));
        ws.send(JSON.stringify({ type: "session.input_transcript.delta", delta: "매장입니다." }));
        ws.send(JSON.stringify({ type: "session.output_transcript.delta", delta: attemptId === "attempt0002" ? clinicQuestion : "감사합니다." }));
      } else if (attemptId === "attempt0002" && before < 960 && seen.appends >= 960) {
        ws.send(JSON.stringify({ type: "session.input_transcript.delta", delta: "잠시만요." }));
      } else if (attemptId === "attempt0002" && before < 1120 && seen.appends >= 1120) {
        ws.send(JSON.stringify({ type: "session.input_transcript.delta", delta: "평일 오후 두 시부터 다섯 시까지 가능해요." }));
        ws.send(JSON.stringify({ type: "session.output_audio.delta", delta: followupAudio }));
        ws.send(JSON.stringify({ type: "session.output_transcript.delta", delta: clinicFollowup }));
      } else if (attemptId === "attempt0002" && before < 1280 && seen.appends >= 1280) {
        ws.send(JSON.stringify({ type: "session.input_transcript.delta", delta: "네, 당일에는 미리 전화 주세요." }));
        ws.send(JSON.stringify({ type: "session.output_transcript.delta", delta: "감사합니다." }));
        // The transcript can arrive first, before the model sends the farewell audio.
        setTimeout(() => ws.send(JSON.stringify({ type: "session.output_audio.delta", delta: farewellAudio })), 100);
      }
    }
    if (event.type === "session.close") ws.send(JSON.stringify({ type: "session.closed" }));
  });
});
await new Promise((resolve) => live.listen(ports.live, "127.0.0.1", resolve));

const bridge = spawn(process.execPath, [join(here, "bridge.mjs")], {
  env: { ...process.env, OPENAI_API_KEY: "test-key", OPENAI_LIVE_URL: `ws://127.0.0.1:${ports.live}`, VOICE_BRIDGE_PORT: String(ports.bridge), VOICE_BRIDGE_APP_URL: `http://127.0.0.1:${ports.app}`, VOICE_BRIDGE_CLOSING_PAUSE_MS: "200", VOICE_BRIDGE_SILENCE_LIMIT_MS: "1000", VOICE_BRIDGE_LIVE_INTERVAL_MS: "20", VOICE_BRIDGE_TURN_GAP_MS: "120", VOICE_BRIDGE_KAT_REPEAT: "on", KAT_WEBHOOK_SECRET: katSecret },
  stdio: ["ignore", "pipe", "pipe"],
});
let output = "";
bridge.stdout.on("data", (data) => (output += data));
bridge.stderr.on("data", (data) => (output += data));
await waitFor(() => output.includes("voice_bridge.listening"), "bridge start");

// The operations console on this machine hears both sides; a page from elsewhere does not.
const heard = await openStream(`ws://127.0.0.1:${ports.bridge}/listen`);
const foreign = await openStream(`ws://127.0.0.1:${ports.bridge}/listen`, { Origin: "https://evil.example" }).catch(() => null);
assert.equal(foreign, null, "a page from another origin cannot listen");

// Twilio: /media, streamSid inside start, streamSid echoed on every message.
{
  const { fromBridge, closed, socket } = await openStream(`ws://127.0.0.1:${ports.bridge}/media`);
  socket.send(JSON.stringify({ event: "connected" }));
  socket.send(JSON.stringify({ event: "start", streamSid: "MZ1", start: { streamSid: "MZ1", callSid: "CA1", customParameters: { attemptId, token } } }));
  for (let i = 0; i < 5; i++) socket.send(JSON.stringify({ event: "media", streamSid: "MZ1", media: { track: "inbound", payload: chunk } }));
  await checkCall(fromBridge, closed);
  assert.equal(fromBridge.find((m) => m.event === "media")?.streamSid, "MZ1");
}

// KAT Cloud: /kat with a signed upgrade, metadata arrives as customParameters.
{
  const timestamp = String(Math.floor(Date.now() / 1000));
  const unsigned = await openStream(`ws://127.0.0.1:${ports.bridge}/kat`, {}).catch(() => null);
  assert.equal(unsigned, null, "KAT upgrade without a signature is refused");

  attemptId = "attempt0002";
  seen = fresh();
  const callId = "0b4c8e1e-0000-4000-8000-000000000001";
  const streamId = "MZ" + "a".repeat(32);
  const signature = "v1=" + createHmac("sha256", katSecret).update(`${timestamp}.${callId}.${streamId}`).digest("hex");
  const { fromBridge, closed, socket } = await openStream(`ws://127.0.0.1:${ports.bridge}/kat`, {
    "X-Kat-Call-Id": callId,
    "X-Kat-Stream-Id": streamId,
    "X-Webhook-Timestamp": timestamp,
    "X-Webhook-Signature": signature,
  });
  socket.send(JSON.stringify({ event: "connected", protocol: "Call", version: "1.0.0" }));
  socket.send(JSON.stringify({ event: "start", sequenceNumber: "1", streamSid: streamId, start: { streamId, callId, accountId: "KAT1", tracks: ["inbound"], mediaFormat: { encoding: "audio/x-mulaw", sampleRate: 8000, channels: 1 }, customParameters: { attemptId, token }, direction: "outbound" } }));
  const press = (digit) => socket.send(JSON.stringify({ event: "dtmf", streamSid: streamId, dtmf: { digit, track: "inbound_track" } }));
  press("0"); // Nothing to replay before the AI speaks.
  for (let i = 0; i < 5; i++) socket.send(JSON.stringify({ event: "media", sequenceNumber: String(i + 2), streamSid: streamId, media: { track: "inbound", chunk: String(i + 1), timestamp: String(i * 20), payload: chunk } }));
  const audio = () => fromBridge.filter((message) => message.event === "media").map((message) => message.media.payload);
  const speak = () => socket.send(JSON.stringify({ event: "media", streamSid: streamId, media: { track: "inbound", payload: chunk } }));
  await waitFor(() => audio().length === 1, "original question");
  press("1");
  press("0");
  press("0");
  await delay(50);
  assert.deepEqual(audio(), [aiAudio], "a replay waits for the current question to finish");
  await waitFor(() => audio().length === 2, "first replay after playback");
  press("0");
  await delay(50);
  assert.deepEqual(audio(), [aiAudio, aiAudio], "repeats the question only once while a replay is queued or playing");
  assert.equal(seen.appends, 800, "keypad input does not go to the model as audio");
  await delay(500);
  assert.deepEqual(audio(), [aiAudio, aiAudio], "does not queue another replay while repeating");
  speak();
  await waitFor(() => seen.live.some(({ transcript }) => transcript.some(({ text }) => text === "잠시만요.")), "reception requests a pause");
  await delay(1400);
  assert.equal(closed.value, false, "the clinic can put the call on hold past the usual silence limit");
  speak();
  await waitFor(() => audio().length === 3, "follow-up question");
  await delay(450);
  press("1");
  await delay(50);
  assert.equal(audio().length, 3, "other keys do not replay the follow-up");
  press("0");
  await waitFor(() => audio().length === 4, "follow-up replay");
  assert.deepEqual(audio(), [aiAudio, aiAudio, followupAudio, followupAudio], "0 repeats only the latest question");
  await delay(350);
  speak();
  await waitFor(() => audio().length === 5, "farewell audio");
  press("0");
  await delay(250);
  assert.equal(closed.value, false, "the stream stays open while the delayed farewell plays");
  await checkCall(fromBridge, closed, clinicQuestion, [
    { speaker: "shop", text: "잠시만요." },
    { speaker: "shop", text: "평일 오후 두 시부터 다섯 시까지 가능해요." },
    { speaker: "ai", text: clinicFollowup },
    { speaker: "shop", text: "네, 당일에는 미리 전화 주세요." },
    { speaker: "ai", text: "감사합니다." },
  ]);
  assert.equal(audio().length, 5, "0 does not replay the farewell");
  assert.equal(fromBridge.find((m) => m.event === "media")?.streamSid, undefined);
}

// Both calls were heard: start, the shop's and the AI's audio, and the end.
for (const id of ["attempt0001", "attempt0002"]) {
  const frames = heard.fromBridge.filter((m) => m.attemptId === id);
  assert.ok(frames.some((m) => m.type === "call" && m.state === "start"), `${id} start`);
  assert.ok(frames.some((m) => m.type === "audio" && m.speaker === "shop" && m.payload === chunk), `${id} shop audio`);
  assert.ok(frames.some((m) => m.type === "audio" && m.speaker === "ai" && m.payload === aiAudio), `${id} AI audio`);
  assert.ok(frames.some((m) => m.type === "call" && m.state === "end"), `${id} end`);
}
heard.socket.close();
bridge.kill();
app.close();
live.close();
console.log("voice bridge selftest passed");
process.exit(0);

async function openStream(url, headers) {
  const fromBridge = [];
  const closed = { value: false };
  const socket = new WebSocket(url, headers ? { headers } : undefined);
  socket.addEventListener("message", (raw) => fromBridge.push(JSON.parse(raw.data)));
  socket.addEventListener("close", () => (closed.value = true));
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve);
    socket.addEventListener("error", reject);
  });
  return { fromBridge, closed, socket };
}

async function checkCall(fromBridge, closed, question, rest = []) {
  await waitFor(() => seen.result !== null, "result post", 8000);
  assert.equal(seen.instructionsAuth, `Bearer ${token}`);
  assert.equal(seen.resultAuth, `Bearer ${token}`);
  if (question) assert.match(seen.start.instructions, /다시 말씀을 원하시면 0번을 눌러 주세요/u);
  else assert.equal(seen.start.instructions, "테스트 지시문");
  assert.deepEqual(seen.start.audio.format, { type: "audio/pcmu", rate: 8000 });
  assert.equal(fromBridge.find((m) => m.event === "media")?.media.payload, aiAudio);
  assert.deepEqual(seen.result.transcript, [
    { speaker: "shop", text: "네, 테스트 매장입니다." },
    { speaker: "ai", text: "안녕하세요, AI 비서입니다. " + (question ?? "감사합니다.") },
    ...rest,
  ]);
  // The console got the transcript while the call was going, with the attempt token.
  assert.ok(seen.live.length >= 2, "live updates were sent");
  assert.ok(seen.live.every((update) => update.auth === `Bearer ${token}`));
  assert.ok(seen.live.some((update) => update.transcript.some((turn) => turn.speaker === "ai")), "a live update carried the AI's words");
  await waitFor(() => closed.value, "stream closed");
}

async function waitFor(check, label, timeoutMs = 5000) {
  const until = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > until) {
      bridge.kill();
      throw new Error(`timed out waiting for ${label}\n${output}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}
