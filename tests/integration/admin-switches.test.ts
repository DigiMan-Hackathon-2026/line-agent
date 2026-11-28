import { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertSafeDatabaseTarget } from "../../src/db/config";
import { PostgresSwitchStore } from "../../src/modules/admin/switches/switches";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
assertSafeDatabaseTarget("test", testDatabaseUrl);
const client = new Client({ connectionString: testDatabaseUrl });
const store = new PostgresSwitchStore(client);

describe("PostgreSQL admin switches", () => {
  beforeAll(async () => {
    await client.connect();
    const marker = await client.query("select shobj_description(oid, 'pg_database') as marker from pg_database where datname = current_database()");
    expect(marker.rows[0]?.marker).toBe("digiman:test");
  });
  afterAll(async () => client.end());
  beforeEach(async () => client.query("begin"));
  afterEach(async () => client.query("rollback"));

  it("returns the latest event as the state and keeps the history", async () => {
    expect(await store.current("ai_calls")).toBeNull();
    await store.record("ai_calls", false, "점검", "2026-11-29T05:00:00.000Z");
    await store.record("ai_calls", true, null, "2026-11-29T05:10:00.000Z");
    expect(await store.current("ai_calls")).toMatchObject({ enabled: true, at: "2026-11-29T05:10:00.000Z" });
    expect((await store.history("ai_calls", 5)).map((event) => event.enabled)).toEqual([true, false]);
  });

  it("rejects unknown switches and long reasons", async () => {
    await client.query("savepoint probe");
    await expect(client.query("insert into admin_switch_events (key, enabled, at) values ('everything', false, now())")).rejects.toMatchObject({ constraint: "admin_switch_events_key_ck" });
    await client.query("rollback to savepoint probe");
    await expect(store.record("ai_calls", false, "x".repeat(301), "2026-11-29T05:00:00.000Z")).rejects.toMatchObject({ constraint: "admin_switch_events_reason_ck" });
  });
});
