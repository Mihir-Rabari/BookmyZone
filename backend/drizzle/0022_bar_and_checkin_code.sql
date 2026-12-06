CREATE TABLE "bar_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"venue_id" uuid NOT NULL,
	"name" text NOT NULL,
	"price_minor" bigint NOT NULL,
	"stock_qty" integer DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"version" bigint DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	CONSTRAINT "bar_items_venue_id_uq" UNIQUE("venue_id","id"),
	CONSTRAINT "bar_items_price_chk" CHECK ("bar_items"."price_minor" >= 0),
	CONSTRAINT "bar_items_stock_chk" CHECK ("bar_items"."stock_qty" >= 0)
);
--> statement-breakpoint
CREATE TABLE "bar_order_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"venue_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"name" text NOT NULL,
	"unit_price_minor" bigint NOT NULL,
	"qty" integer NOT NULL,
	CONSTRAINT "bar_order_lines_qty_chk" CHECK ("bar_order_lines"."qty" > 0)
);
--> statement-breakpoint
CREATE TABLE "bar_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"venue_id" uuid NOT NULL,
	"booking_id" uuid NOT NULL,
	"source" text NOT NULL,
	"state" text DEFAULT 'placed' NOT NULL,
	"total_minor" bigint NOT NULL,
	"created_by" uuid,
	"served_at" timestamp with time zone,
	"version" bigint DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bar_orders_venue_id_uq" UNIQUE("venue_id","id"),
	CONSTRAINT "bar_orders_source_chk" CHECK ("bar_orders"."source" in ('customer','admin')),
	CONSTRAINT "bar_orders_state_chk" CHECK ("bar_orders"."state" in ('placed','served','cancelled'))
);
--> statement-breakpoint
CREATE TABLE "bar_settlements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"venue_id" uuid NOT NULL,
	"booking_id" uuid NOT NULL,
	"amount_minor" bigint NOT NULL,
	"method" text NOT NULL,
	"utr" text,
	"note" text,
	"recorded_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bar_settlements_amount_chk" CHECK ("bar_settlements"."amount_minor" > 0),
	CONSTRAINT "bar_settlements_method_chk" CHECK ("bar_settlements"."method" in ('cash','upi'))
);
--> statement-breakpoint
CREATE TABLE "bar_stock_moves" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"venue_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"delta" integer NOT NULL,
	"reason" text NOT NULL,
	"order_id" uuid,
	"actor_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bar_stock_moves_reason_chk" CHECK ("bar_stock_moves"."reason" in ('restock','adjust','order','order_cancel'))
);
--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "checkin_code" text;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "checkin_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "bar_items" ADD CONSTRAINT "bar_items_venue_fk" FOREIGN KEY ("org_id","venue_id") REFERENCES "public"."venues"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bar_order_lines" ADD CONSTRAINT "bar_order_lines_order_fk" FOREIGN KEY ("venue_id","order_id") REFERENCES "public"."bar_orders"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bar_order_lines" ADD CONSTRAINT "bar_order_lines_item_fk" FOREIGN KEY ("venue_id","item_id") REFERENCES "public"."bar_items"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bar_orders" ADD CONSTRAINT "bar_orders_created_by_auth_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."auth_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bar_orders" ADD CONSTRAINT "bar_orders_booking_fk" FOREIGN KEY ("venue_id","booking_id") REFERENCES "public"."bookings"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bar_settlements" ADD CONSTRAINT "bar_settlements_recorded_by_auth_user_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."auth_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bar_settlements" ADD CONSTRAINT "bar_settlements_booking_fk" FOREIGN KEY ("venue_id","booking_id") REFERENCES "public"."bookings"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bar_stock_moves" ADD CONSTRAINT "bar_stock_moves_actor_user_id_auth_user_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."auth_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bar_stock_moves" ADD CONSTRAINT "bar_stock_moves_item_fk" FOREIGN KEY ("venue_id","item_id") REFERENCES "public"."bar_items"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "bar_items_name_uq" ON "bar_items" USING btree ("venue_id","name") WHERE "bar_items"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "bar_order_lines_order_idx" ON "bar_order_lines" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "bar_orders_booking_idx" ON "bar_orders" USING btree ("booking_id");--> statement-breakpoint
CREATE INDEX "bar_orders_open_idx" ON "bar_orders" USING btree ("venue_id","state","created_at");--> statement-breakpoint
CREATE INDEX "bar_settlements_booking_idx" ON "bar_settlements" USING btree ("booking_id");--> statement-breakpoint
CREATE INDEX "bar_stock_moves_item_idx" ON "bar_stock_moves" USING btree ("item_id","created_at");