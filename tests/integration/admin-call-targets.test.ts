import { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { assertSafeDatabaseTarget } from "../../src/db/config";
import { PostgresCallTargetStore } from "../../src/modules/admin/call-targets/postgres-store";
import type { CallTargetInput } from "../../src/modules/admin/call-targets/types";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
assertSafeDatabaseTarget("test", testDatabaseUrl);
const client = new Client({ connectionString: testDatabaseUrl });
const store = new PostgresCallTargetStore(client);
const now = "2026-11-29T05:00:00.000Z";

// Unassignable 0000 exchanges only.
function input(overrides: Partial<CallTargetInput> = {}): CallTargetInput {
  return {
    phoneRef: "clinic-test", kind: "clinic", nameKo: "테스트의원", nameJa: "テスト医院", clinicRef: null, phone: "+8220000000",
    consent: "unverified", consentNote: null, callable: false, note: null, ...overrides,
  };
}

async function rejects(statement: string, values: unknown[]): Promise<string | undefined> {
  await client.query("savepoint probe");
  try {
    await client.query(statement, values);
    return undefined;
  } catch (error) {
    return (error as { constraint?: string }).constraint;
  } finally {
    await client.query("rollback to savepoint probe");
  }
}

describe("PostgreSQL admin call targets", () => {
  beforeAll(async () => {
    await client.connect();
    const marker = await client.query("select shobj_description(oid, 'pg_database') as marker from pg_database where datname = current_database()");
    expect(marker.rows[0]?.marker).toBe("digiman:test");
  });
  afterAll(async () => client.end());
  beforeEach(async () => client.query("begin"));
  afterEach(async () => client.query("rollback"));

  it("creates, updates with compare-and-set and logs each change", async () => {
    const created = await store.create("target0001", input(), now);
    expect(created.ok).toBe(true);
    expect(await store.get("target0001")).toMatchObject({ phoneRef: "clinic-test", revision: 1, consentedAt: null });

    const later = "2026-11-29T05:10:00.000Z";
    const updated = await store.update("target0001", input({ consent: "consented", consentNote: "원무과 동의", callable: true }), 1, later);
    expect(updated.ok && updated.target).toMatchObject({ revision: 2, callable: true, consentedAt: later });
    expect(await store.update("target0001", input(), 1, later)).toEqual({ ok: false, reason: "conflict" });
    expect(await store.update("missing0001", input(), 1, later)).toEqual({ ok: false, reason: "not_found" });

    const listed = await store.list();
    expect(listed.map((target) => [target.phoneRef, target.callable])).toEqual([["clinic-test", true]]);
    const log = await store.changes(5);
    expect(log.map((change) => change.action)).toEqual(["update", "create"]);
    expect(log[0]?.summary).toContain("AI 전화 켬");

    expect((await store.remove("target0001", 1, later)).ok).toBe(false);
    expect((await store.remove("target0001", 2, later)).ok).toBe(true);
    expect((await store.changes(1))[0]?.action).toBe("delete");
  });

  it("enforces consent and number rules in the database too", async () => {
    await store.create("target0001", input(), now);
    const insert = "insert into admin_call_targets (id, phone_ref, kind, name_ko, phone, consent, consented_at, callable, revision, created_at, updated_at) values ($1, $2, 'clinic', '의원', $3, $4, $5, $6, 1, now(), now())";
    expect(await rejects(insert, ["target0002", "clinic-a", "+8220000000", "unverified", null, true])).toBe("admin_call_targets_callable_ck");
    expect(await rejects(insert, ["target0002", "clinic-a", "+8220000000", "consented", null, false])).toBe("admin_call_targets_consented_at_ck");
    expect(await rejects(insert, ["target0002", "clinic-a", "+81300000000", "unverified", null, false])).toBe("admin_call_targets_phone_ck");
    expect(await rejects(insert, ["target0002", "clinic-test", "+8220000000", "unverified", null, false])).toBe("admin_call_targets_phone_ref_uq");
  });
});
