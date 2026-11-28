import { sql } from "drizzle-orm";
import { bigserial, boolean, check, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

// Admin dashboard: the phone numbers the KAT AI caller may dial. A number is
// callable only after its owner agreed to AI calls (the check below), and every
// change leaves a row in the change log with the number masked.

export const adminCallTargets = pgTable(
  "admin_call_targets",
  {
    id: text("id").primaryKey(),
    phoneRef: text("phone_ref").notNull(),
    kind: text("kind").notNull(),
    nameKo: text("name_ko").notNull(),
    nameJa: text("name_ja"),
    clinicRef: text("clinic_ref"),
    phone: text("phone").notNull(),
    consent: text("consent").notNull(),
    consentNote: text("consent_note"),
    consentedAt: timestamp("consented_at", { withTimezone: true }),
    callable: boolean("callable").notNull().default(false),
    note: text("note"),
    revision: integer("revision").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    uniqueIndex("admin_call_targets_phone_ref_uq").on(table.phoneRef),
    check("admin_call_targets_id_ck", sql`${table.id} ~ '^[A-Za-z0-9_-]{8,64}$'`),
    check("admin_call_targets_phone_ref_ck", sql`${table.phoneRef} ~ '^[a-z0-9][a-z0-9-]{1,62}$'`),
    check("admin_call_targets_kind_ck", sql`${table.kind} in ('clinic', 'pharmacy', 'restaurant', 'test')`),
    check("admin_call_targets_phone_ck", sql`${table.phone} ~ '^\\+82[1-9][0-9]{7,9}$'`),
    check("admin_call_targets_consent_ck", sql`${table.consent} in ('unverified', 'consented', 'revoked')`),
    check("admin_call_targets_callable_ck", sql`not ${table.callable} or ${table.consent} = 'consented'`),
    check("admin_call_targets_consented_at_ck", sql`(${table.consent} = 'consented') = (${table.consentedAt} is not null)`),
    check("admin_call_targets_revision_ck", sql`${table.revision} >= 1`),
  ],
);

export const adminCallTargetChanges = pgTable(
  "admin_call_target_changes",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    targetId: text("target_id").notNull(),
    phoneRef: text("phone_ref").notNull(),
    action: text("action").notNull(),
    summary: text("summary").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull(),
  },
  (table) => [
    check("admin_call_target_changes_action_ck", sql`${table.action} in ('create', 'update', 'delete')`),
    index("admin_call_target_changes_at_idx").on(table.at),
  ],
);

// One row per AI call attempt for the admin call log. It outlives the dining
// request (which expires within hours) and is purged at expires_at.
export const adminCallRecords = pgTable(
  "admin_call_records",
  {
    attemptId: text("attempt_id").primaryKey(),
    requestId: text("request_id"),
    phoneRef: text("phone_ref").notNull(),
    targetName: text("target_name").notNull(),
    phoneMasked: text("phone_masked"),
    carrier: text("carrier").notNull(),
    providerCallId: text("provider_call_id"),
    status: text("status").notNull(),
    outcomeKind: text("outcome_kind"),
    outcomeSummary: text("outcome_summary"),
    offeredTime: text("offered_time"),
    confirmedTime: text("confirmed_time"),
    partySize: integer("party_size"),
    transcript: jsonb("transcript").$type<{ speaker: "ai" | "shop"; text: string }[]>().notNull().default(sql`'[]'::jsonb`),
    error: text("error"),
    placedAt: timestamp("placed_at", { withTimezone: true }).notNull(),
    answeredAt: timestamp("answered_at", { withTimezone: true }),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    check("admin_call_records_attempt_id_ck", sql`${table.attemptId} ~ '^[A-Za-z0-9_-]{8,64}$'`),
    check("admin_call_records_carrier_ck", sql`${table.carrier} in ('simulator', 'kat', 'twilio')`),
    check("admin_call_records_status_ck", sql`${table.status} in ('placing', 'ringing', 'ended', 'not_connected', 'lost', 'failed_to_place')`),
    check(
      "admin_call_records_outcome_ck",
      sql`${table.outcomeKind} is null or ${table.outcomeKind} in ('no_answer', 'declined', 'alternate_offered', 'confirmed', 'walk_in', 'unknown')`,
    ),
    check("admin_call_records_transcript_ck", sql`jsonb_typeof(${table.transcript}) = 'array'`),
    index("admin_call_records_placed_idx").on(table.placedAt),
    index("admin_call_records_ref_idx").on(table.phoneRef, table.placedAt),
    index("admin_call_records_expires_idx").on(table.expiresAt),
  ],
);

// Operator switches (for now only "ai_calls"). Append-only: the latest row per
// key is the current state, and the rows before it are the history.
export const adminSwitchEvents = pgTable(
  "admin_switch_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    key: text("key").notNull(),
    enabled: boolean("enabled").notNull(),
    reason: text("reason"),
    at: timestamp("at", { withTimezone: true }).notNull(),
  },
  (table) => [
    check("admin_switch_events_key_ck", sql`${table.key} in ('ai_calls')`),
    check("admin_switch_events_reason_ck", sql`${table.reason} is null or char_length(${table.reason}) <= 300`),
    index("admin_switch_events_key_idx").on(table.key, table.at),
  ],
);

export const ansimClinicCalls = pgTable("ansim_clinic_calls", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  clinicRef: text("clinic_ref").notNull(),
  clinicName: text("clinic_name").notNull(),
  address: text("address").notNull(),
  phoneRef: text("phone_ref").notNull(),
  state: text("state").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  result: jsonb("result").$type<{ status: string; hours?: string }>(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  notifiedAt: timestamp("notified_at", { withTimezone: true }),
}, (table) => [
  check("ansim_clinic_calls_state_ck", sql`${table.state} in ('offered', 'reviewed', 'calling', 'cancelled', 'finished')`),
  uniqueIndex("ansim_clinic_calls_user_active_uq").on(table.userId).where(sql`${table.state} = 'calling'`),
  uniqueIndex("ansim_clinic_calls_branch_active_uq").on(table.clinicRef).where(sql`${table.state} = 'calling'`),
  index("ansim_clinic_calls_expires_idx").on(table.expiresAt),
]);
