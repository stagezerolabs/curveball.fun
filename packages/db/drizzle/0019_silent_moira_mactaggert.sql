CREATE TABLE "curveball"."strategy_nonce_reservations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"strategy_id" uuid NOT NULL,
	"operation_id" uuid NOT NULL,
	"namespace" text NOT NULL,
	"domain_key" text NOT NULL,
	"nonce" numeric(78, 0) NOT NULL,
	"anchor" numeric(15, 0),
	"bit_index" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "strategy_nonce_nonnegative" CHECK ("curveball"."strategy_nonce_reservations"."nonce" >= 0),
	CONSTRAINT "strategy_nonce_shape" CHECK (("curveball"."strategy_nonce_reservations"."namespace" = 'trading' AND "curveball"."strategy_nonce_reservations"."anchor" >= 0 AND "curveball"."strategy_nonce_reservations"."anchor" < 281474976710656 AND "curveball"."strategy_nonce_reservations"."bit_index" >= 0 AND "curveball"."strategy_nonce_reservations"."bit_index" <= 207) OR ("curveball"."strategy_nonce_reservations"."namespace" = 'transfer' AND "curveball"."strategy_nonce_reservations"."anchor" IS NULL AND "curveball"."strategy_nonce_reservations"."bit_index" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "curveball"."strategy_nonce_reservations" ADD CONSTRAINT "strategy_nonce_reservations_strategy_id_strategy_accounts_id_fk" FOREIGN KEY ("strategy_id") REFERENCES "curveball"."strategy_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "curveball"."strategy_nonce_reservations" ADD CONSTRAINT "strategy_nonce_reservations_operation_id_strategy_operations_id_fk" FOREIGN KEY ("operation_id") REFERENCES "curveball"."strategy_operations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "strategy_nonce_operation" ON "curveball"."strategy_nonce_reservations" USING btree ("operation_id","namespace");--> statement-breakpoint
CREATE UNIQUE INDEX "strategy_nonce_identity" ON "curveball"."strategy_nonce_reservations" USING btree ("strategy_id","namespace","domain_key","nonce");--> statement-breakpoint
CREATE FUNCTION "curveball"."reject_strategy_nonce_mutation"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'strategy nonce reservations are immutable'; END $$;
--> statement-breakpoint
CREATE TRIGGER "strategy_nonce_immutable" BEFORE UPDATE OR DELETE ON "curveball"."strategy_nonce_reservations" FOR EACH ROW EXECUTE FUNCTION "curveball"."reject_strategy_nonce_mutation"();
