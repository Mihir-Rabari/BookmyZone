ALTER TABLE "stations" ADD COLUMN "extra_type_ids" jsonb DEFAULT '[]'::jsonb NOT NULL;
