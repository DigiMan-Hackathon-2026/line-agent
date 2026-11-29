import "server-only";

import { createHash, createHmac, randomUUID } from "node:crypto";
import { DiningAgent } from "./agent";
import { AnsimAgent } from "../ansim/agent";
import { CLINIC_CALL_PREFIX, ClinicCalls, clinicCallOperatorUrl, clinicCallProxy, sameClinicName } from "../ansim/clinic-calls";
import { chikumyeonLookup, kurinikkuLookup, kurinikkuPhotoLookup, kurinikkuSelect } from "../ansim/matching.server";
import { MemoryUserStateStore, PostgresUserStateStore, type UserStateStore } from "../ansim/user-state";
import { ReplyFallbackGateway } from "./line/reply-fallback";
import { ansimImageReader } from "../ansim/ocr.server";
import { ansimReporter } from "../ansim/telemetry.server";
import type { Trace } from "../ansim/telemetry";
import { clinicCatalog, clinicPilotCatalog, kusuriLookup, sponsorCatalog } from "../ansim/adapters.server";
import { drugDetailLiffId } from "../ansim/drug-info";
import { CallBoard } from "./call-board";
import { readLineAgentConfig, type LineAgentConfig } from "./config";
import { LineMessagingClient, RecordingLineGateway, type LineGateway } from "./line/client";
import { lineLiffId } from "./line/liff";
import type { LineMessage } from "./line/types";
import { appendJsonLine, withEventLog } from "./line/event-log";
import { adBroadcaster, dailyAdBroadcast, parseBroadcastTime } from "../ads/broadcast";
import { getRuntimeDatabasePool } from "../../db/runtime.server";
import { PostgresAgentStore } from "./postgres-store";
import { fetchLineImage, readImageText } from "./ocr.server";
import { MemoryAgentStore, type AgentStore } from "./store";
import { CallPlacementRejected, KatCloudCallPlacer, SimulatedCallPlacer, toKoreanDomestic, TwilioCallPlacer, type CallFinished, type CallPlacer } from "./telephony";
import { RoutedTravelProvider } from "./travel";
import { readAdminAccessConfig } from "../admin/access";
import { PhoneBook, resolvePhone } from "../admin/call-targets/phone-book";
import { PostgresCallTargetStore } from "../admin/call-targets/postgres-store";
import { MemoryCallTargetStore, type CallTargetStore } from "../admin/call-targets/store";
import { PostgresCallRecordStore } from "../admin/call-records/postgres-store";
import { CallRecorder, readRecordDays } from "../admin/call-records/recorder";
import { MemoryCallRecordStore, type CallRecordStore } from "../admin/call-records/store";
import { CALLS_STOPPED_MESSAGE, CallSwitch, MemorySwitchStore, PostgresSwitchStore, type SwitchStore } from "../admin/switches/switches";

export const SIMULATOR_PREFIX = "sim-";

export type SimulatorCall = { replyTarget: string; attemptId: string; restaurantId: string; transcript: { speaker: "ai" | "shop"; text: string }[]; outcome: string; at: string };

export type LineAgentRuntime = {
  config: LineAgentConfig;
  store: AgentStore;
  /** Agent for the local chat simulator; never sends to LINE. */
  simulator: DiningAgent;
  lineEvents: Pick<DiningAgent, "handleEvent">;
  simulatorEvents: Pick<DiningAgent, "handleEvent">;
  simulatorWelcome?: LineMessage;
  simulatorLine: RecordingLineGateway;
  /** Images uploaded in the simulator, read once by id and then dropped. */
  simulatorImages: Map<string, Buffer>;
  /** Finished simulator calls with transcripts, newest last (memory only). */
  simulatorCalls: SimulatorCall[];
  /** Phase and live transcript of recent calls, for the operations console. */
  board: CallBoard;
  /** Routes a call result to the agent that owns the conversation. */
  finishCall(result: CallFinished): Promise<void>;
  clinicCalls: ClinicCalls | null;
  clinicCallToken: string | null;
  attemptToken(attemptId: string): string;
  /** Numbers operators manage in /admin/phones (same database as the store). */
  callTargets: CallTargetStore;
  /** In-memory view of callTargets that the caller reads; refresh after a write. */
  phoneBook: PhoneBook;
  /** Every AI call attempt for /admin/calls, kept ADMIN_CALL_RECORD_DAYS days. */
  callRecords: CallRecordStore;
  /** Operator switches; "ai_calls" off stops every AI call. */
  switches: SwitchStore;
  callSwitch: CallSwitch;
};

