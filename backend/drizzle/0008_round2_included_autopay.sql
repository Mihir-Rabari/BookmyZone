CREATE TYPE "public"."autopay_charge_state" AS ENUM('requested', 'charging', 'succeeded', 'failed', 'skipped');--> statement-breakpoint
CREATE TABLE "autopay_charges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"venue_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"source_membership_id" uuid NOT NULL,
	"new_membership_id" uuid,
	"consent_id" uuid NOT NULL,
	"period_start" timestamp with time zone NOT NULL,
	"amount_minor" bigint NOT NULL,
	"state" "autopay_charge_state" DEFAULT 'requested' NOT NULL,
	"payment_order_id" uuid,
	"payment_id" uuid,
	"attempts" integer DEFAULT 0 NOT NULL,
	"failure_reason" text,
	"version" bigint DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "autopay_charges_amount_chk" CHECK ("autopay_charges"."amount_minor" > 0)
);
--> statement-breakpoint
CREATE TABLE "included_usage" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"venue_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"membership_id" uuid NOT NULL,
	"rule_id" uuid NOT NULL,
	"booking_id" uuid NOT NULL,
	"unit" text NOT NULL,
	"amount" integer NOT NULL,
	"covered_minutes" integer NOT NULL,
	"state" "reservation_state" DEFAULT 'reserved' NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"window_end" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "included_usage_amount_chk" CHECK ("included_usage"."amount" > 0 and "included_usage"."covered_minutes" > 0 and "included_usage"."unit" in ('minutes','sessions'))
);
--> statement-breakpoint
ALTER TABLE "autopay_charges" ADD CONSTRAINT "autopay_charges_source_fk" FOREIGN KEY ("venue_id","source_membership_id") REFERENCES "public"."customer_memberships"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "autopay_charges" ADD CONSTRAINT "autopay_charges_consent_fk" FOREIGN KEY ("venue_id","consent_id") REFERENCES "public"."renewal_consents"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "autopay_charges" ADD CONSTRAINT "autopay_charges_order_fk" FOREIGN KEY ("venue_id","payment_order_id") REFERENCES "public"."payment_orders"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "autopay_charges" ADD CONSTRAINT "autopay_charges_payment_fk" FOREIGN KEY ("venue_id","payment_id") REFERENCES "public"."payments"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "included_usage" ADD CONSTRAINT "included_usage_rule_id_membership_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."membership_rules"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "included_usage" ADD CONSTRAINT "included_usage_customer_fk" FOREIGN KEY ("venue_id","customer_id") REFERENCES "public"."customers"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "included_usage" ADD CONSTRAINT "included_usage_membership_fk" FOREIGN KEY ("venue_id","membership_id") REFERENCES "public"."customer_memberships"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "included_usage" ADD CONSTRAINT "included_usage_booking_fk" FOREIGN KEY ("venue_id","booking_id") REFERENCES "public"."bookings"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "autopay_charges_period_uq" ON "autopay_charges" USING btree ("source_membership_id","period_start");--> statement-breakpoint
CREATE INDEX "autopay_charges_open_idx" ON "autopay_charges" USING btree ("state","updated_at") WHERE "autopay_charges"."state" in ('requested','charging');--> statement-breakpoint
CREATE UNIQUE INDEX "included_usage_booking_rule_uq" ON "included_usage" USING btree ("booking_id","rule_id");--> statement-breakpoint
CREATE INDEX "included_usage_window_idx" ON "included_usage" USING btree ("membership_id","rule_id","window_start");