CREATE TABLE "ansim_clinic_calls" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"clinic_ref" text NOT NULL,
	"clinic_name" text NOT NULL,
	"address" text NOT NULL,
	"phone_ref" text NOT NULL,
	"state" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"result" jsonb,
	"finished_at" timestamp with time zone,
	"notified_at" timestamp with time zone,
	CONSTRAINT "ansim_clinic_calls_state_ck" CHECK ("ansim_clinic_calls"."state" in ('offered', 'reviewed', 'calling', 'cancelled', 'finished'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "ansim_clinic_calls_user_active_uq" ON "ansim_clinic_calls" USING btree ("user_id") WHERE "ansim_clinic_calls"."state" = 'calling';--> statement-breakpoint
CREATE UNIQUE INDEX "ansim_clinic_calls_branch_active_uq" ON "ansim_clinic_calls" USING btree ("clinic_ref") WHERE "ansim_clinic_calls"."state" = 'calling';--> statement-breakpoint
CREATE INDEX "ansim_clinic_calls_expires_idx" ON "ansim_clinic_calls" USING btree ("expires_at");--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'digiman_runtime') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON ansim_clinic_calls TO digiman_runtime;
  END IF;
END
$$;
