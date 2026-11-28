import { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertSafeDatabaseTarget } from "../../src/db/config";
import { PostgresUserStateStore } from "../../src/modules/ansim/user-state";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
assertSafeDatabaseTarget("test", testDatabaseUrl);
const client = new Client({ connectionString: testDatabaseUrl });
const store = new PostgresUserStateStore(client, "test-key-secret-for-user-state-hashing");
const now = Date.parse("2026-11-29T05:00:00.000Z");

describe("PostgreSQL Ansim user state", () => {
  beforeAll(async () => {
    await client.connect();
    const marker = await client.query("select shobj_description(oid, 'pg_database') as marker from pg_database where datname = current_database()");
    expect(marker.rows[0]?.marker).toBe("digiman:test");
  });
  afterAll(async () => client.end());
  beforeEach(async () => client.query("begin"));
  afterEach(async () => client.query("rollback"));

  it("keeps one value per user and kind, replaces it, and hides it once expired", async () => {
    await store.set("photo", "Uuser", { token: "a", kind: "drug" }, now + 60_000);
    await store.set("photo", "Uuser", { token: "b", kind: "clinic" }, now + 60_000);
    await store.set("clinic_offer", "Uuser", { id: "offer" }, now + 60_000);
    expect(await store.get("photo", "Uuser", now)).toEqual({ token: "b", kind: "clinic" });
    expect(await store.get("clinic_offer", "Uuser", now)).toEqual({ id: "offer" });
    expect(await store.get("photo", "Uother", now)).toBeNull();
    expect(await store.get("photo", "Uuser", now + 60_000)).toBeNull();

    await store.delete("photo", "Uuser");
    expect(await store.get("photo", "Uuser", now)).toBeNull();
    expect(await store.purgeExpired(now + 60_000)).toBe(1);
  });

  it("stores only a keyed hash of the LINE user id", async () => {
    await store.set("photo", "U1234567890abcdef", { token: "a" }, now + 60_000);
    const rows = await client.query<{ user_key: string }>("select user_key from ansim_user_state");
    expect(rows.rows.map((row) => row.user_key)).toEqual([expect.stringMatching(/^[A-Za-z0-9_-]{43}$/)]);
    expect(rows.rows[0]!.user_key).not.toContain("U1234567890abcdef");
  });
});
