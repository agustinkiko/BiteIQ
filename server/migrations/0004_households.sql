-- Phase 5: kitchens (households), shared recipes and shared pots.
-- Only new tables, two nullable columns and a wider shape check, so the
-- previous release keeps working while this runs.
CREATE TABLE "kitchens" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "client_id" uuid NOT NULL,
  "name" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "kitchens_client_id_unique" UNIQUE ("client_id"),
  CONSTRAINT "kitchens_name_length" CHECK (char_length("name") between 1 and 60)
);
--> statement-breakpoint
CREATE TABLE "kitchen_members" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "kitchen_id" uuid NOT NULL REFERENCES "kitchens"("id") ON DELETE cascade,
  "user_id" uuid NOT NULL REFERENCES "user"("id") ON DELETE cascade,
  "role" text NOT NULL,
  "joined_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "kitchen_members_user_id_unique" UNIQUE ("user_id"),
  CONSTRAINT "kitchen_members_role_check" CHECK ("role" in ('owner', 'member'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "kitchen_members_one_owner_idx" ON "kitchen_members" ("kitchen_id") WHERE "role" = 'owner';
--> statement-breakpoint
CREATE INDEX "kitchen_members_kitchen_id_idx" ON "kitchen_members" ("kitchen_id", "joined_at");
--> statement-breakpoint
CREATE TABLE "kitchen_invites" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "client_id" uuid NOT NULL,
  "kitchen_id" uuid NOT NULL REFERENCES "kitchens"("id") ON DELETE cascade,
  "created_by" uuid NOT NULL REFERENCES "user"("id") ON DELETE cascade,
  "token_hash" text NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "used_at" timestamp with time zone,
  "used_by" uuid REFERENCES "user"("id") ON DELETE set null,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "kitchen_invites_token_hash_unique" UNIQUE ("token_hash"),
  CONSTRAINT "kitchen_invites_created_by_client_id_unique" UNIQUE ("created_by", "client_id")
);
--> statement-breakpoint
CREATE TABLE "recipes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "client_id" uuid NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "user"("id") ON DELETE cascade,
  "name" text NOT NULL,
  "servings" numeric(9, 3) NOT NULL,
  "total_grams" numeric(12, 4) NOT NULL,
  "calorie_total" numeric(18, 6) NOT NULL,
  "nutrient_totals" jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "recipes_user_id_client_id_unique" UNIQUE ("user_id", "client_id"),
  CONSTRAINT "recipes_name_length" CHECK (char_length("name") between 1 and 80),
  CONSTRAINT "recipes_servings_positive" CHECK ("servings" > 0),
  CONSTRAINT "recipes_total_grams_positive" CHECK ("total_grams" > 0),
  CONSTRAINT "recipes_calorie_total_non_negative" CHECK ("calorie_total" >= 0)
);
--> statement-breakpoint
CREATE INDEX "recipes_user_id_idx" ON "recipes" ("user_id", "created_at");
--> statement-breakpoint
CREATE TABLE "recipe_ingredients" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "recipe_id" uuid NOT NULL REFERENCES "recipes"("id") ON DELETE cascade,
  "position" integer NOT NULL,
  "food_id" uuid REFERENCES "foods"("id") ON DELETE set null,
  "food_name_snapshot" text NOT NULL,
  "brand_snapshot" text,
  "source_snapshot" jsonb NOT NULL,
  "serving_snapshot" jsonb NOT NULL,
  "quantity" numeric(12, 4) NOT NULL,
  "consumed_grams" numeric(12, 4),
  "consumed_milliliters" numeric(12, 4),
  "calorie_snapshot" numeric(18, 6) NOT NULL,
  "nutrient_snapshot" jsonb NOT NULL,
  CONSTRAINT "recipe_ingredients_recipe_id_position_unique" UNIQUE ("recipe_id", "position"),
  CONSTRAINT "recipe_ingredients_quantity_positive" CHECK ("quantity" > 0),
  CONSTRAINT "recipe_ingredients_calorie_snapshot_non_negative" CHECK ("calorie_snapshot" >= 0)
);
--> statement-breakpoint
CREATE TABLE "pots" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "client_id" uuid NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "user"("id") ON DELETE cascade,
  "kitchen_id" uuid REFERENCES "kitchens"("id") ON DELETE set null,
  "recipe_id" uuid REFERENCES "recipes"("id") ON DELETE set null,
  "name_snapshot" text NOT NULL,
  "servings" numeric(9, 3) NOT NULL,
  "cooked_grams" numeric(12, 4) NOT NULL,
  "calorie_total" numeric(18, 6) NOT NULL,
  "nutrient_totals" jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "pots_user_id_client_id_unique" UNIQUE ("user_id", "client_id"),
  CONSTRAINT "pots_servings_positive" CHECK ("servings" > 0),
  CONSTRAINT "pots_cooked_grams_positive" CHECK ("cooked_grams" > 0),
  CONSTRAINT "pots_calorie_total_non_negative" CHECK ("calorie_total" >= 0)
);
--> statement-breakpoint
CREATE INDEX "pots_kitchen_id_created_at_idx" ON "pots" ("kitchen_id", "created_at");
--> statement-breakpoint
CREATE INDEX "pots_user_id_created_at_idx" ON "pots" ("user_id", "created_at");
--> statement-breakpoint
CREATE TABLE "pot_dismissals" (
  "pot_id" uuid NOT NULL REFERENCES "pots"("id") ON DELETE cascade,
  "user_id" uuid NOT NULL REFERENCES "user"("id") ON DELETE cascade,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "pot_dismissals_pot_id_user_id_pk" PRIMARY KEY ("pot_id", "user_id")
);
--> statement-breakpoint
ALTER TABLE "food_entries" ADD COLUMN "recipe_id" uuid REFERENCES "recipes"("id") ON DELETE set null;
--> statement-breakpoint
ALTER TABLE "food_entries" ADD COLUMN "pot_id" uuid REFERENCES "pots"("id") ON DELETE set null;
--> statement-breakpoint
CREATE INDEX "food_entries_pot_id_idx" ON "food_entries" ("pot_id") WHERE "pot_id" IS NOT NULL;
--> statement-breakpoint
-- A recipe portion and a pot share are weighed in grams and have no food or
-- serving. A pot share keeps its pot, so the pot knows how much is left.
ALTER TABLE "food_entries" DROP CONSTRAINT "food_entries_entry_kind_shape_check";
--> statement-breakpoint
ALTER TABLE "food_entries" ADD CONSTRAINT "food_entries_entry_kind_shape_check"
  CHECK (
    (
      "entry_kind" = 'food'
      and "serving_snapshot" is not null
      and "recipe_id" is null
      and "pot_id" is null
      and (
        ("consumed_grams" is not null and "consumed_milliliters" is null)
        or ("consumed_grams" is null and "consumed_milliliters" is not null)
      )
    )
    or (
      "entry_kind" = 'quick_add'
      and "food_id" is null
      and "serving_snapshot" is null
      and "consumed_grams" is null
      and "consumed_milliliters" is null
      and "recipe_id" is null
      and "pot_id" is null
    )
    or (
      "entry_kind" = 'recipe'
      and "food_id" is null
      and "serving_snapshot" is null
      and "consumed_grams" is not null
      and "consumed_milliliters" is null
      and "pot_id" is null
    )
    or (
      "entry_kind" = 'pot'
      and "food_id" is null
      and "serving_snapshot" is null
      and "consumed_grams" is not null
      and "consumed_milliliters" is null
    )
  );
--> statement-breakpoint
-- A kitchen never stays without an owner. When the owner's membership goes
-- (they leave, or their user row is deleted), the longest-standing member
-- becomes the owner. When nobody is left, the kitchen is deleted.
-- The app does the same in handOverKitchen(); this covers a plain user delete.
CREATE FUNCTION "kitchen_members_hand_over"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."role" <> 'owner' THEN
    RETURN NULL;
  END IF;
  -- The kitchen itself is being deleted, which removed this member.
  IF NOT EXISTS (SELECT 1 FROM "kitchens" WHERE "id" = OLD."kitchen_id") THEN
    RETURN NULL;
  END IF;
  UPDATE "kitchen_members" SET "role" = 'owner'
  WHERE "id" = (
    SELECT "id" FROM "kitchen_members"
    WHERE "kitchen_id" = OLD."kitchen_id"
    ORDER BY "joined_at", "id"
    LIMIT 1
  );
  IF NOT FOUND THEN
    DELETE FROM "kitchens" WHERE "id" = OLD."kitchen_id";
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "kitchen_members_hand_over_trigger"
AFTER DELETE ON "kitchen_members"
FOR EACH ROW EXECUTE FUNCTION "kitchen_members_hand_over"();
