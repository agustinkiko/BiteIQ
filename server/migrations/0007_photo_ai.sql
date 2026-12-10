-- Phase 8: photo logging. Adds tables and nullable columns only, so the
-- previous release keeps working while this one rolls out.
CREATE TABLE "ai_settings" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"mode" text DEFAULT 'off' NOT NULL,
	"provider" text,
	"base_url" text,
	"model" text,
	"api_key_ciphertext" text,
	"api_key_last4" text,
	"photo_retention" text DEFAULT 'thumbnail' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_settings_mode_check" CHECK ("mode" in ('off', 'server_model', 'own_key')),
	CONSTRAINT "ai_settings_provider_check" CHECK ("provider" is null or "provider" in ('openrouter', 'anthropic', 'openai', 'openai_compatible')),
	CONSTRAINT "ai_settings_photo_retention_check" CHECK ("photo_retention" in ('thumbnail', '30_days', 'forever'))
);
--> statement-breakpoint
ALTER TABLE "ai_settings" ADD CONSTRAINT "ai_settings_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE TABLE "meal_photos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"client_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"meal_type" text NOT NULL,
	"thumbnail" bytea NOT NULL,
	"image" bytea,
	"reading" jsonb NOT NULL,
	"logged_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "meal_photos_user_id_client_id_unique" UNIQUE("user_id","client_id"),
	CONSTRAINT "meal_photos_kind_check" CHECK ("kind" in ('meal', 'label')),
	CONSTRAINT "meal_photos_meal_type_check" CHECK ("meal_type" in ('breakfast', 'lunch', 'dinner', 'snack'))
);
--> statement-breakpoint
ALTER TABLE "meal_photos" ADD CONSTRAINT "meal_photos_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "meal_photos_created_at_idx" ON "meal_photos" USING btree ("created_at");
--> statement-breakpoint
CREATE TABLE "usual_portions" (
	"user_id" uuid NOT NULL,
	"food_id" uuid NOT NULL,
	"grams" numeric(12, 4) NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "usual_portions_user_id_food_id_pk" PRIMARY KEY("user_id","food_id"),
	CONSTRAINT "usual_portions_grams_positive" CHECK ("grams" > 0)
);
--> statement-breakpoint
ALTER TABLE "usual_portions" ADD CONSTRAINT "usual_portions_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "usual_portions" ADD CONSTRAINT "usual_portions_food_id_foods_id_fk" FOREIGN KEY ("food_id") REFERENCES "public"."foods"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
-- How an entry was captured, so the diary can mark it. Old rows stay null.
ALTER TABLE "food_entries" ADD COLUMN "capture_method" text;
--> statement-breakpoint
ALTER TABLE "food_entries" ADD CONSTRAINT "food_entries_capture_method_check"
  CHECK ("capture_method" is null or "capture_method" in ('photo', 'words', 'barcode', 'label'));
--> statement-breakpoint
ALTER TABLE "food_entries" ADD COLUMN "meal_photo_id" uuid;
--> statement-breakpoint
ALTER TABLE "food_entries" ADD CONSTRAINT "food_entries_meal_photo_id_meal_photos_id_fk" FOREIGN KEY ("meal_photo_id") REFERENCES "public"."meal_photos"("id") ON DELETE set null ON UPDATE no action;
