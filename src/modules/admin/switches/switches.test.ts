import { describe, expect, it } from "vitest";
import { CallSwitch, MemorySwitchStore } from "./switches";

describe("AI call switch", () => {
  it("is on until someone switches it off, and keeps the history", async () => {
    const store = new MemorySwitchStore();
    const calls = new CallSwitch(store);
    expect(await calls.stoppedNow()).toBe(false);

    await store.record("ai_calls", false, "잘못 걸린 전화 확인", "2026-11-29T05:00:00.000Z");
    expect(calls.stopped).toBe(false); // the cached answer waits for a reload…
    expect(await calls.stoppedNow()).toBe(true); // …the check before dialling does not
    expect(calls.stopped).toBe(true);

    await store.record("ai_calls", true, null, "2026-11-29T05:10:00.000Z");
    await calls.refresh();
    expect(calls.stopped).toBe(false);
    expect((await store.history("ai_calls", 5)).map((event) => [event.enabled, event.reason])).toEqual([
      [true, null],
      [false, "잘못 걸린 전화 확인"],
    ]);
  });

  it("keeps the last known state when the store cannot answer, and reports once", async () => {
    const store = new MemorySwitchStore();
    await store.record("ai_calls", false, "점검", "2026-11-29T05:00:00.000Z");
    const errors: unknown[] = [];
    const calls = new CallSwitch(store, (error) => errors.push(error));
    await calls.refresh();
    store.current = async () => {
      throw new Error("database down");
    };
    expect(await calls.stoppedNow()).toBe(true);
    expect(await calls.stoppedNow()).toBe(true);
    expect(errors).toHaveLength(1);
  });
});
