CREATE TABLE "game_accessory" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"venue_id" uuid NOT NULL,
	"game_id" uuid NOT NULL,
	"accessory_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "game_accessory" ADD CONSTRAINT "game_accessory_game_fk" FOREIGN KEY ("venue_id","game_id") REFERENCES "public"."games"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_accessory" ADD CONSTRAINT "game_accessory_acc_fk" FOREIGN KEY ("venue_id","accessory_id") REFERENCES "public"."accessories"("venue_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "game_accessory_pair_uq" ON "game_accessory" USING btree ("game_id","accessory_id");