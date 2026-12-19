CREATE TABLE "basalt_ui_draw"."access_token" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" text NOT NULL,
	"name" text NOT NULL,
	"prefix" text NOT NULL,
	"hash" text NOT NULL,
	"scope" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "access_token_hash_unique" UNIQUE("hash"),
	CONSTRAINT "access_token_scope_check" CHECK ("basalt_ui_draw"."access_token"."scope" in ('read', 'write'))
);
--> statement-breakpoint
CREATE INDEX "access_token_account_id_idx" ON "basalt_ui_draw"."access_token" USING btree ("account_id");