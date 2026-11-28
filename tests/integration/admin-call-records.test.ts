import { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertSafeDatabaseTarget } from "../../src/db/config";
import { PostgresCallRecordStore } from "../../src/modules/admin/call-records/postgres-store";
import type { CallRecordFinish } from "../../src/modules/admin/call-records/types";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
assertSafeDatabaseTarget("test", testDatabaseUrl);
const client = new Client({ connectionString: testDatabaseUrl });
const store = new PostgresCallRecordStore(client);
const now = "2026-11-29T05:00:00.000Z";

function finish(overrides: Partial<CallRecordFinish> = {}): CallRecordFinish {
  return {
    attemptId: "attempt0001", requestId: "req00000001", status: "ended", outcomeKind: "confirmed", outcomeSummary: "19시 2명 확정", offeredTime: null,
    confirmedTime: "19:00", partySize: 2, transcript: [{ speaker: "ai", text: "안녕하세요" }, { speaker: "shop", text: "네" }],
    answeredAt: "2026-11-29T05:00:05.000Z", endedAt: "2026-11-29T05:01:00.000Z", ...overrides,
  };
}

async function start(attemptId: string, phoneRef = "clinic-test") {
  await store.start({ attemptId, phoneRef, targetName: "테스트의원", phoneMasked: "02-***-0000", carrier: "kat", placedAt: now, expiresAt: "2026-12-29T05:00:00.000Z" });
}

describe("PostgreSQL admin call records", () => {
  beforeAll(async () => {
    await client.connect();
    const marker = await client.query("select shobj_description(oid, 'pg_database') as marker from pg_database where datname = current_database()");
    expect(marker.rows[0]?.marker).toBe("digiman:test");
  });
  afterAll(async () => client.end());
  beforeEach(async () => client.query("begin"));
  afterEach(async () => client.query("rollback"));

  it("records a call from placing to its result, once", async () => {
    await start("attempt0001");
    await start("attempt0001"); // repeated start is ignored
    await store.placed("attempt0001", "kat-1");
    expect(await store.get("attempt0001")).toMatchObject({ status: "ringing", providerCallId: "kat-1", transcript: [] });

    await store.finish(finish());
    const done = await store.get("attempt0001");
    expect(done).toMatchObject({ status: "ended", outcomeKind: "confirmed", confirmedTime: "19:00", partySize: 2, answeredAt: "2026-11-29T05:00:05.000Z" });
    expect(done?.transcript).toHaveLength(2);

    await store.finish(finish({ status: "lost", transcript: [], outcomeKind: null }));
    expect((await store.get("attempt0001"))?.status).toBe("ended");
  });

  it("filters, counts and purges", async () => {
    await start("attempt0001", "clinic-a");
    await store.finish(finish());
    await start("attempt0002", "clinic-b");
    await store.failedToPlace("attempt0002", "KAT Cloud refused the call (400)", now);
    await start("attempt0003", "clinic-b");

    expect((await store.list({ limit: 10 })).length).toBe(3);
    expect((await store.list({ phoneRef: "clinic-b", limit: 10 })).map((record) => record.attemptId).sort()).toEqual(["attempt0002", "attempt0003"]);
    expect((await store.list({ outcome: "failed", limit: 10 })).map((record) => record.attemptId)).toEqual(["attempt0002"]);
    expect((await store.list({ outcome: "confirmed", limit: 10 })).map((record) => record.attemptId)).toEqual(["attempt0001"]);
    expect(await store.stats("2026-11-29T00:00:00.000Z")).toEqual({ total: 3, connected: 1, confirmed: 1, failed: 1 });
    expect(await store.stats("2026-11-30T00:00:00.000Z")).toEqual({ total: 0, connected: 0, confirmed: 0, failed: 0 });

    expect(await store.purge("2026-12-29T05:00:00.000Z")).toBe(3);
    expect(await store.list({ limit: 10 })).toEqual([]);
  });
});
