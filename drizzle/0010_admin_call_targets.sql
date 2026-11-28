CREATE TABLE "admin_call_target_changes" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"target_id" text NOT NULL,
	"phone_ref" text NOT NULL,
	"action" text NOT NULL,
	"summary" text NOT NULL,
	"at" timestamp with time zone NOT NULL,
	CONSTRAINT "admin_call_target_changes_action_ck" CHECK ("admin_call_target_changes"."action" in ('create', 'update', 'delete'))
);
--> statement-breakpoint
CREATE TABLE "admin_call_targets" (
	"id" text PRIMARY KEY NOT NULL,
	"phone_ref" text NOT NULL,
	"kind" text NOT NULL,
	"name_ko" text NOT NULL,
	"name_ja" text,
	"clinic_ref" text,
	"phone" text NOT NULL,
	"consent" text NOT NULL,
	"consent_note" text,
	"consented_at" timestamp with time zone,
	"callable" boolean DEFAULT false NOT NULL,
	"note" text,
	"revision" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "admin_call_targets_id_ck" CHECK ("admin_call_targets"."id" ~ '^[A-Za-z0-9_-]{8,64}$'),
	CONSTRAINT "admin_call_targets_phone_ref_ck" CHECK ("admin_call_targets"."phone_ref" ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
	CONSTRAINT "admin_call_targets_kind_ck" CHECK ("admin_call_targets"."kind" in ('clinic', 'pharmacy', 'restaurant', 'test')),
	CONSTRAINT "admin_call_targets_phone_ck" CHECK ("admin_call_targets"."phone" ~ '^\+82[1-9][0-9]{7,9}$'),
	CONSTRAINT "admin_call_targets_consent_ck" CHECK ("admin_call_targets"."consent" in ('unverified', 'consented', 'revoked')),
	CONSTRAINT "admin_call_targets_callable_ck" CHECK (not "admin_call_targets"."callable" or "admin_call_targets"."consent" = 'consented'),
	CONSTRAINT "admin_call_targets_consented_at_ck" CHECK (("admin_call_targets"."consent" = 'consented') = ("admin_call_targets"."consented_at" is not null)),
	CONSTRAINT "admin_call_targets_revision_ck" CHECK ("admin_call_targets"."revision" >= 1)
);
--> statement-breakpoint
CREATE INDEX "admin_call_target_changes_at_idx" ON "admin_call_target_changes" USING btree ("at");--> statement-breakpoint
CREATE UNIQUE INDEX "admin_call_targets_phone_ref_uq" ON "admin_call_targets" USING btree ("phone_ref");--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'digiman_runtime') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON admin_call_targets TO digiman_runtime;
    -- The change log is append-only for the application.
    GRANT SELECT, INSERT ON admin_call_target_changes TO digiman_runtime;
    GRANT USAGE ON SEQUENCE admin_call_target_changes_id_seq TO digiman_runtime;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'digiman_integration_test') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON admin_call_targets, admin_call_target_changes TO digiman_integration_test;
    GRANT USAGE ON SEQUENCE admin_call_target_changes_id_seq TO digiman_integration_test;
  END IF;
END
$$;
