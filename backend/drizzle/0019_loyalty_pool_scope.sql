ALTER TABLE "loyalty_pools" ADD COLUMN "included_station_type_ids" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "loyalty_pools" ADD COLUMN "included_game_ids" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "loyalty_pools" ADD COLUMN "excluded_game_ids" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "loyalty_pools" ADD COLUMN "included_accessory_ids" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "loyalty_pools" ADD COLUMN "min_players" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "loyalty_pools" ADD COLUMN "max_players" integer;--> statement-breakpoint
ALTER TABLE "loyalty_pools" ADD COLUMN "priority" integer DEFAULT 100 NOT NULL;--> statement-breakpoint
-- Carry the old "game belongs to one pool" links over to the pool's own game list.
UPDATE "loyalty_pools" p SET "included_game_ids" = COALESCE((SELECT jsonb_agg(g."id" ORDER BY g."id") FROM "games" g WHERE g."venue_id" = p."venue_id" AND g."loyalty_pool_id" = p."id"), '[]'::jsonb);--> statement-breakpoint
-- A pool with no games used to earn nothing. An empty game list now means every game, so switch those pools off to keep their behaviour.
UPDATE "loyalty_pools" SET "active" = false WHERE "included_game_ids" = '[]'::jsonb AND "deleted_at" IS NULL;--> statement-breakpoint
ALTER TABLE "games" DROP COLUMN "loyalty_pool_id";--> statement-breakpoint
ALTER TABLE "loyalty_pools" ADD CONSTRAINT "loyalty_pools_players_chk" CHECK ("loyalty_pools"."min_players" >= 1 and ("loyalty_pools"."max_players" is null or "loyalty_pools"."max_players" >= "loyalty_pools"."min_players") and "loyalty_pools"."priority" between 1 and 1000);