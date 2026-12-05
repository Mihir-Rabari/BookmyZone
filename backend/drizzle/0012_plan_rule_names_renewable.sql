ALTER TABLE "membership_rules" ADD COLUMN "name" text;--> statement-breakpoint
ALTER TABLE "membership_versions" ADD COLUMN "renewable" boolean DEFAULT true NOT NULL;