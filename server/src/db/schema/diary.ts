import { sql } from "drizzle-orm";
import {
  check,
  date,
  foreignKey,
  index,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import { mealPhotos } from "./ai.js";
import { assistantConnections } from "./assistants.js";
import { user } from "./auth.js";
import { foods } from "./foods.js";
import { pots, recipes } from "./household.js";

const utcTimestamp = (name: string) => timestamp(name, { withTimezone: true });

export const diaryDays = pgTable(
  "diary_days",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    localDate: date("local_date").notNull(),
    goalSnapshot: jsonb("goal_snapshot").notNull(),
    createdAt: utcTimestamp("created_at").defaultNow().notNull(),
    updatedAt: utcTimestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    unique("diary_days_user_id_local_date_unique").on(
      table.userId,
      table.localDate,
    ),
    unique("diary_days_id_user_id_unique").on(table.id, table.userId),
    index("diary_days_user_id_local_date_idx").on(
      table.userId,
      table.localDate,
    ),
  ],
);

export const foodEntries = pgTable(
  "food_entries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    clientId: uuid("client_id").notNull(),
    diaryDayId: uuid("diary_day_id").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    mealType: text("meal_type").notNull(),
    entryKind: text("entry_kind").default("food").notNull(),
    foodId: uuid("food_id").references(() => foods.id, { onDelete: "set null" }),
    recipeId: uuid("recipe_id").references(() => recipes.id, { onDelete: "set null" }),
    /** Set on a share of a pot. Grams taken from a pot are the sum over its entries. */
    potId: uuid("pot_id").references(() => pots.id, { onDelete: "set null" }),
    foodNameSnapshot: text("food_name_snapshot").notNull(),
    brandSnapshot: text("brand_snapshot"),
    sourceSnapshot: jsonb("source_snapshot").notNull(),
    servingSnapshot: jsonb("serving_snapshot"),
    quantity: numeric("quantity", { precision: 12, scale: 4 }).notNull(),
    consumedGrams: numeric("consumed_grams", { precision: 12, scale: 4 }),
    consumedMilliliters: numeric("consumed_milliliters", {
      precision: 12,
      scale: 4,
    }),
    calorieSnapshot: numeric("calorie_snapshot", {
      precision: 18,
      scale: 6,
    }).notNull(),
    nutrientSnapshot: jsonb("nutrient_snapshot").notNull(),
    /** How the person captured it: "photo", "words", "barcode" or "label". Null for search and quick add. */
    captureMethod: text("capture_method"),
    mealPhotoId: uuid("meal_photo_id").references(() => mealPhotos.id, {
      onDelete: "set null",
    }),
    consumedAt: utcTimestamp("consumed_at").notNull(),
    /** The assistant that made or last changed this entry, if one did. */
    assistantConnectionId: uuid("assistant_connection_id").references(
      () => assistantConnections.id,
      { onDelete: "set null" },
    ),
    createdAt: utcTimestamp("created_at").defaultNow().notNull(),
    updatedAt: utcTimestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.diaryDayId, table.userId],
      foreignColumns: [diaryDays.id, diaryDays.userId],
      name: "food_entries_diary_day_id_user_id_diary_days_fk",
    }).onDelete("cascade"),
    unique("food_entries_user_id_client_id_unique").on(
      table.userId,
      table.clientId,
    ),
    index("food_entries_user_id_consumed_at_idx").on(
      table.userId,
      table.consumedAt,
    ),
    check(
      "food_entries_meal_type_check",
      sql`${table.mealType} in ('breakfast', 'lunch', 'dinner', 'snack')`,
    ),
    check("food_entries_quantity_positive", sql`${table.quantity} > 0`),
    check(
      "food_entries_consumed_grams_positive",
      sql`${table.consumedGrams} is null or ${table.consumedGrams} > 0`,
    ),
    check(
      "food_entries_consumed_milliliters_positive",
      sql`${table.consumedMilliliters} is null or ${table.consumedMilliliters} > 0`,
    ),
    index("food_entries_pot_id_idx")
      .on(table.potId)
      .where(sql`${table.potId} is not null`),
    check(
      "food_entries_entry_kind_shape_check",
      sql`(${table.entryKind} = 'food' and ${table.servingSnapshot} is not null and ${table.recipeId} is null and ${table.potId} is null and ((${table.consumedGrams} is not null and ${table.consumedMilliliters} is null) or (${table.consumedGrams} is null and ${table.consumedMilliliters} is not null))) or (${table.entryKind} = 'quick_add' and ${table.foodId} is null and ${table.servingSnapshot} is null and ${table.consumedGrams} is null and ${table.consumedMilliliters} is null and ${table.recipeId} is null and ${table.potId} is null) or (${table.entryKind} = 'recipe' and ${table.foodId} is null and ${table.servingSnapshot} is null and ${table.consumedGrams} is not null and ${table.consumedMilliliters} is null and ${table.potId} is null) or (${table.entryKind} = 'pot' and ${table.foodId} is null and ${table.servingSnapshot} is null and ${table.consumedGrams} is not null and ${table.consumedMilliliters} is null)`,
    ),
    check(
      "food_entries_capture_method_check",
      sql`${table.captureMethod} is null or ${table.captureMethod} in ('photo', 'words', 'barcode', 'label')`,
    ),
    check(
      "food_entries_calorie_snapshot_non_negative",
      sql`${table.calorieSnapshot} >= 0`,
    ),
  ],
);

export const dailyNutritionSummaries = pgTable(
  "daily_nutrition_summaries",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    localDate: date("local_date").notNull(),
    calorieTotal: numeric("calorie_total", {
      precision: 18,
      scale: 6,
    }).notNull(),
    nutrientTotals: jsonb("nutrient_totals").notNull(),
    goalSnapshot: jsonb("goal_snapshot").notNull(),
    updatedAt: utcTimestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.localDate] }),
    check(
      "daily_nutrition_summaries_calorie_total_non_negative",
      sql`${table.calorieTotal} >= 0`,
    ),
  ],
);
