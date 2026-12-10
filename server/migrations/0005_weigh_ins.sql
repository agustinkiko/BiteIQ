-- Weigh-ins, weekly check-ins and the Adaptive switch on goals.
-- New tables and a defaulted column only, so the previous release keeps working.
CREATE TABLE "weigh_ins" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "client_id" uuid NOT NULL,
  "local_date" date NOT NULL,
  "weight_kg" numeric(7, 3) NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "weigh_ins_user_id_local_date_unique" UNIQUE("user_id", "local_date"),
  CONSTRAINT "weigh_ins_user_id_client_id_unique" UNIQUE("user_id", "client_id"),
  CONSTRAINT "weigh_ins_weight_kg_positive" CHECK ("weight_kg" > 0)
);
--> statement-breakpoint
ALTER TABLE "weigh_ins" ADD CONSTRAINT "weigh_ins_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE TABLE "weekly_check_ins" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "week_start" date NOT NULL,
  "choice" text NOT NULL,
  "previous_target_kcal" numeric(9, 3) NOT NULL,
  "new_target_kcal" numeric(9, 3) NOT NULL,
  "suggested_target_kcal" numeric(9, 3),
  "burn_estimate_kcal" numeric(9, 3),
  "trend_weight_kg" numeric(7, 3),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "weekly_check_ins_user_id_week_start_unique" UNIQUE("user_id", "week_start"),
  CONSTRAINT "weekly_check_ins_choice_check" CHECK ("choice" in ('accept', 'keep'))
);
--> statement-breakpoint
ALTER TABLE "weekly_check_ins" ADD CONSTRAINT "weekly_check_ins_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "user_goals" ADD COLUMN "adaptive_target" boolean DEFAULT true NOT NULL;
--> statement-breakpoint
-- The weight from onboarding is the first weigh-in, dated the day the goal was made.
INSERT INTO "weigh_ins" ("user_id", "client_id", "local_date", "weight_kg")
SELECT g."user_id", gen_random_uuid(), (g."created_at" AT TIME ZONE p."timezone")::date, g."current_weight_kg"
FROM "user_goals" g
JOIN "user_profiles" p ON p."user_id" = g."user_id"
ON CONFLICT DO NOTHING;
