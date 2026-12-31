CREATE TABLE "curveball"."risex_collectors" (
	"environment" text PRIMARY KEY NOT NULL,
	"owner_id" text NOT NULL,
	"lease_until" timestamp with time zone NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"heartbeat_at" timestamp with time zone NOT NULL,
	"connection_state" text DEFAULT 'connecting' NOT NULL,
	"connected_at" timestamp with time zone,
	"last_message_at" timestamp with time zone,
	"last_oracle_at" timestamp with time zone,
	"reconnect_count" integer DEFAULT 0 NOT NULL,
	"last_error" text
);
--> statement-breakpoint
CREATE TABLE "curveball"."risex_oracle_prices" (
	"environment" text NOT NULL,
	"market_id" text NOT NULL,
	"price_type" text NOT NULL,
	"price" numeric(78, 30) NOT NULL,
	"source_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	"block_number" numeric(78, 0) NOT NULL,
	"worker_timestamp" numeric(78, 0) NOT NULL,
	"transaction_hash" text NOT NULL,
	CONSTRAINT "risex_oracle_prices_environment_market_id_price_type_pk" PRIMARY KEY("environment","market_id","price_type")
);
--> statement-breakpoint
ALTER TABLE "curveball"."risex_market_snapshots" ADD COLUMN "source" text DEFAULT 'reference' NOT NULL;--> statement-breakpoint
ALTER TABLE "curveball"."risex_market_snapshots" DROP CONSTRAINT "risex_market_snapshots_environment_market_id_observed_at_pk";--> statement-breakpoint
ALTER TABLE "curveball"."risex_market_snapshots" ADD CONSTRAINT "risex_market_snapshots_environment_market_id_observed_at_source_pk" PRIMARY KEY("environment","market_id","observed_at","source");--> statement-breakpoint
ALTER TABLE "curveball"."risex_market_snapshots" ADD COLUMN "source_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "curveball"."risex_market_snapshots" ADD COLUMN "received_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "curveball"."risex_markets" ADD COLUMN "reference_price" numeric(78, 30);
--> statement-breakpoint
UPDATE curveball.risex_markets m SET reference_price=s.mark_price
FROM curveball.risex_market_snapshots s
WHERE s.environment=m.environment AND s.market_id=m.market_id AND s.observed_at=m.observed_at AND s.source='reference';
