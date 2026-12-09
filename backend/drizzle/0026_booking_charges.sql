CREATE TABLE "booking_charges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"venue_id" uuid NOT NULL,
	"booking_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"minutes" integer NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency" char(3) NOT NULL,
	"provenance" jsonb NOT NULL,
	"reason" text,
	"created_by" uuid,
	"idempotency_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "booking_charges_venue_id_uq" UNIQUE("venue_id","id"),
	CONSTRAINT "booking_charges_kind_chk" CHECK ("booking_charges"."kind" in ('extension','overtime','early_end_credit','game_change','adjustment')),
	CONSTRAINT "booking_charges_sign_chk" CHECK (("booking_charges"."kind" in ('extension','overtime') and "booking_charges"."amount_minor" >= 0 and "booking_charges"."minutes" >= 0) or ("booking_charges"."kind" = 'early_end_credit' and "booking_charges"."amount_minor" <= 0 and "booking_charges"."minutes" <= 0) or "booking_charges"."kind" in ('game_change','adjustment'))
);
--> statement-breakpoint
ALTER TABLE "invoices" DROP CONSTRAINT "invoices_link_chk";--> statement-breakpoint
ALTER TABLE "invoices" DROP CONSTRAINT "invoices_kind_chk";--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "charge_id" uuid;--> statement-breakpoint
ALTER TABLE "booking_charges" ADD CONSTRAINT "booking_charges_created_by_auth_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."auth_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_charges" ADD CONSTRAINT "booking_charges_venue_fk" FOREIGN KEY ("org_id","venue_id") REFERENCES "public"."venues"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_charges" ADD CONSTRAINT "booking_charges_booking_fk" FOREIGN KEY ("venue_id","booking_id") REFERENCES "public"."bookings"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "booking_charges_idem_uq" ON "booking_charges" USING btree ("venue_id","idempotency_key");--> statement-breakpoint
CREATE INDEX "booking_charges_booking_idx" ON "booking_charges" USING btree ("venue_id","booking_id");--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_charge_fk" FOREIGN KEY ("venue_id","charge_id") REFERENCES "public"."booking_charges"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_charge_uq" ON "invoices" USING btree ("charge_id") WHERE "invoices"."charge_id" is not null;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_link_chk" CHECK (("invoices"."kind" <> 'receipt' or "invoices"."payment_id" is not null) and ("invoices"."kind" <> 'credit_note' or "invoices"."refund_id" is not null or "invoices"."charge_id" is not null) and ("invoices"."kind" <> 'supplementary_invoice' or "invoices"."charge_id" is not null));--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_kind_chk" CHECK ("invoices"."kind" in ('invoice','credit_note','receipt','supplementary_invoice'));
--> statement-breakpoint
-- The ledger is append-only like quotes and invoices: a mistake is corrected by a new row, never an update.
CREATE TRIGGER "booking_charges_append_only" BEFORE UPDATE OR DELETE ON "booking_charges" FOR EACH ROW EXECUTE FUNCTION bmz_forbid_mutation();
