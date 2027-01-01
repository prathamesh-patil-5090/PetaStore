CREATE TYPE "public"."secondary_account_status" AS ENUM('active', 'revoked');--> statement-breakpoint
CREATE TABLE "secondary_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"telegram_user_id" text NOT NULL,
	"display_name" text,
	"public_key" text NOT NULL,
	"status" "secondary_account_status" DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "media_items" ADD COLUMN "encryption_version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "media_items" ADD COLUMN "block_size" integer;--> statement-breakpoint
ALTER TABLE "share_links" ADD COLUMN "public_channel_id" text;--> statement-breakpoint
ALTER TABLE "share_links" ADD COLUMN "public_invite_link" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "key_wrap_version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "secondary_accounts" ADD CONSTRAINT "secondary_accounts_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "secondary_accounts" ADD CONSTRAINT "secondary_accounts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "secondary_accounts_owner_id_idx" ON "secondary_accounts" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "secondary_accounts_user_id_idx" ON "secondary_accounts" USING btree ("user_id");