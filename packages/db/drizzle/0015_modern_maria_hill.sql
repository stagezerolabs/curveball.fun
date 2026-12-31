CREATE TABLE "curveball"."risex_market_snapshots" (
	"environment" text NOT NULL,
	"market_id" text NOT NULL,
	"observed_at" timestamp with time zone NOT NULL,
	"mark_price" numeric(78, 30),
	"index_price" numeric(78, 30),
	"funding_rate" numeric(78, 30),
	"open_interest" numeric(78, 30),
	CONSTRAINT "risex_market_snapshots_environment_market_id_observed_at_pk" PRIMARY KEY("environment","market_id","observed_at")
);
--> statement-breakpoint
CREATE TABLE "curveball"."risex_market_syncs" (
	"environment" text PRIMARY KEY NOT NULL,
	"attempted_at" timestamp with time zone NOT NULL,
	"succeeded_at" timestamp with time zone,
	"market_count" integer DEFAULT 0 NOT NULL,
	"error" text
);
--> statement-breakpoint
CREATE TABLE "curveball"."risex_markets" (
	"environment" text NOT NULL,
	"market_id" text NOT NULL,
	"symbol" text NOT NULL,
	"name" text NOT NULL,
	"active" boolean NOT NULL,
	"unlocked" boolean NOT NULL,
	"post_only" boolean NOT NULL,
	"reduce_only" boolean NOT NULL,
	"max_leverage" numeric(78, 30) NOT NULL,
	"min_order_size" numeric(78, 30) NOT NULL,
	"size_step" numeric(78, 30) NOT NULL,
	"price_step" numeric(78, 30) NOT NULL,
	"observed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "risex_markets_environment_market_id_pk" PRIMARY KEY("environment","market_id")
);
--> statement-breakpoint
CREATE INDEX "risex_snapshots_observed_idx" ON "curveball"."risex_market_snapshots" USING btree ("observed_at");