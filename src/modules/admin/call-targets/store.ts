// Storage for the KAT call list. Writes use the row revision so two operators
// editing the same number cannot silently overwrite each other.
import { CONSENT_LABELS, KIND_LABELS, type CallTarget, type CallTargetChange, type CallTargetInput } from "./types";
import { maskKoreanPhone } from "./phone";

export type WriteResult = { ok: true; target: CallTarget } | { ok: false; reason: "duplicate_ref" | "conflict" | "not_found" };

export interface CallTargetStore {
  list(): Promise<CallTarget[]>;
  get(id: string): Promise<CallTarget | null>;
  create(id: string, input: CallTargetInput, now: string): Promise<WriteResult>;
  update(id: string, input: CallTargetInput, expectedRevision: number, now: string): Promise<WriteResult>;
  remove(id: string, expectedRevision: number, now: string): Promise<{ ok: boolean }>;
  changes(limit: number): Promise<CallTargetChange[]>;
}

/** Applies an edit, keeping consentedAt only while the number stays consented. */
export function applyInput(previous: CallTarget | null, id: string, input: CallTargetInput, now: string): CallTarget {
  const consented = input.consent === "consented";
  return {
    id,
    ...input,
    callable: consented && input.callable,
    consentedAt: consented ? (previous?.consent === "consented" ? previous.consentedAt : now) : null,
    revision: (previous?.revision ?? 0) + 1,
    createdAt: previous?.createdAt ?? now,
    updatedAt: now,
  };
}

/** One line for the change log; phone numbers appear masked. */
export function describeChange(previous: CallTarget | null, next: CallTarget | null): string {
  if (!previous && next) return `추가: ${next.nameKo} (${KIND_LABELS[next.kind]}, ${maskKoreanPhone(next.phone)}, ${CONSENT_LABELS[next.consent]}${next.callable ? ", AI 전화 켬" : ""})`;
  if (previous && !next) return `삭제: ${previous.nameKo} (${maskKoreanPhone(previous.phone)})`;
  if (!previous || !next) return "";
  const parts: string[] = [];
  if (previous.nameKo !== next.nameKo) parts.push(`이름 ${previous.nameKo} → ${next.nameKo}`);
  if (previous.phoneRef !== next.phoneRef) parts.push(`참조 ${previous.phoneRef} → ${next.phoneRef}`);
  if (previous.kind !== next.kind) parts.push(`구분 ${KIND_LABELS[previous.kind]} → ${KIND_LABELS[next.kind]}`);
  if (previous.phone !== next.phone) parts.push(`번호 ${maskKoreanPhone(previous.phone)} → ${maskKoreanPhone(next.phone)}`);
  if (previous.consent !== next.consent) parts.push(`동의 ${CONSENT_LABELS[previous.consent]} → ${CONSENT_LABELS[next.consent]}`);
  if (previous.callable !== next.callable) parts.push(next.callable ? "AI 전화 켬" : "AI 전화 끔");
  if (previous.consentNote !== next.consentNote) parts.push("동의 메모 수정");
  if (previous.nameJa !== next.nameJa || previous.clinicRef !== next.clinicRef || previous.note !== next.note) parts.push("기타 정보 수정");
  return `${next.nameKo}: ${parts.length > 0 ? parts.join(", ") : "변경 없음"}`;
}

export class MemoryCallTargetStore implements CallTargetStore {
  private readonly targets = new Map<string, CallTarget>();
  private readonly log: CallTargetChange[] = [];

  async list(): Promise<CallTarget[]> {
    return [...this.targets.values()].sort(byKindThenName);
  }

  async get(id: string): Promise<CallTarget | null> {
    return this.targets.get(id) ?? null;
  }

  async create(id: string, input: CallTargetInput, now: string): Promise<WriteResult> {
    if (this.targets.has(id) || this.refTaken(input.phoneRef, null)) return { ok: false, reason: "duplicate_ref" };
    const target = applyInput(null, id, input, now);
    this.targets.set(id, target);
    this.record(target.id, target.phoneRef, "create", describeChange(null, target), now);
    return { ok: true, target };
  }

  async update(id: string, input: CallTargetInput, expectedRevision: number, now: string): Promise<WriteResult> {
    const previous = this.targets.get(id);
    if (!previous) return { ok: false, reason: "not_found" };
    if (previous.revision !== expectedRevision) return { ok: false, reason: "conflict" };
    if (this.refTaken(input.phoneRef, id)) return { ok: false, reason: "duplicate_ref" };
    const target = applyInput(previous, id, input, now);
    this.targets.set(id, target);
    this.record(id, target.phoneRef, "update", describeChange(previous, target), now);
    return { ok: true, target };
  }

  async remove(id: string, expectedRevision: number, now: string): Promise<{ ok: boolean }> {
    const previous = this.targets.get(id);
    if (!previous || previous.revision !== expectedRevision) return { ok: false };
    this.targets.delete(id);
    this.record(id, previous.phoneRef, "delete", describeChange(previous, null), now);
    return { ok: true };
  }

  async changes(limit: number): Promise<CallTargetChange[]> {
    return this.log.slice(-limit).reverse();
  }

  private refTaken(phoneRef: string, exceptId: string | null): boolean {
    return [...this.targets.values()].some((target) => target.phoneRef === phoneRef && target.id !== exceptId);
  }

  private record(targetId: string, phoneRef: string, action: CallTargetChange["action"], summary: string, at: string): void {
    this.log.push({ id: this.log.length + 1, targetId, phoneRef, action, summary, at });
    if (this.log.length > 500) this.log.splice(0, this.log.length - 500);
  }
}

export function byKindThenName(a: CallTarget, b: CallTarget): number {
  return a.kind.localeCompare(b.kind) || a.nameKo.localeCompare(b.nameKo, "ko");
}
