CREATE TABLE "document_sequences" (
	"venue_id" uuid NOT NULL,
	"series" text NOT NULL,
	"period" text NOT NULL,
	"last_value" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "document_sequences_venue_id_series_period_pk" PRIMARY KEY("venue_id","series","period"),
	CONSTRAINT "document_sequences_value_chk" CHECK ("document_sequences"."last_value" >= 0)
);
--> statement-breakpoint
ALTER TABLE "venues" ADD COLUMN "tax_rate_bps" integer;--> statement-breakpoint
ALTER TABLE "venues" ADD COLUMN "tax_registration_number" text;--> statement-breakpoint
ALTER TABLE "venues" ADD COLUMN "invoice_year_start_month" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "series" text NOT NULL;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "period" text NOT NULL;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "seq" integer NOT NULL;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "payment_id" uuid;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "refund_id" uuid;--> statement-breakpoint
ALTER TABLE "document_sequences" ADD CONSTRAINT "document_sequences_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_refund_id_refunds_id_fk" FOREIGN KEY ("refund_id") REFERENCES "public"."refunds"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_payment_fk" FOREIGN KEY ("venue_id","payment_id") REFERENCES "public"."payments"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_corrects_fk" FOREIGN KEY ("venue_id","corrects_invoice_id") REFERENCES "public"."invoices"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_series_seq_uq" ON "invoices" USING btree ("venue_id","series","period","seq");--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_payment_uq" ON "invoices" USING btree ("payment_id") WHERE "invoices"."payment_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_refund_uq" ON "invoices" USING btree ("refund_id") WHERE "invoices"."refund_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_booking_doc_uq" ON "invoices" USING btree ("booking_id") WHERE "invoices"."kind" = 'invoice' and "invoices"."booking_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_membership_doc_uq" ON "invoices" USING btree ("membership_id") WHERE "invoices"."kind" = 'invoice' and "invoices"."membership_id" is not null;--> statement-breakpoint
CREATE INDEX "invoices_issued_idx" ON "invoices" USING btree ("venue_id","issued_at","id");--> statement-breakpoint
CREATE INDEX "invoices_customer_idx" ON "invoices" USING btree ("venue_id","customer_id");--> statement-breakpoint
ALTER TABLE "venues" ADD CONSTRAINT "venues_tax_rate_chk" CHECK ("venues"."tax_rate_bps" is null or "venues"."tax_rate_bps" between 0 and 10000);--> statement-breakpoint
ALTER TABLE "venues" ADD CONSTRAINT "venues_year_start_chk" CHECK ("venues"."invoice_year_start_month" between 1 and 12);--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_link_chk" CHECK (("invoices"."kind" <> 'receipt' or "invoices"."payment_id" is not null) and ("invoices"."kind" <> 'credit_note' or "invoices"."refund_id" is not null));
--> statement-breakpoint
-- Gap-free numbering guard: a counter may only start at 1, advance by exactly one and is never deleted.
-- The row lock taken by the UPDATE serializes concurrent issuers; a rolled back issuance rolls the counter back with it.
CREATE OR REPLACE FUNCTION bmz_document_sequence_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'document sequence % is never deleted', OLD.series USING ERRCODE = 'integrity_constraint_violation';
  ELSIF TG_OP = 'INSERT' THEN
    IF NEW.last_value <> 1 THEN
      RAISE EXCEPTION 'document sequence must start at 1 (got %)', NEW.last_value USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  ELSIF NEW.last_value <> OLD.last_value + 1 OR NEW.venue_id <> OLD.venue_id OR NEW.series <> OLD.series OR NEW.period <> OLD.period THEN
    RAISE EXCEPTION 'document sequence % may only advance by one (% -> %)', OLD.series, OLD.last_value, NEW.last_value USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER document_sequences_guard BEFORE INSERT OR UPDATE OR DELETE ON "document_sequences"
  FOR EACH ROW EXECUTE FUNCTION bmz_document_sequence_guard();
