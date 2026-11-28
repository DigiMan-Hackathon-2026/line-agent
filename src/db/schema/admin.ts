import { sql } from "drizzle-orm";
import { bigserial, boolean, check, index, integer, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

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
