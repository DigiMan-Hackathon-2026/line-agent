import { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { assertSafeDatabaseTarget } from "../../src/db/config";
import { ClinicCalls, clinicCallResult } from "../../src/modules/ansim/clinic-calls";
import type { CallTarget } from "../../src/modules/admin/call-targets/types";
import { RecordingLineGateway } from "../../src/modules/line-agent/line/client";

const env = process.env.TEST_DATABASE_URL;
assertSafeDatabaseTarget("test", env);
const db = new Client({ connectionString: env });
const clinic = {
  name: "테스트의원", address: "서울 예시로 1",
  opening: { url: "https://www.hira.or.kr/ra/hosp/hospInfoAjax.do?ykiho=TestRef", checkedAt: "2026-11-29" },
};
const confirmed = [
  { speaker: "shop", text: "오전 열 시부터 오후 여섯 시까지 가능해요." },
  { speaker: "ai", text: "통역 시간 확인: 오전 10시부터 오후 6시까지입니다. 맞을까요?" },
  { speaker: "shop", text: "네, 맞습니다." },
] as const;
const target: CallTarget = {
  id: "test-clinic-record", kind: "clinic", clinicRef: "TestRef", phoneRef: "test-clinic",
  nameKo: clinic.name, nameJa: null, phone: "+8220000000", consent: "consented",
  consentNote: "Local fixture", consentedAt: "2026-11-29", callable: true, note: null,
  createdAt: "2026-11-29", updatedAt: "2026-11-29", revision: 1,
};

function setup() {
  const line = new RecordingLineGateway();
  const resolve = vi.fn<() => Promise<CallTarget | null>>().mockResolvedValue(target);
  const place = vi.fn(async () => {});
  const calls = new ClinicCalls({ db, line, target: resolve, place, log: vi.fn() });
  return { calls, line, resolve, place };
}

async function offer(calls: ClinicCalls, user = "user") {
  const action = (await calls.offer(user, clinic))?.action;
  if (!action || action.type !== "postback") throw new Error("Missing clinic call button");
  return action.data.split(":")[2]!;
}

describe("PostgreSQL clinic telephone workflow", () => {
  beforeAll(async () => {
    await db.connect();
    const marker = await db.query("select shobj_description(oid, 'pg_database') as marker from pg_database where datname = current_database()");
    expect(marker.rows[0]?.marker).toBe("digiman:test");
  });
  afterAll(() => db.end());
  beforeEach(() => db.query("begin"));
  afterEach(() => db.query("rollback"));

  it("requires the owner to review the exact branch before a single call and a single result push", async () => {
    const { calls, line, place } = setup();
    const id = await offer(calls);
    await calls.handle("someone else", `ansim-call:review:${id}`, "t1");
    await calls.handle("user", `ansim-call:confirm:${id}`, "t2");
    expect(place).not.toHaveBeenCalled();
    await calls.handle("user", `ansim-call:review:${id}`, "t3");
    expect(JSON.stringify(line.sent.at(-1)?.message)).toContain(clinic.address);
    await calls.handle("user", `ansim-call:confirm:${id}`, "t4");
    await calls.handle("user", `ansim-call:confirm:${id}`, "t5");
    expect(place).toHaveBeenCalledExactlyOnceWith(id, clinic.name, "TestRef", target.phoneRef);
    expect(await calls.instructions(id)).toContain("오늘 일본어 통역");
    await calls.finish({ attemptId: id, transcript: [...confirmed] });
    await calls.finish({ attemptId: id, lost: true });
    expect(await calls.instructions(id)).toBeNull();
    const pushes = line.sent.filter(({ via }) => via === "push");
    expect(pushes).toHaveLength(1);
    expect(pushes[0]?.to).toBe("user");
    expect(JSON.stringify(pushes[0]?.message)).toContain("10:00–18:00");
  });

  it("checks consent again at confirmation and makes cancelled cards unusable", async () => {
    const { calls, resolve, place } = setup();
    const id = await offer(calls);
    await calls.handle("user", `ansim-call:review:${id}`, "t1");
    resolve.mockResolvedValue(null);
    await calls.handle("user", `ansim-call:confirm:${id}`, "t2");
    expect(place).not.toHaveBeenCalled();
    expect(await calls.offer("user", clinic)).toBeUndefined();
    await calls.handle("user", `ansim-call:cancel:${id}`, "t3");
    resolve.mockResolvedValue(target);
    await calls.handle("user", `ansim-call:confirm:${id}`, "t4");
    expect(place).not.toHaveBeenCalled();
  });

  it("keeps results conservative when staff did not confirm the question", () => {
    expect(clinicCallResult(confirmed.slice(0, 2))).toEqual({ status: "unknown" });
    expect(clinicCallResult([...confirmed.slice(0, 2), { speaker: "shop", text: "네, 그런데 내일만 가능해요." }]))
      .toEqual({ status: "unknown" });
    expect(clinicCallResult([
      { speaker: "ai", text: "통역 시간 확인: 오늘 통역 불가입니다. 맞을까요?" },
      { speaker: "shop", text: "맞습니다." },
    ])).toEqual({ status: "unavailable" });
  });

  it("offers a call by phone book name and places it only after yes", async () => {
    const line = new RecordingLineGateway();
    const resolve = vi.fn<() => Promise<CallTarget | null>>().mockResolvedValue(target);
    const findByName = vi.fn<(name: string) => Promise<CallTarget | null>>(async (name) => (name === clinic.name ? target : null));
    const place = vi.fn(async () => {});
    const calls = new ClinicCalls({ db, line, target: resolve, findByName, place, log: vi.fn() });

    const unknown = await calls.offerByName("user", "없는의원");
    expect(JSON.stringify(unknown)).toContain("없는의원");
    expect((await db.query("select count(*)::int n from ansim_clinic_calls")).rows[0].n).toBe(0);

    const card = await calls.offerByName("user", clinic.name);
    expect(JSON.stringify(card)).toContain("전화하시겠습니까");
    const yes = JSON.stringify(card).match(/ansim-call:confirm:(clinic-[\da-f-]{36})/u)?.[1];
    expect(yes).toBeDefined();
    await calls.handle("someone else", `ansim-call:confirm:${yes}`, "t1");
    expect(place).not.toHaveBeenCalled();
    await calls.handle("user", `ansim-call:confirm:${yes}`, "t2");
    expect(place).toHaveBeenCalledExactlyOnceWith(yes, clinic.name, target.clinicRef, target.phoneRef);
  });
});
