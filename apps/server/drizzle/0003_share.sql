CREATE TABLE "basalt_ui_draw"."share" (
	"id" text PRIMARY KEY NOT NULL,
	"drawing_id" text NOT NULL,
	"account_id" text NOT NULL,
	"object_key" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "basalt_ui_draw"."share_report" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"share_id" text NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "basalt_ui_draw"."share_report" ADD CONSTRAINT "share_report_share_id_share_id_fk" FOREIGN KEY ("share_id") REFERENCES "basalt_ui_draw"."share"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "share_account_id_idx" ON "basalt_ui_draw"."share" USING btree ("account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "share_live_drawing_idx" ON "basalt_ui_draw"."share" USING btree ("account_id","drawing_id") WHERE "basalt_ui_draw"."share"."revoked_at" is null;--> statement-breakpoint
CREATE INDEX "share_report_share_id_idx" ON "basalt_ui_draw"."share_report" USING btree ("share_id");