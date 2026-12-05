ALTER TYPE "public"."attention_kind" ADD VALUE 'payment_confirmation';--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "utr" text;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "note" text;--> statement-breakpoint
CREATE UNIQUE INDEX "payments_venue_utr_uq" ON "payments" USING btree ("venue_id","utr") WHERE "payments"."utr" is not null;