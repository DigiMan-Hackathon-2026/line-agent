import { describe, expect, it } from "vitest";
import type { BoardCall } from "../../line-agent/call-board";
import type { CallAttempt, DiningRequest } from "../../line-agent/types";
import { CallRecorder, finishFrom, maskAnyPhone, readRecordDays } from "./recorder";
import { MemoryCallRecordStore } from "./store";

const now = "2026-11-29T05:00:00.000Z";

function request(attempt: Partial<CallAttempt> = {}): DiningRequest {
  return {
    id: "req00000001",
    attempts: [{ id: "attempt0001", approvalId: "a1", candidateId: "c1", ordinal: 1, status: "finished", providerCallId: "kat-1", startedAt: now, finishedAt: now, outcome: null, ...attempt }],
  } as DiningRequest;
}

function board(overrides: Partial<BoardCall> = {}): BoardCall {
  return { attemptId: "attempt0001", restaurantNameKo: "테스트의원", phase: "ended", placedAt: Date.parse(now), answeredAt: null, endedAt: null, turns: [], simulated: false, readAloud: false, ...overrides };
}

function recorder(store = new MemoryCallRecordStore(), clock = () => now) {
  const events: string[] = [];
  return { store, events, recorder: new CallRecorder(store, { days: 30, now: clock, log: (event) => events.push(event) }) };
}

describe("call record helpers", () => {
  it("reads the retention days and masks numbers", () => {
    expect(readRecordDays(undefined)).toBe(30);
    expect(readRecordDays("7")).toBe(7);
    expect(readRecordDays("0")).toBe(30);
    expect(readRecordDays("abc")).toBe(30);
    expect(maskAnyPhone("+821000001234")).toBe("010-****-1234");
    expect(maskAnyPhone("+15550001234")).toBe("***-1234");
    expect(maskAnyPhone(null)).toBeNull();
  });

  it("takes the outcome the agent stored and the transcript it heard", () => {
    const outcome = { kind: "confirmed" as const, offeredTime: null, confirmedTime: "19:00", partySize: 2, depositRequired: false, bookingRequested: true, summaryKo: "19시 2명 예약 확정" };
    const turns = [{ speaker: "ai" as const, text: "안녕하세요" }, { speaker: "shop" as const, text: "네 가능합니다" }];
    const finish = finishFrom({ attemptId: "attempt0001", transcript: turns }, request({ outcome }), board({ answeredAt: Date.parse(now) }), now);
    expect(finish).toMatchObject({ status: "ended", outcomeKind: "confirmed", confirmedTime: "19:00", partySize: 2, requestId: "req00000001", answeredAt: now });
    expect(finish.transcript).toEqual(turns);
  });

  it("tells an unanswered call from a lost result", () => {
    expect(finishFrom({ attemptId: "attempt0001", transcript: [] }, request(), board(), now).status).toBe("not_connected");
    expect(finishFrom({ attemptId: "attempt0001", failed: true }, request(), board(), now).status).toBe("not_connected");
    expect(finishFrom({ attemptId: "attempt0001", lost: true }, request(), board({ answeredAt: Date.parse(now) }), now).status).toBe("lost");
    // A live transcript on the board counts even if the final report had none.
    const live = finishFrom({ attemptId: "attempt0001", transcript: [] }, null, board({ turns: [{ speaker: "shop", text: "여보세요" }] }), now);
    expect(live).toMatchObject({ status: "ended", requestId: null, outcomeKind: null });
  });
});

describe("call recorder", () => {
  it("follows a call from placing to its result and ignores repeats", async () => {
    const { store, recorder: log } = recorder();
    await log.started({ attemptId: "attempt0001", phoneRef: "clinic-test", targetName: "테스트의원" }, "kat", "+8220001234");
    expect(await store.get("attempt0001")).toMatchObject({ status: "placing", phoneMasked: "02-***-1234", expiresAt: "2026-12-29T05:00:00.000Z" });
    await log.placed("attempt0001", "kat-1");
    expect((await store.get("attempt0001"))?.status).toBe("ringing");

    await log.finished({ attemptId: "attempt0001", lost: true }, request(), board({ answeredAt: Date.parse(now) }));
    expect((await store.get("attempt0001"))?.status).toBe("lost");
    // The bridge's late transcript still fills in a lost call…
    await log.finished({ attemptId: "attempt0001", transcript: [{ speaker: "shop", text: "네" }] }, request(), board());
    expect((await store.get("attempt0001"))?.status).toBe("ended");
    // …but nothing overwrites a finished one.
    await log.finished({ attemptId: "attempt0001", lost: true }, request(), board());
    expect((await store.get("attempt0001"))?.transcript).toEqual([{ speaker: "shop", text: "네" }]);
  });

  it("records calls the carrier refused, filters and counts them", async () => {
    const { store, recorder: log } = recorder();
    await log.started({ attemptId: "attempt0001", phoneRef: "clinic-a", targetName: "A의원" }, "kat", "+8220000000");
    await log.failedToPlace("attempt0001", new Error("KAT Cloud refused the call (400)"));
    await log.started({ attemptId: "attempt0002", phoneRef: "clinic-b", targetName: "B의원" }, "simulator", null);
    await log.finished(
      { attemptId: "attempt0002", transcript: [{ speaker: "shop", text: "네" }] },
      request({ id: "attempt0002", outcome: { kind: "confirmed", offeredTime: null, confirmedTime: "19:00", partySize: 2, depositRequired: false, bookingRequested: true, summaryKo: "확정" } }),
      null,
    );
    expect(await store.get("attempt0001")).toMatchObject({ status: "failed_to_place", error: "KAT Cloud refused the call (400)" });
    expect((await store.list({ outcome: "failed", limit: 10 })).map((record) => record.attemptId)).toEqual(["attempt0001"]);
    expect((await store.list({ outcome: "confirmed", limit: 10 })).map((record) => record.attemptId)).toEqual(["attempt0002"]);
    expect((await store.list({ phoneRef: "clinic-b", limit: 10 })).length).toBe(1);
    expect(await store.stats("2026-11-29T00:00:00.000Z")).toEqual({ total: 2, connected: 1, confirmed: 1, failed: 1 });
  });

  it("purges expired records and never throws into the call", async () => {
    let clock = now;
    const { store, events, recorder: log } = recorder(new MemoryCallRecordStore(), () => clock);
    await log.started({ attemptId: "attempt0001", phoneRef: "clinic-a", targetName: "A의원" }, "kat", null);
    clock = "2026-12-29T05:00:00.000Z";
    await log.purge();
    expect(await store.get("attempt0001")).toBeNull();

    store.start = async () => {
      throw new Error("database down");
    };
    await expect(log.started({ attemptId: "attempt0002", phoneRef: "clinic-a", targetName: "A의원" }, "kat", null)).resolves.toBeUndefined();
    expect(events).toEqual(["admin.call_record_failed"]);
  });
});
