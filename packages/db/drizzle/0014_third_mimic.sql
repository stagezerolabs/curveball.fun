CREATE TABLE "curveball"."market_socials" (
	"chain_id" bigint NOT NULL,
	"token_address" text NOT NULL,
	"website" text DEFAULT '' NOT NULL,
	"x_url" text DEFAULT '' NOT NULL,
	"telegram_url" text DEFAULT '' NOT NULL,
	"discord_url" text DEFAULT '' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "market_socials_chain_id_token_address_pk" PRIMARY KEY("chain_id","token_address")
);
