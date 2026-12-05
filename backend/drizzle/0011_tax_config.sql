ALTER TABLE "venues" ADD COLUMN "tax_inclusive" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "venues" ADD COLUMN "tax_place_of_supply" text;--> statement-breakpoint
ALTER TABLE "venues" ADD COLUMN "tax_hsn_sac" text;--> statement-breakpoint
ALTER TABLE "venues" ADD COLUMN "tax_hsn_sac_membership" text;