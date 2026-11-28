CREATE TABLE "ansim_user_state" (
	"user_key" text NOT NULL,
	"kind" text NOT NULL,
	"value" jsonb NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "ansim_user_state_user_key_kind_pk" PRIMARY KEY("user_key","kind"),
	CONSTRAINT "ansim_user_state_kind_ck" CHECK ("ansim_user_state"."kind" in ('photo', 'clinic_offer')),
	CONSTRAINT "ansim_user_state_key_ck" CHECK ("ansim_user_state"."user_key" ~ '^[A-Za-z0-9_-]{43}$')
);
--> statement-breakpoint
CREATE INDEX "ansim_user_state_expires_idx" ON "ansim_user_state" USING btree ("expires_at");--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'digiman_runtime') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON ansim_user_state TO digiman_runtime;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'digiman_integration_test') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON ansim_user_state TO digiman_integration_test;
  END IF;
END
$$;
