import { createHmac, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import branding from "../../src/modules/ansim/branding.json" with { type: "json" };

const port = Number(process.env.ANSIM_MONITOR_PORT ?? 13124);
const token = process.env.ANSIM_MONITOR_TOKEN;
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("Invalid monitor port");
if (!token || token.length < 32) throw new Error("ANSIM_MONITOR_TOKEN must have at least 32 characters");

const stageLabels = {
  received: "수신", deduplication: "중복 확인", download: "사진 다운로드", ocr: "문자 인식",
  clinic_photo: "클리닉 사진 인식", drug_photo: "약 사진 인식",
  clinic_lookup: "클리닉 조회", kurinikku: "Kurinikku 조회", clinic_model: "클리닉 매칭 모델",
  drug_match: "약 매칭", drug_model: "약 매칭 모델", drug_info: "약 정보 조회", reply: "LINE 답장", total: "전체",
};
const outcomeLabels = {
  ok: "성공", error: "실패", empty: "결과 없음", retry: "추가 확인 요청", partial: "일부 확인",
  unavailable: "조회 불가", duplicate: "중복", help: "안내",
};
const rows = [];
const probes = [];
const maxEvents = 1_000;
const hour = 60 * 60 * 1_000;
const maxProbeFailures = 2;

const appOrigin = process.env.ANSIM_MONITOR_APP_URL;
const publicOrigin = process.env.ANSIM_MONITOR_PUBLIC_URL ?? process.env.ANSIM_MONITOR_FUNNEL_URL;
const channelSecret = process.env.LINE_CHANNEL_SECRET;
const channelToken = process.env.LINE_CHANNEL_ACCESS_TOKEN;
const kusuri = process.env.ANSIM_KUSURI_URL;
const webhookPath = "/api/v1/integrations/line/webhook";
const headers = {
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
};

async function signedProbe(origin) {
  const body = '{"destination":"readiness-probe","events":[]}';
  const signature = createHmac("sha256", channelSecret).update(body).digest("base64");
  const reply = await fetch(new URL(webhookPath, origin), {
    method: "POST", headers: { "content-type": "application/json", "x-line-signature": signature },
    body, redirect: "error", signal: AbortSignal.timeout(6_000),
  });
  return reply.status === 200;
}

function probe(label, seconds, check) {
  const state = { label, failures: 0, at: null, ok: null };
  probes.push(state);
  const poll = async () => {
    const result = await check().catch(() => false);
    state.ok = result;
    state.at = new Date().toISOString();
    state.failures = result ? 0 : state.failures + 1;
    if (state.failures === maxProbeFailures) {
      console.error(JSON.stringify({ event: "ansim.monitor_alert", probe: label, at: state.at, failures: state.failures }));
    }
  };
  void poll();
  setInterval(poll, seconds * 1_000).unref();
}

if (appOrigin && channelSecret) probe("로컬 앱 웹훅", 30, () => signedProbe(appOrigin));
if (publicOrigin && channelSecret) probe("공개 HTTPS 웹훅", 30, () => signedProbe(publicOrigin));
if (kusuri) probe("Kusuri API", 30, async () => {
  const r = await fetch(new URL("/health", kusuri), { redirect: "error", signal: AbortSignal.timeout(6_000) });
  return r.ok && (await r.json()).ok === true;
});
if (channelToken) probe("LINE 공식 발송 점검", 120, async () => {
  const r = await fetch("https://api.line.me/v2/bot/channel/webhook/test", {
    method: "POST", headers: { authorization: `Bearer ${channelToken}`, "content-type": "application/json" },
    body: "{}", redirect: "error", signal: AbortSignal.timeout(12_000),
  });
  return r.ok && (await r.json()).success === true;
});

function auth(request) {
  const given = Buffer.from(request.headers.authorization ?? "");
  const expected = Buffer.from(`Bearer ${token}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

function ingest(input) {
  if (!input || typeof input !== "object") return false;
  const { id, stage, outcome, ms, at } = input;
  if (typeof id !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)) return false;
  if (typeof stage !== "string" || !Object.hasOwn(stageLabels, stage)) return false;
  if (typeof outcome !== "string" || !Object.hasOwn(outcomeLabels, outcome)) return false;
  if (!Number.isInteger(ms) || ms < 0 || ms > 300_000 || typeof at !== "string") return false;
  const time = Date.parse(at);
  const now = Date.now();
  if (!Number.isFinite(time) || time < now - hour || time > now + 60_000) return false;
  rows.push({ id, stage, outcome, ms, at: new Date(time).toISOString() });
  if (rows.length > maxEvents) rows.shift();
  return true;
}

async function readSmallJson(request) {
  let raw = "";
  for await (const chunk of request) {
    raw += chunk;
    if (raw.length > 1_024) throw new Error("Body too large");
  }
  return JSON.parse(raw);
}

function data() {
  const events = rows.filter(({ at }) => Date.parse(at) > Date.now() - hour)
    .sort((a, b) => b.at.localeCompare(a.at));
  const totals = events.filter(({ stage, outcome }) => stage === "total" && outcome !== "duplicate");
  const duration = totals.map(({ ms }) => ms).sort((a, b) => a - b);
  const photos = new Set(events.filter(({ stage }) => stage === "download").map(({ id }) => id));
  const answered = totals.filter(({ id, outcome }) => photos.has(id) && (outcome === "ok" || outcome === "retry" || outcome === "partial"));
  const retries = answered.filter(({ outcome }) => outcome === "retry" || outcome === "partial").length;
  const failures = totals.filter(({ outcome }) => outcome === "error" || outcome === "unavailable").length;
  const replyFailures = events.filter(({ stage, outcome }) => stage === "reply" && outcome === "error").length;
  const p95 = duration.length ? duration[Math.ceil(duration.length * .95) - 1] : null;
  // Per stage over the whole hour, for the admin dashboard's service status page.
  const stages = Object.keys(stageLabels).map((stage) => {
    const of = events.filter((event) => event.stage === stage);
    const ms = of.map((event) => event.ms).sort((a, b) => a - b);
    const at = (q) => (ms.length ? ms[Math.ceil(ms.length * q) - 1] : null);
    return { stage, count: of.length, errors: of.filter(({ outcome }) => outcome === "error" || outcome === "unavailable").length, p50: at(.5), p95: at(.95) };
  }).filter(({ count }) => count > 0);
  return {
    probes, metrics: { requests: totals.length, failures, replyFailures, retryPercent: answered.length ? Math.round(retries / answered.length * 100) : null, p95 },
    stages,
    events: events.slice(0, 80),
  };
}

function page() {
  const { probes: health, metrics, events } = data();
  const stamp = (at) => at ? new Intl.DateTimeFormat("ko-KR", { dateStyle:"short", timeStyle:"medium", timeZone: "Asia/Seoul" }).format(new Date(at)) : "—";
  const warnings = health.filter(({ failures }) => failures >= maxProbeFailures);
  const alert = warnings.length ? `<p role="alert" class="alert">연속 점검 실패 · ${warnings.map(({ label }) => label).join(", ")}</p>` : "";
  const items = health.map(({ label, ok, at, failures }) => `<tr><td>${label}</td><td class="${ok ? "ok" : ok === false ? "bad" : ""}">${ok ? "정상" : ok === false ? "실패" : "대기"}${failures ? ` (${failures}회)` : ""}</td><td>${stamp(at)}</td></tr>`).join("");
  const trace = events.map(({ id, at, stage, outcome, ms }) => `<tr><td>${stamp(at)}</td><td><code>${id.slice(0, 8)}</code></td><td>${stageLabels[stage]}</td><td class="${outcome === "error" || outcome === "unavailable" ? "bad" : ""}">${outcomeLabels[outcome]}</td><td>${ms.toLocaleString("ko-KR")} ms</td></tr>`).join("");
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="refresh" content="10"><title>${branding.ko} 모니터</title><style>
    *{box-sizing:border-box}body{margin:0;background:#f5f6f8;color:#182334;font:15px/1.55 system-ui,sans-serif}main{max-width:980px;margin:auto;padding:28px 18px 42px}h1{font-size:31px;margin:0 0 20px}h2{font-size:18px;margin:0 0 12px}.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;margin:12px 0}.stats>div,section{background:white;padding:16px;border-radius:14px}.stats b{display:block;font-size:23px}section{margin:14px 0;overflow:auto}table{border-collapse:collapse;width:100%;text-align:left;white-space:nowrap}td,th{border-bottom:1px solid #e4e7eb;padding:9px 8px}.ok{color:#15604b}.bad,.alert{color:#9b2727}.alert{padding:10px;background:#fff0f0;border-radius:8px}small{color:#506077}
  </style></head><body><main><h1>${branding.ko} 모니터</h1>${alert}<small>최근 1시간 · 최대 1,000개 단계 이벤트 · 10초마다 새로고침</small>
  <div class="stats"><div>처리 완료<b>${metrics.requests}</b></div><div>처리 실패<b>${metrics.failures}</b></div><div>답장 전송 실패<b>${metrics.replyFailures}</b></div><div>사진 추가 확인 비율<b>${metrics.retryPercent === null ? "—" : `${metrics.retryPercent}%`}</b></div><div>전체 응답 시간 p95<b>${metrics.p95 === null ? "—" : `${metrics.p95.toLocaleString("ko-KR")} ms`}</b></div></div>
  <section><h2>연결 상태</h2><table><thead><tr><th scope="col">대상</th><th scope="col">상태</th><th scope="col">최근 점검</th></tr></thead><tbody>${items || '<tr><td colspan="3">설정된 점검이 없어요.</td></tr>'}</tbody></table></section>
  <section><h2>최근 처리 단계</h2><table><thead><tr><th scope="col">시간</th><th scope="col">요청 ID</th><th scope="col">단계</th><th scope="col">결과</th><th scope="col">소요 시간</th></tr></thead><tbody>${trace || '<tr><td colspan="5">표시할 실제 LINE 요청이 없어요.</td></tr>'}</tbody></table></section>
  </main></body></html>`;
}

const server = createServer(async (request, response) => {
  if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(request.headers.host) || request.headers["sec-fetch-site"] === "cross-site") {
    response.writeHead(404, headers).end();
    return;
  }
  if (request.method === "GET" && request.url === "/") {
    response.writeHead(200, { ...headers, "content-type": "text/html; charset=utf-8" }).end(page());
  } else if (request.method === "GET" && request.url === "/status") {
    response.writeHead(200, { ...headers, "content-type": "application/json" }).end(JSON.stringify(data()));
  } else if (request.method === "POST" && request.url === "/events" && auth(request) && request.headers["content-type"] === "application/json") {
    const accepted = await readSmallJson(request).then(ingest).catch(() => false);
    response.writeHead(accepted ? 204 : 400, headers).end();
  } else {
    response.writeHead(404, headers).end();
  }
});
server.listen(port, "127.0.0.1", () => console.info(`Ansim monitor at http://127.0.0.1:${port}/`));
