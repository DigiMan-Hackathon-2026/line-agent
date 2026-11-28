CREATE TABLE "admin_switch_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"enabled" boolean NOT NULL,
	"reason" text,
	"at" timestamp with time zone NOT NULL,
	CONSTRAINT "admin_switch_events_key_ck" CHECK ("admin_switch_events"."key" in ('ai_calls')),
	CONSTRAINT "admin_switch_events_reason_ck" CHECK ("admin_switch_events"."reason" is null or char_length("admin_switch_events"."reason") <= 300)
);
--> statement-breakpoint
CREATE INDEX "admin_switch_events_key_idx" ON "admin_switch_events" USING btree ("key","at");--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'digiman_runtime') THEN
    -- Append-only for the application: switching writes a new row.
    GRANT SELECT, INSERT ON admin_switch_events TO digiman_runtime;
    GRANT USAGE ON SEQUENCE admin_switch_events_id_seq TO digiman_runtime;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'digiman_integration_test') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON admin_switch_events TO digiman_integration_test;
    GRANT USAGE ON SEQUENCE admin_switch_events_id_seq TO digiman_integration_test;
  END IF;
END
$$;
