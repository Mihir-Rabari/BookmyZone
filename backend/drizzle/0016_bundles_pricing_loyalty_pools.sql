CREATE TABLE "bundles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"venue_id" uuid NOT NULL,
	"name" text NOT NULL,
	"player_count" integer NOT NULL,
	"rate_per_hour_minor" bigint NOT NULL,
	"half_hour_price_minor" bigint,
	"allow_accessory" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"version" bigint DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	CONSTRAINT "bundles_venue_id_uq" UNIQUE("venue_id","id"),
	CONSTRAINT "bundles_amounts_chk" CHECK ("bundles"."player_count" > 0 and "bundles"."rate_per_hour_minor" >= 0 and ("bundles"."half_hour_price_minor" is null or "bundles"."half_hour_price_minor" >= 0))
);
--> statement-breakpoint
CREATE TABLE "bundle_stations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"venue_id" uuid NOT NULL,
	"bundle_id" uuid NOT NULL,
	"station_id" uuid NOT NULL
);
--> statement-breakpoint
CREATE TABLE "loyalty_pools" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"venue_id" uuid NOT NULL,
	"name" text NOT NULL,
	"threshold_minutes" integer NOT NULL,
	"reward_minutes" integer NOT NULL,
	"repeats_per_month" integer,
	"expiry_days" integer DEFAULT 90 NOT NULL,
	"excluded_station_type_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"excluded_accessory_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"version" bigint DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	CONSTRAINT "loyalty_pools_venue_id_uq" UNIQUE("venue_id","id"),
	CONSTRAINT "loyalty_pools_positive_chk" CHECK ("loyalty_pools"."threshold_minutes" > 0 and "loyalty_pools"."reward_minutes" > 0 and "loyalty_pools"."expiry_days" > 0 and ("loyalty_pools"."repeats_per_month" is null or "loyalty_pools"."repeats_per_month" > 0))
);
--> statement-breakpoint
CREATE TABLE "loyalty_pool_progress" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"venue_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"pool_id" uuid NOT NULL,
	"month" text NOT NULL,
	"paid_minutes" integer DEFAULT 0 NOT NULL,
	"rewards_issued" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "loyalty_pool_progress_chk" CHECK ("loyalty_pool_progress"."paid_minutes" >= 0 and "loyalty_pool_progress"."rewards_issued" >= 0)
);
--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "loyalty_pool_id" uuid;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "bundle_id" uuid;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "accessory_ids" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "bundle_id" uuid;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "accessory_ids" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "reward_grants" ADD COLUMN "loyalty_pool_id" uuid;--> statement-breakpoint
ALTER TABLE "bundles" ADD CONSTRAINT "bundles_venue_fk" FOREIGN KEY ("org_id","venue_id") REFERENCES "public"."venues"("org_id","id");--> statement-breakpoint
ALTER TABLE "bundle_stations" ADD CONSTRAINT "bundle_stations_bundle_fk" FOREIGN KEY ("venue_id","bundle_id") REFERENCES "public"."bundles"("venue_id","id");--> statement-breakpoint
ALTER TABLE "bundle_stations" ADD CONSTRAINT "bundle_stations_station_fk" FOREIGN KEY ("venue_id","station_id") REFERENCES "public"."stations"("venue_id","id");--> statement-breakpoint
ALTER TABLE "loyalty_pools" ADD CONSTRAINT "loyalty_pools_venue_fk" FOREIGN KEY ("org_id","venue_id") REFERENCES "public"."venues"("org_id","id");--> statement-breakpoint
ALTER TABLE "loyalty_pool_progress" ADD CONSTRAINT "loyalty_pool_progress_customer_fk" FOREIGN KEY ("venue_id","customer_id") REFERENCES "public"."customers"("venue_id","id");--> statement-breakpoint
ALTER TABLE "loyalty_pool_progress" ADD CONSTRAINT "loyalty_pool_progress_pool_fk" FOREIGN KEY ("venue_id","pool_id") REFERENCES "public"."loyalty_pools"("venue_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "bundles_name_uq" ON "bundles" USING btree ("venue_id","name") WHERE "bundles"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "bundle_stations_pair_uq" ON "bundle_stations" USING btree ("bundle_id","station_id");--> statement-breakpoint
CREATE UNIQUE INDEX "loyalty_pools_name_uq" ON "loyalty_pools" USING btree ("venue_id","name") WHERE "loyalty_pools"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "loyalty_pool_progress_uq" ON "loyalty_pool_progress" USING btree ("customer_id","pool_id","month");--> statement-breakpoint
CREATE INDEX "loyalty_pool_progress_pool_idx" ON "loyalty_pool_progress" USING btree ("pool_id","month");--> statement-breakpoint
DROP INDEX "station_alloc_booking_active_uq";--> statement-breakpoint
CREATE UNIQUE INDEX "station_alloc_booking_station_active_uq" ON "station_allocations" USING btree ("booking_id","station_id") WHERE "station_allocations"."active" and "station_allocations"."booking_id" is not null;
