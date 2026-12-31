ALTER TABLE "media_items" ADD COLUMN IF NOT EXISTS "encryption_version" integer DEFAULT 1 NOT NULL;
ALTER TABLE "media_items" ADD COLUMN IF NOT EXISTS "block_size" integer;
