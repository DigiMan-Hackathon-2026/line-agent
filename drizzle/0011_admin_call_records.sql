CREATE TABLE "admin_call_records" (
	"attempt_id" text PRIMARY KEY NOT NULL,
	"request_id" text,
	"phone_ref" text NOT NULL,
	"target_name" text NOT NULL,
	"phone_masked" text,
	"carrier" text NOT NULL,
	"provider_call_id" text,
	"status" text NOT NULL,
	"outcome_kind" text,
	"outcome_summary" text,
	"offered_time" text,
	"confirmed_time" text,
	"party_size" integer,
	"transcript" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"error" text,
	"placed_at" timestamp with time zone NOT NULL,
	"answered_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "admin_call_records_attempt_id_ck" CHECK ("admin_call_records"."attempt_id" ~ '^[A-Za-z0-9_-]{8,64}$'),
	CONSTRAINT "admin_call_records_carrier_ck" CHECK ("admin_call_records"."carrier" in ('simulator', 'kat', 'twilio')),
	CONSTRAINT "admin_call_records_status_ck" CHECK ("admin_call_records"."status" in ('placing', 'ringing', 'ended', 'not_connected', 'lost', 'failed_to_place')),
	CONSTRAINT "admin_call_records_outcome_ck" CHECK ("admin_call_records"."outcome_kind" is null or "admin_call_records"."outcome_kind" in ('no_answer', 'declined', 'alternate_offered', 'confirmed', 'walk_in', 'unknown')),
	CONSTRAINT "admin_call_records_transcript_ck" CHECK (jsonb_typeof("admin_call_records"."transcript") = 'array')
);
--> statement-breakpoint
CREATE INDEX "admin_call_records_placed_idx" ON "admin_call_records" USING btree ("placed_at");--> statement-breakpoint
CREATE INDEX "admin_call_records_ref_idx" ON "admin_call_records" USING btree ("phone_ref","placed_at");--> statement-breakpoint
CREATE INDEX "admin_call_records_expires_idx" ON "admin_call_records" USING btree ("expires_at");--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'digiman_runtime') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON admin_call_records TO digiman_runtime;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'digiman_integration_test') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON admin_call_records TO digiman_integration_test;
  END IF;
END
$$;
