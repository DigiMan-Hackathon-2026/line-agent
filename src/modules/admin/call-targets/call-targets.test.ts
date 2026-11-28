import { describe, expect, it } from "vitest";
import { formatKoreanPhone, isMobilePhone, maskKoreanPhone, normalizeKoreanPhone } from "./phone";
import { PhoneBook, resolvePhone } from "./phone-book";
import { MemoryCallTargetStore } from "./store";
import { parseCallTargetForm, type CallTargetInput } from "./types";

// Numbers below use unassignable ranges (0000 exchanges) so a test can never reach a real line.
const now = "2026-11-29T05:00:00.000Z";

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

function input(overrides: Partial<CallTargetInput> = {}): CallTargetInput {
  return {
    phoneRef: "clinic-test", kind: "clinic", nameKo: "테스트의원", nameJa: null, clinicRef: null, phone: "+8220000000",
    consent: "unverified", consentNote: null, callable: false, note: null, ...overrides,
  };
}

describe("Korean phone numbers", () => {
  it("normalizes the ways operators type numbers", () => {
    expect(normalizeKoreanPhone("02-000-0000")).toBe("+8220000000");
    expect(normalizeKoreanPhone("010 0000 0000")).toBe("+821000000000");
    expect(normalizeKoreanPhone("+82 10-0000-0000")).toBe("+821000000000");
    expect(normalizeKoreanPhone("+82 (0)2 000 0000")).toBe("+8220000000");
    expect(normalizeKoreanPhone("031-000-0000")).toBe("+82310000000");
    expect(normalizeKoreanPhone("070-0000-0000")).toBe("+827000000000");
  });

  it("refuses numbers KAT cannot dial", () => {
    expect(normalizeKoreanPhone("1588-0000")).toBeNull();
    expect(normalizeKoreanPhone("+81 3-0000-0000")).toBeNull();
    expect(normalizeKoreanPhone("119")).toBeNull();
    expect(normalizeKoreanPhone("02-000-000a")).toBeNull();
    expect(normalizeKoreanPhone("")).toBeNull();
  });

  it("shows numbers in the domestic form and masks the middle", () => {
    expect(formatKoreanPhone("+8220000000")).toBe("02-000-0000");
    expect(formatKoreanPhone("+82200000000")).toBe("02-0000-0000");
    expect(formatKoreanPhone("+821000000000")).toBe("010-0000-0000");
    expect(maskKoreanPhone("+821000001234")).toBe("010-****-1234");
    expect(maskKoreanPhone("+8220001234")).toBe("02-***-1234");
    expect(isMobilePhone("+821000000000")).toBe(true);
    expect(isMobilePhone("+8220000000")).toBe(false);
  });
});

describe("call target form", () => {
  const valid = { phoneRef: "Clinic-Test", kind: "clinic", nameKo: " 테스트  의원 ", phone: "02-000-0000", consent: "unverified" };

  it("reads a valid form", () => {
    const parsed = parseCallTargetForm(form(valid));
    expect(parsed.errors).toBeNull();
    expect(parsed.input).toMatchObject({ phoneRef: "clinic-test", nameKo: "테스트 의원", phone: "+8220000000", callable: false, nameJa: null });
  });

  it("will not turn calls on without recorded consent", () => {
    expect(parseCallTargetForm(form({ ...valid, callable: "on" })).errors).toMatchObject({ callable: expect.any(String) });
    expect(parseCallTargetForm(form({ ...valid, consent: "consented" })).errors).toMatchObject({ consentNote: expect.any(String) });
    const ok = parseCallTargetForm(form({ ...valid, consent: "consented", consentNote: "원무과, 11/29 전화로 동의", callable: "on" }));
    expect(ok.input?.callable).toBe(true);
  });

  it("names every bad field", () => {
    const parsed = parseCallTargetForm(form({ phoneRef: "한글", kind: "bank", nameKo: "", phone: "1588-0000", consent: "maybe" }));
    expect(Object.keys(parsed.errors ?? {}).sort()).toEqual(["consent", "kind", "nameKo", "phone", "phoneRef"]);
  });
});

describe("memory call target store", () => {
  it("keeps refs unique, checks revisions and logs masked changes", async () => {
    const store = new MemoryCallTargetStore();
    const created = await store.create("target0001", input(), now);
    expect(created.ok).toBe(true);
    expect((await store.create("target0002", input(), now)).ok).toBe(false);

    const consented = await store.update("target0001", input({ consent: "consented", consentNote: "동의", callable: true, phone: "+8220001234" }), 1, "2026-11-29T05:10:00.000Z");
    expect(consented.ok && consented.target).toMatchObject({ revision: 2, callable: true, consentedAt: "2026-11-29T05:10:00.000Z" });
    expect(await store.update("target0001", input(), 1, now)).toEqual({ ok: false, reason: "conflict" });

    const revoked = await store.update("target0001", input({ consent: "revoked", callable: true }), 2, now);
    expect(revoked.ok && revoked.target).toMatchObject({ callable: false, consentedAt: null });

    const log = await store.changes(10);
    expect(log.map((change) => change.action)).toEqual(["update", "update", "create"]);
    expect(log[1]?.summary).toContain("02-***-0000 → 02-***-1234");
    expect(log.every((change) => !change.summary.includes("0001234"))).toBe(true);

    expect((await store.remove("target0001", 2, now)).ok).toBe(false);
    expect((await store.remove("target0001", 3, now)).ok).toBe(true);
    expect(await store.list()).toEqual([]);
  });
});

describe("phone book", () => {
  it("lets the admin list override the env allowlist", async () => {
    const store = new MemoryCallTargetStore();
    await store.create("target0001", input({ phoneRef: "demo-shop-a", consent: "consented", consentNote: "팀원 동의", callable: true, phone: "+821000000001" }), now);
    await store.create("target0002", input({ phoneRef: "demo-shop-b", consent: "consented", consentNote: "팀원 동의", callable: false }), now);
    const book = new PhoneBook(store);
    const env = { "demo-shop-a": "+821000000009", "demo-shop-b": "+821000000008", "demo-shop-c": "+821000000007" };

    expect(resolvePhone(book, env, "demo-shop-a")).toBeNull();
    await book.refresh();
    expect(resolvePhone(book, env, "demo-shop-a")).toBe("+821000000001");
    expect(resolvePhone(book, env, "demo-shop-b")).toBeNull(); // switched off in the dashboard
    expect(resolvePhone(book, env, "demo-shop-c")).toBe("+821000000007"); // only in env
    expect(resolvePhone(book, env, "unknown")).toBeNull();
  });

  it("blocks calls during a phone book outage and resumes after a successful reload", async () => {
    const store = new MemoryCallTargetStore();
    await store.create("target0001", input({ consent: "consented", consentNote: "동의", callable: true }), now);
    const errors: unknown[] = [];
    const book = new PhoneBook(store, (error) => errors.push(error));
    const list = store.list.bind(store);
    await book.refresh();
    store.list = async () => {
      throw new Error("database down");
    };
    await book.refresh();
    await book.refresh();
    expect(errors).toHaveLength(1);
    expect(resolvePhone(book, { "clinic-test": "+8220000000" }, "clinic-test")).toBeNull();
    store.list = list;
    await book.refresh();
    expect(book.lookup("clinic-test")).toEqual({ state: "callable", phone: "+8220000000" });
  });
});
