-- Quick add entries hold a calorie number and no food, serving or weight.
-- Old rows are all food entries, so the default keeps them valid.
ALTER TABLE "food_entries" ADD COLUMN "entry_kind" text DEFAULT 'food' NOT NULL;
--> statement-breakpoint
ALTER TABLE "food_entries" ALTER COLUMN "serving_snapshot" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "food_entries" DROP CONSTRAINT "food_entries_consumed_basis_check";
--> statement-breakpoint
ALTER TABLE "food_entries" ADD CONSTRAINT "food_entries_entry_kind_shape_check"
  CHECK (
    (
      "entry_kind" = 'food'
      and "serving_snapshot" is not null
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
    )
  );
