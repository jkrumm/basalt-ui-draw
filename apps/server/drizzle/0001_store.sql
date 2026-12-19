CREATE TABLE "basalt_ui_draw"."drawing" (
	"uid" uuid PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"path" text NOT NULL,
	"rev" text NOT NULL,
	"object_key" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"trashed_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "basalt_ui_draw"."folder" (
	"account_id" text NOT NULL,
	"path" text NOT NULL,
	CONSTRAINT "folder_account_id_path_pk" PRIMARY KEY("account_id","path")
);
--> statement-breakpoint
CREATE TABLE "basalt_ui_draw"."revision" (
	"drawing_uid" uuid NOT NULL,
	"rev" text NOT NULL,
	"scene_hash" text NOT NULL,
	"object_key" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "basalt_ui_draw"."revision_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	CONSTRAINT "revision_drawing_uid_rev_pk" PRIMARY KEY("drawing_uid","rev")
);
--> statement-breakpoint
ALTER TABLE "basalt_ui_draw"."revision" ADD CONSTRAINT "revision_drawing_uid_drawing_uid_fk" FOREIGN KEY ("drawing_uid") REFERENCES "basalt_ui_draw"."drawing"("uid") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "drawing_account_id_idx" ON "basalt_ui_draw"."drawing" USING btree ("account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "drawing_live_path_idx" ON "basalt_ui_draw"."drawing" USING btree ("account_id","path") WHERE "basalt_ui_draw"."drawing"."trashed_at" is null;