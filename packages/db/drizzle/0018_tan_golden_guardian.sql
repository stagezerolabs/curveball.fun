CREATE TABLE "curveball"."strategy_accounts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"environment" text NOT NULL,
	"chain_id" bigint NOT NULL,
	"launchpad" text NOT NULL,
	"token" text NOT NULL,
	"creator" text NOT NULL,
	"account" text NOT NULL,
	"market_id" text NOT NULL,
	"side" text NOT NULL,
	"policy_hash" text NOT NULL,
	"registration_evidence" jsonb NOT NULL,
	"collateral_cap_raw" numeric(78, 0) NOT NULL,
	"notional_cap_raw" numeric(78, 0) NOT NULL,
	"status" text DEFAULT 'awaiting_funding' NOT NULL,
	"new_risk_paused" boolean DEFAULT true NOT NULL,
	"custody_verified" boolean DEFAULT false NOT NULL,
	"funding_raw" numeric(78, 0) DEFAULT '0' NOT NULL,
	"deployed_principal_raw" numeric(78, 0) DEFAULT '0' NOT NULL,
	"loss_carry_raw" numeric(78, 0) DEFAULT '0' NOT NULL,
	"buyback_available_raw" numeric(78, 0) DEFAULT '0' NOT NULL,
	"buyback_reserved_raw" numeric(78, 0) DEFAULT '0' NOT NULL,
	"position" jsonb,
	"observed_at" timestamp with time zone,
	"lease_owner" text,
	"lease_until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "strategy_environment_check" CHECK ("curveball"."strategy_accounts"."environment" IN ('mainnet','testnet')),
	CONSTRAINT "strategy_side_check" CHECK ("curveball"."strategy_accounts"."side" IN ('long','short')),
	CONSTRAINT "strategy_balances_check" CHECK ("curveball"."strategy_accounts"."funding_raw" >= 0 AND "curveball"."strategy_accounts"."deployed_principal_raw" >= 0 AND "curveball"."strategy_accounts"."loss_carry_raw" >= 0 AND "curveball"."strategy_accounts"."buyback_available_raw" >= 0 AND "curveball"."strategy_accounts"."buyback_reserved_raw" >= 0 AND "curveball"."strategy_accounts"."collateral_cap_raw" > 0 AND "curveball"."strategy_accounts"."notional_cap_raw" > 0)
);
--> statement-breakpoint
CREATE TABLE "curveball"."strategy_epochs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"strategy_id" uuid NOT NULL,
	"sequence" integer NOT NULL,
	"status" text NOT NULL,
	"policy_hash" text NOT NULL,
	"exit_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"settled_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "curveball"."strategy_ledger" (
	"id" uuid PRIMARY KEY NOT NULL,
	"strategy_id" uuid NOT NULL,
	"epoch_id" uuid,
	"evidence_id" text NOT NULL,
	"kind" text NOT NULL,
	"amount_raw" numeric(78, 0) NOT NULL,
	"details" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "curveball"."strategy_operations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"strategy_id" uuid NOT NULL,
	"epoch_id" uuid,
	"idempotency_key" text NOT NULL,
	"action" text NOT NULL,
	"actor" text NOT NULL,
	"status" text NOT NULL,
	"policy_hash" text NOT NULL,
	"evidence" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "curveball"."strategy_epochs" ADD CONSTRAINT "strategy_epochs_strategy_id_strategy_accounts_id_fk" FOREIGN KEY ("strategy_id") REFERENCES "curveball"."strategy_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "curveball"."strategy_ledger" ADD CONSTRAINT "strategy_ledger_strategy_id_strategy_accounts_id_fk" FOREIGN KEY ("strategy_id") REFERENCES "curveball"."strategy_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "curveball"."strategy_ledger" ADD CONSTRAINT "strategy_ledger_epoch_id_strategy_epochs_id_fk" FOREIGN KEY ("epoch_id") REFERENCES "curveball"."strategy_epochs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "curveball"."strategy_operations" ADD CONSTRAINT "strategy_operations_strategy_id_strategy_accounts_id_fk" FOREIGN KEY ("strategy_id") REFERENCES "curveball"."strategy_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "curveball"."strategy_operations" ADD CONSTRAINT "strategy_operations_epoch_id_strategy_epochs_id_fk" FOREIGN KEY ("epoch_id") REFERENCES "curveball"."strategy_epochs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "strategy_account_unique" ON "curveball"."strategy_accounts" USING btree ("environment","account");--> statement-breakpoint
CREATE UNIQUE INDEX "strategy_token_unique" ON "curveball"."strategy_accounts" USING btree ("chain_id","token");--> statement-breakpoint
CREATE UNIQUE INDEX "strategy_epoch_sequence" ON "curveball"."strategy_epochs" USING btree ("strategy_id","sequence");--> statement-breakpoint
CREATE UNIQUE INDEX "strategy_active_epoch" ON "curveball"."strategy_epochs" USING btree ("strategy_id") WHERE "curveball"."strategy_epochs"."settled_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "strategy_ledger_evidence" ON "curveball"."strategy_ledger" USING btree ("strategy_id","evidence_id");--> statement-breakpoint
CREATE UNIQUE INDEX "strategy_operation_identity" ON "curveball"."strategy_operations" USING btree ("strategy_id","idempotency_key");--> statement-breakpoint
CREATE FUNCTION "curveball"."reject_strategy_ledger_mutation"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'strategy ledger is append-only'; END $$;
--> statement-breakpoint
CREATE TRIGGER "strategy_ledger_immutable" BEFORE UPDATE OR DELETE ON "curveball"."strategy_ledger" FOR EACH ROW EXECUTE FUNCTION "curveball"."reject_strategy_ledger_mutation"();