const globalKey = Symbol.for("line-korea-agent.runtime");

function log(event: string, data: Record<string, string | number | boolean | null>): void {
  console.info(JSON.stringify({ at: new Date().toISOString(), event, ...data }));
}

/** Lets the reply gateway trace each event's reply token back to its chat while the event is handled. */
function withReplyFallback(replies: ReplyFallbackGateway, agent: Pick<DiningAgent, "handleEvent">): Pick<DiningAgent, "handleEvent"> {
  return {
    async handleEvent(event) {
      replies.remember(event);
      try {
        await agent.handleEvent(event);
      } finally {
        replies.forget(event);
      }
    },
  };
}

export function getLineAgentRuntime(): LineAgentRuntime {
  const holder = globalThis as unknown as Record<symbol, LineAgentRuntime | undefined>;
  holder[globalKey] ??= createRuntime();
  return holder[globalKey]!;
}

function createRuntime(): LineAgentRuntime {
  const config = readLineAgentConfig(process.env);
  const startedAt = Date.now();
  const offset = config.demoNow ? Date.parse(config.demoNow) - startedAt : 0;
  const clock = () => new Date(Date.now() + offset).toISOString();
  const keyOf = (raw: string) => createHmac("sha256", config.keySecret).update(`line:${raw}`).digest("base64url").slice(0, 32);
  const attemptToken = (attemptId: string) => createHmac("sha256", config.bridge?.secret ?? config.keySecret).update(`attempt:${attemptId}`).digest("base64url");
  const store: AgentStore = config.store === "postgres" ? new PostgresAgentStore(getRuntimeDatabasePool(), { pool: true }) : new MemoryAgentStore();
  if (store instanceof PostgresAgentStore) {
    // Retention (spec §9): drop expired requests, events and aliases hourly.
    const purge = () => void store.purgeExpired(clock()).catch(() => log("line_agent.purge_failed", {}));
    purge();
    setInterval(purge, 60 * 60 * 1000).unref();
  }
  const travel = new RoutedTravelProvider(null);
  // Rehearsals call the same shops as the real demo when an allowlist is set.
  const adminAccess = readAdminAccessConfig(process.env);
  const adminDatabase = config.store === "postgres" && (config.calls !== "off" || adminAccess.token !== null || adminAccess.localBypass)
    ? getRuntimeDatabasePool()
    : null;
  const callTargets: CallTargetStore = adminDatabase ? new PostgresCallTargetStore(adminDatabase, { pool: true }) : new MemoryCallTargetStore();
  const phoneBook = new PhoneBook(callTargets, () => log("admin.phone_book_load_failed", {}));
  phoneBook.start();
  const switches: SwitchStore = adminDatabase ? new PostgresSwitchStore(adminDatabase) : new MemorySwitchStore();
  const callSwitch = new CallSwitch(switches, () => log("admin.switch_load_failed", {}));
  callSwitch.start();
  const callRecords: CallRecordStore = adminDatabase ? new PostgresCallRecordStore(adminDatabase, { pool: true }) : new MemoryCallRecordStore();
  // Real time, not the demo clock: the log shows when calls actually happened.
  const recorder = new CallRecorder(callRecords, { days: readRecordDays(process.env.ADMIN_CALL_RECORD_DAYS), now: () => new Date().toISOString(), log: (event) => log(event, {}) });
  void recorder.purge();
  setInterval(() => void recorder.purge(), 60 * 60 * 1000).unref();
  const hasAllowlist = Object.keys(config.phoneAllowlist).length > 0;
  // The admin list decides for refs it knows; otherwise the env allowlist (and demo- refs in bare rehearsals) apply as before.
  const phoneAllowed = (ref: string) => {
    // Calls switched off in the dashboard: the agent stops offering them.
    if (callSwitch.stopped) return false;
    if (phoneBook.lookup(ref)) return resolvePhone(phoneBook, config.phoneAllowlist, ref) !== null;
    return config.calls === "simulator" && !hasAllowlist ? ref.startsWith("demo-") : ref in config.phoneAllowlist;
  };

  const board = new CallBoard();
  const finishCall = async (result: CallFinished) => {
    board.finished(result.attemptId, "transcript" in result ? result.transcript : null);
    if (result.attemptId.startsWith(CLINIC_CALL_PREFIX)) {
      if (clinicCalls) {
        await recorder.finished(result, null, board.get(result.attemptId));
        await clinicCalls.finish(result);
      }
      return;
    }
    const request = await store.findByAttempt(result.attemptId);
    if (request?.replyTarget.startsWith(SIMULATOR_PREFIX)) await simulator.handleCallFinished(result);
    // Read again: the agent has just classified the call and stored its outcome.
    const settled = await store.findByAttempt(result.attemptId).catch(() => request);
    await recorder.finished(result, settled, board.get(result.attemptId));
  };

  // Every placed call shows on the console board; a call the carrier refused shows as failed.
  const onBoard = (inner: CallPlacer | null): CallPlacer | null =>
    inner && {
      kind: inner.kind,
      place: async (job) => {
        const simulator = inner.kind === "simulator";
        // Speech-paced simulated calls stream their lines like a real call; quick ones are played back.
        board.placed(job.attemptId, job.brief.restaurantNameKo, simulator && config.simulatedCallDelayMs >= 0, simulator);
        const dialled = simulator ? null : resolvePhone(phoneBook, config.phoneAllowlist, job.phoneRef);
        await recorder.started({ attemptId: job.attemptId, phoneRef: job.phoneRef, targetName: job.brief.restaurantNameKo }, inner.kind, dialled);
        try {
          // Asked again right before dialling, so a stop made in another task holds too.
          if (await callSwitch.stoppedNow()) throw new Error(CALLS_STOPPED_MESSAGE);
          const callId = await inner.place(job);
          board.phase(job.attemptId, inner.kind === "simulator" ? "talking" : "ringing");
          await recorder.placed(job.attemptId, callId);
          return callId;
        } catch (error) {
          board.phase(job.attemptId, "failed");
          await recorder.failedToPlace(job.attemptId, error);
          throw error;
        }
      },
    };
  const placer = (): CallPlacer | null => onBoard(carrier());
  const carrier = (): CallPlacer | null => {
    if (config.calls === "simulator") return new SimulatedCallPlacer(finishCall, config.simulatedCallDelayMs, config.simulatedScripts, (attemptId, turns) => board.live(attemptId, turns));
    const phoneFor = (ref: string) => resolvePhone(phoneBook, config.phoneAllowlist, ref);
    if (config.calls === "twilio" && config.twilio && config.bridge) {
      return new TwilioCallPlacer({ ...config.twilio, bridgeHost: config.bridge.host }, phoneFor, attemptToken, statusUrl);
    }
    if (config.calls === "kat" && config.kat && config.bridge) {
      return new KatCloudCallPlacer({ ...config.kat, bridgeHost: config.bridge.host }, phoneFor, attemptToken, statusUrl);
    }
    return null;
  };
  function statusUrl(attemptId: string) {
    return `${config.origin}/api/v1/integrations/voice/attempts/${attemptId}/status?t=${attemptToken(attemptId)}`;
  }

  const simulatorCalls: SimulatorCall[] = [];
  const keepSimulatorCall = (call: SimulatorCall) => {
    if (!call.replyTarget.startsWith(SIMULATOR_PREFIX)) return;
    simulatorCalls.push(call);
    if (simulatorCalls.length > 200) simulatorCalls.splice(0, simulatorCalls.length - 200);
  };
  const simulatorLine = new RecordingLineGateway(clock);
  const simulatorImages = new Map<string, Buffer>();
  const readSimulatorImage = async (id: string) => {
    const image = simulatorImages.get(id);
    simulatorImages.delete(id);
    return image ? readImageText(image) : null;
  };
  const simulator = new DiningAgent({
    store, line: simulatorLine, travel, calls: placer(), clock,
    newId: () => randomUUID().replace(/-/g, ""),
    keyOf, origin: config.origin, phoneAllowed, readImage: readSimulatorImage,
    onCallTranscript: keepSimulatorCall, log,
  });

  const accessToken = config.accessToken;
  const realLine: LineGateway = accessToken ? new LineMessagingClient(accessToken) : new RecordingLineGateway(clock);
  const clinicCallMode = process.env.ANSIM_CLINIC_CALLS;
  const clinicCallToken = clinicCallMode && process.env.LINE_AGENT_KEY_SECRET
    ? createHmac("sha256", config.keySecret).update("ansim:clinic-call-operator").digest("base64url") : null;
  const clinicCarrier = config.calls === "kat" && config.kat && config.bridge
    ? { ...config.kat, bridgeHost: config.bridge.host } : null;
  const clinicTarget = async (clinicRef: string) => {
    if ((await switches.current("ai_calls"))?.enabled === false) return null;
    const targets = (await callTargets.list()).filter((target) =>
      target.kind === "clinic" && target.clinicRef === clinicRef && target.callable && target.consent === "consented"
      && toKoreanDomestic(target.phone) !== null);
    return targets.length === 1 ? targets[0]! : null;
  };
  // "!클리닉 <name>": the one callable clinic with that name in the phone book (switch on).
  const clinicByName = async (name: string) => {
    if ((await switches.current("ai_calls"))?.enabled === false) return null;
    const targets = (await callTargets.list()).filter((target) =>
      target.kind === "clinic" && target.clinicRef !== null && target.callable && target.consent === "consented"
      && toKoreanDomestic(target.phone) !== null
      && (sameClinicName(target.nameKo, name) || (target.nameJa !== null && sameClinicName(target.nameJa, name))));
    return targets.length === 1 ? targets[0]! : null;
  };
  const clinicCalls = clinicCallMode === "operator" && clinicCallToken && adminDatabase && clinicCarrier && accessToken
    ? new ClinicCalls({
      db: adminDatabase, line: realLine, target: clinicTarget, findByName: clinicByName, log: (event) => log(event, {}),
      async place(attemptId, clinicName, clinicRef, phoneRef) {
        const target = await clinicTarget(clinicRef);
        if (!target || target.phoneRef !== phoneRef) throw new CallPlacementRejected(CALLS_STOPPED_MESSAGE);
        const dial = new KatCloudCallPlacer(clinicCarrier, (ref) => ref === target.phoneRef ? target.phone : null, attemptToken, statusUrl);
        board.placed(attemptId, clinicName, false, false);
        await recorder.started({ attemptId, phoneRef, targetName: clinicName }, dial.kind, target.phone);
        try {
          const current = await clinicTarget(clinicRef);
          if (current?.id !== target.id || current?.revision !== target.revision) {
            throw new CallPlacementRejected(CALLS_STOPPED_MESSAGE);
          }
          const callId = await dial.dial(attemptId, phoneRef);
          board.phase(attemptId, "ringing");
          await recorder.placed(attemptId, callId);
        } catch (error) {
          if (error instanceof CallPlacementRejected) {
            board.phase(attemptId, "failed");
            await recorder.failedToPlace(attemptId, error);
          }
          throw error;
        }
      },
    }) : null;
  if (clinicCalls) {
    const sweep = async () => {
      for (const attemptId of await clinicCalls.sweep()) {
        board.finished(attemptId, null);
        await recorder.finished({ attemptId, lost: true }, null, board.get(attemptId));
      }
    };
    setInterval(() => void sweep().catch(() => log("ansim.clinic_call_sweep_failed", {})), 30_000).unref();
  }
  const clinicCallGateway = clinicCallMode === "proxy" && clinicCallToken && accessToken
    ? clinicCallProxy(clinicCallToken, clinicCallOperatorUrl(process.env.ANSIM_CLINIC_CALL_URL)) : undefined;
  const clinics = clinicCatalog(process.env.ANSIM_CLINIC_CATALOG);
  const clinicPilots = clinicPilotCatalog(process.env.ANSIM_CLINIC_PILOT_FILE);
  const sponsors = sponsorCatalog(process.env.ANSIM_SPONSORS);
  // Sponsored broadcast to every friend: the demo trigger phrase, and once a day (local runs only: one process, one timer).
  const sendAd = sponsors ? adBroadcaster({ line: realLine, sponsors, clock, flex: process.env.ANSIM_CARD_STYLE === "flex" }) : null;
  const adTriggerPhrase = process.env.ANSIM_AD_TRIGGER?.trim();
  const adTrigger = sendAd && adTriggerPhrase ? { phrase: adTriggerPhrase, send: sendAd } : undefined;
  const adTime = parseBroadcastTime(process.env.ANSIM_AD_BROADCAST_AT);
  if (sendAd && adTime && config.appEnv !== "production") {
    const daily = dailyAdBroadcast(adTime, sendAd, () => log("ansim.ad_broadcast_failed", {}));
    setInterval(() => void daily.tick(new Date().toISOString()), 30_000).unref();
  }
  const businessDemoUserId = process.env.ANSIM_CLINIC_DEMO_USER_ID?.trim() || null;
  const businessDemoUserHash = process.env.ANSIM_CLINIC_DEMO_USER_SHA256?.trim() || null;
  const beautyBookingLiffId = lineLiffId(process.env.ANSIM_BEAUTY_BOOKING_LIFF_URL);
  const drugs = kusuriLookup(process.env.ANSIM_KUSURI_URL);
  const matching = chikumyeonLookup(process.env.ANSIM_MATCHING_URL);
  const clinicLookup = kurinikkuLookup(process.env.ANSIM_KURINIKKU_URL, process.env.ANSIM_KURINIKKU_TOKEN);
  const clinicPhoto = process.env.ANSIM_CLINIC_VISION === "on"
    ? kurinikkuPhotoLookup(process.env.ANSIM_KURINIKKU_URL, process.env.ANSIM_KURINIKKU_TOKEN) : null;
  const drugPhoto = process.env.ANSIM_KUSURI_OCR === "on" ? drugs?.photo : undefined;
  const readPrivateImage = ansimImageReader(process.env.ANSIM_MAC_OCR_BIN);
  const report = ansimReporter(process.env.ANSIM_MONITOR_PORT, process.env.ANSIM_MONITOR_TOKEN);
  const loadLineImage = (id: string, trace: Trace) =>
    trace.step("download", () => accessToken ? fetchLineImage(id, accessToken) : Promise.resolve(null),
      (result) => result ? "ok" : "empty");
  const loadSimulatorImage = async (id: string) => {
    const image = simulatorImages.get(id);
    simulatorImages.delete(id);
    return image ?? null;
  };
  // Per-user photo state is shared through the database when there is one, so any
  // worker reading the event queue can continue a user's conversation.
  const userStateDb = store instanceof PostgresAgentStore ? getRuntimeDatabasePool() : null;
  const userState: UserStateStore = userStateDb ? new PostgresUserStateStore(userStateDb, config.keySecret) : new MemoryUserStateStore();
  if (userState instanceof PostgresUserStateStore) {
    const purgeState = () => void userState.purgeExpired(Date.now()).catch(() => log("ansim.user_state_purge_failed", {}));
    setInterval(purgeState, 60 * 60 * 1000).unref();
  }
  const clinicSelect = kurinikkuSelect(process.env.ANSIM_KURINIKKU_URL, process.env.ANSIM_KURINIKKU_TOKEN);
  // Real LINE replies fall back to a push when the token is too old or refused.
  const ansimOptions = (line: LineGateway, loadImage: (id: string, trace: Trace) => Promise<Buffer | null>) => ({
    line, store, clock, clinics, drugs, clinicLookup, matching, clinicPhoto, drugPhoto, loadImage, clinicSelect, clinicPilots, sponsors,
    async readImage(id: string, trace: Trace, loaded?: Buffer) {
      const image = loaded ?? await loadImage(id, trace);
      return image ? trace.step("ocr", () => readPrivateImage(image), (result) => result ? "ok" : "empty") : null;
    },
  });
  // verify-bot: with LINE_EVENT_LOG set (never in production) each event and its reply land in a JSON-lines log.
  const lineAgent = (line: LineGateway) => {
    const replies = new ReplyFallbackGateway(line, Date.now, (reason) => log("line.reply_pushed", { reason }));
    return withReplyFallback(replies, new AnsimAgent({
      ...ansimOptions(replies, loadLineImage), clinicCalls: clinicCallGateway, flexCards: process.env.ANSIM_CARD_STYLE === "flex",
      businessDemoAllowed: (userId) => userId === businessDemoUserId
        || (businessDemoUserHash !== null && createHash("sha256").update(userId).digest("hex") === businessDemoUserHash),
      beautyBookingUrl: beautyBookingLiffId ? `https://liff.line.me/${beautyBookingLiffId}` : undefined,
      adTrigger,
      drugDetailLiffId: drugDetailLiffId(process.env.ANSIM_DRUG_DETAIL_LIFF_URL), report, state: userState,
      onPilotEvent: (event) => log("ansim.clinic_pilot", { ...event, simulator: false }),
    }));
  };
  const photoSimulator = process.env.ANSIM_SIMULATOR === "photos"
    ? new AnsimAgent({ ...ansimOptions(simulatorLine, loadSimulatorImage), flexCards: true,
      businessDemoAllowed: () => true,
      beautyBookingUrl: URL.parse("/beauty-booking", config.origin)?.href,
      onPilotEvent: (event) => log("ansim.clinic_pilot", { ...event, simulator: true }), }) : null;
  const runtime: LineAgentRuntime = {
    config, store, simulator, simulatorLine, simulatorImages, simulatorCalls, board, finishCall, clinicCalls, clinicCallToken, attemptToken, callTargets, phoneBook, callRecords, switches, callSwitch,
    lineEvents: config.eventLog ? withEventLog(realLine, lineAgent, appendJsonLine(config.eventLog)) : lineAgent(realLine),
    simulatorEvents: photoSimulator ?? simulator,
    simulatorWelcome: photoSimulator?.welcomeMessage(false, true),
  };
  // After a booking the agent pushes "time to leave" on its own: check every 15 seconds.
  const sweepReminders = async () => {
    const due = await store.listWithPendingReminders(clock()).catch(() => []);
    for (const request of due) {
      if (request.replyTarget.startsWith(SIMULATOR_PREFIX)) await simulator.sendDueReminders(request.id).catch(() => log("line_agent.reminder_failed", {}));
    }
  };
  if (config.simulatorEnabled) setInterval(() => void sweepReminders(), 15_000).unref();
  log("line_agent.started", { calls: config.calls, line: config.accessToken !== null, simulator: config.simulatorEnabled, store: config.store });
  return runtime;
}
