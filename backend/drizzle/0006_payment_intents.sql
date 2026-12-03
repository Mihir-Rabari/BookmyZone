CREATE TYPE "public"."payment_intent_kind" AS ENUM('order', 'refund');--> statement-breakpoint
CREATE TYPE "public"."payment_intent_state" AS ENUM('requested', 'sent', 'succeeded', 'failed', 'unknown');--> statement-breakpoint
CREATE TABLE "payment_intents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"venue_id" uuid NOT NULL,
	"kind" "payment_intent_kind" NOT NULL,
	"idempotency_key" text NOT NULL,
	"state" "payment_intent_state" DEFAULT 'requested' NOT NULL,
	"payment_order_id" uuid,
	"refund_id" uuid,
	"provider_payment_id" text,
	"amount_minor" bigint NOT NULL,
	"currency" char(3) NOT NULL,
	"provider_ref" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"sent_at" timestamp with time zone,
	"version" bigint DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_intents_target_chk" CHECK (("payment_intents"."kind" = 'order' and "payment_intents"."payment_order_id" is not null) or ("payment_intents"."kind" = 'refund' and "payment_intents"."refund_id" is not null)),
	CONSTRAINT "payment_intents_amount_chk" CHECK ("payment_intents"."amount_minor" > 0)
);
--> statement-breakpoint
ALTER TABLE "payment_intents" ADD CONSTRAINT "payment_intents_refund_id_refunds_id_fk" FOREIGN KEY ("refund_id") REFERENCES "public"."refunds"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_intents" ADD CONSTRAINT "payment_intents_order_fk" FOREIGN KEY ("venue_id","payment_order_id") REFERENCES "public"."payment_orders"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "payment_intents_key_uq" ON "payment_intents" USING btree ("idempotency_key");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_intents_order_uq" ON "payment_intents" USING btree ("payment_order_id") WHERE "payment_intents"."payment_order_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "payment_intents_refund_uq" ON "payment_intents" USING btree ("refund_id") WHERE "payment_intents"."refund_id" is not null;--> statement-breakpoint
CREATE INDEX "payment_intents_open_idx" ON "payment_intents" USING btree ("state","updated_at") WHERE "payment_intents"."state" in ('requested','sent','unknown');