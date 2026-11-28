import { OUTCOME_LABELS, STATUS_LABELS, type CallRecord } from "@/modules/admin/call-records/types";

const CARRIER_LABELS: Record<CallRecord["carrier"], string> = { kat: "KAT", twilio: "Twilio", simulator: "시뮬레이터" };

/** liveLabel: the call board's current phase ("통화 중") while the record is still open. */
export function ResultBadge({ record, liveLabel }: { record: CallRecord; liveLabel?: string | null }) {
  if (record.status === "placing" || record.status === "ringing") return <span className="admin-badge admin-badge-neutral">{liveLabel ?? STATUS_LABELS[record.status]}</span>;
  if (record.status !== "ended") return <span className="admin-badge admin-badge-danger">{STATUS_LABELS[record.status]}</span>;
  const kind = record.outcomeKind ?? "unknown";
  const tone = kind === "confirmed" || kind === "walk_in" ? "admin-badge-ok" : kind === "alternate_offered" || kind === "unknown" ? "admin-badge-warn" : "admin-badge-danger";
  return <span className={`admin-badge ${tone}`}>{OUTCOME_LABELS[kind]}</span>;
}

export function CarrierBadge({ carrier }: { carrier: CallRecord["carrier"] }) {
  return <span className={`admin-badge ${carrier === "simulator" ? "admin-badge-neutral" : "admin-badge-warn"}`}>{CARRIER_LABELS[carrier]}</span>;
}
