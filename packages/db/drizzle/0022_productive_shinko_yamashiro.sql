ALTER TABLE "curveball"."strategy_accounts" ADD COLUMN "session_envelope" jsonb;--> statement-breakpoint
ALTER TABLE "curveball"."strategy_accounts" ADD COLUMN "session_expires_at" bigint;