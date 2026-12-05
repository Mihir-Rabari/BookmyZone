CREATE TABLE "cancellation_previews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"venue_id" uuid NOT NULL,
	"booking_id" uuid NOT NULL,
	"booking_version" integer NOT NULL,
	"captured_minor" bigint NOT NULL,
	"fee_minor" bigint NOT NULL,
	"refund_minor" bigint NOT NULL,
	"policy_version_id" uuid,
	"reason" text,
	"expires_at" timestamp with time zone NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cancellation_previews_amounts_chk" CHECK ("cancellation_previews"."captured_minor" >= 0 and "cancellation_previews"."fee_minor" >= 0 and "cancellation_previews"."refund_minor" >= 0 and "cancellation_previews"."fee_minor" <= "cancellation_previews"."captured_minor")
);
--> statement-breakpoint
ALTER TABLE "cancellation_previews" ADD CONSTRAINT "cancellation_previews_created_by_auth_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."auth_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cancellation_previews" ADD CONSTRAINT "cancellation_previews_booking_fk" FOREIGN KEY ("venue_id","booking_id") REFERENCES "public"."bookings"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cancellation_previews_booking_idx" ON "cancellation_previews" USING btree ("booking_id");