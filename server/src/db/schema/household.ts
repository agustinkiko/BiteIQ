import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { user } from "./auth.js";
import { foods } from "./foods.js";

const utcTimestamp = (name: string) => timestamp(name, { withTimezone: true });

/**
 * A kitchen shares recipes and pots between the people in it. Diaries, goals
 * and weight are never shared. The trigger in migration 0004 keeps one owner.
 */
export const kitchens = pgTable(
  "kitchens",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    clientId: uuid("client_id").notNull().unique("kitchens_client_id_unique"),
    name: text("name").notNull(),
    createdAt: utcTimestamp("created_at").defaultNow().notNull(),
    updatedAt: utcTimestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    check("kitchens_name_length", sql`char_length(${table.name}) between 1 and 60`),
  ],
);

export const kitchenMembers = pgTable(
  "kitchen_members",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    kitchenId: uuid("kitchen_id")
      .notNull()
      .references(() => kitchens.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
    joinedAt: utcTimestamp("joined_at").defaultNow().notNull(),
  },
  (table) => [
    unique("kitchen_members_user_id_unique").on(table.userId),
    uniqueIndex("kitchen_members_one_owner_idx")
      .on(table.kitchenId)
      .where(sql`${table.role} = 'owner'`),
    index("kitchen_members_kitchen_id_idx").on(table.kitchenId, table.joinedAt),
    check("kitchen_members_role_check", sql`${table.role} in ('owner', 'member')`),
  ],
);

export const kitchenInvites = pgTable(
  "kitchen_invites",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    clientId: uuid("client_id").notNull(),
    kitchenId: uuid("kitchen_id")
      .notNull()
      .references(() => kitchens.id, { onDelete: "cascade" }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** SHA-256 of the token in the link. The token itself is never stored. */
    tokenHash: text("token_hash").notNull().unique("kitchen_invites_token_hash_unique"),
    expiresAt: utcTimestamp("expires_at").notNull(),
    usedAt: utcTimestamp("used_at"),
    usedBy: uuid("used_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: utcTimestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    unique("kitchen_invites_created_by_client_id_unique").on(
      table.createdBy,
      table.clientId,
    ),
  ],
);

export const recipes = pgTable(
  "recipes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    clientId: uuid("client_id").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    servings: numeric("servings", { precision: 9, scale: 3 }).notNull(),
    totalGrams: numeric("total_grams", { precision: 12, scale: 4 }).notNull(),
    calorieTotal: numeric("calorie_total", { precision: 18, scale: 6 }).notNull(),
    nutrientTotals: jsonb("nutrient_totals").notNull(),
    createdAt: utcTimestamp("created_at").defaultNow().notNull(),
    updatedAt: utcTimestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    unique("recipes_user_id_client_id_unique").on(table.userId, table.clientId),
    index("recipes_user_id_idx").on(table.userId, table.createdAt),
    check("recipes_name_length", sql`char_length(${table.name}) between 1 and 80`),
    check("recipes_servings_positive", sql`${table.servings} > 0`),
    check("recipes_total_grams_positive", sql`${table.totalGrams} > 0`),
    check("recipes_calorie_total_non_negative", sql`${table.calorieTotal} >= 0`),
  ],
);

/** Each ingredient keeps the nutrients it had when the recipe was saved, like a diary entry. */
export const recipeIngredients = pgTable(
  "recipe_ingredients",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    recipeId: uuid("recipe_id")
      .notNull()
      .references(() => recipes.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    foodId: uuid("food_id").references(() => foods.id, { onDelete: "set null" }),
    foodNameSnapshot: text("food_name_snapshot").notNull(),
    brandSnapshot: text("brand_snapshot"),
    sourceSnapshot: jsonb("source_snapshot").notNull(),
    servingSnapshot: jsonb("serving_snapshot").notNull(),
    quantity: numeric("quantity", { precision: 12, scale: 4 }).notNull(),
    consumedGrams: numeric("consumed_grams", { precision: 12, scale: 4 }),
    consumedMilliliters: numeric("consumed_milliliters", { precision: 12, scale: 4 }),
    calorieSnapshot: numeric("calorie_snapshot", { precision: 18, scale: 6 }).notNull(),
    nutrientSnapshot: jsonb("nutrient_snapshot").notNull(),
  },
  (table) => [
    unique("recipe_ingredients_recipe_id_position_unique").on(
      table.recipeId,
      table.position,
    ),
    check("recipe_ingredients_quantity_positive", sql`${table.quantity} > 0`),
    check(
      "recipe_ingredients_calorie_snapshot_non_negative",
      sql`${table.calorieSnapshot} >= 0`,
    ),
  ],
);

/** One cooked pot of a recipe. Its numbers are copied from the recipe when it is saved. */
export const pots = pgTable(
  "pots",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    clientId: uuid("client_id").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    kitchenId: uuid("kitchen_id").references(() => kitchens.id, { onDelete: "set null" }),
    recipeId: uuid("recipe_id").references(() => recipes.id, { onDelete: "set null" }),
    nameSnapshot: text("name_snapshot").notNull(),
    servings: numeric("servings", { precision: 9, scale: 3 }).notNull(),
    cookedGrams: numeric("cooked_grams", { precision: 12, scale: 4 }).notNull(),
    calorieTotal: numeric("calorie_total", { precision: 18, scale: 6 }).notNull(),
    nutrientTotals: jsonb("nutrient_totals").notNull(),
    createdAt: utcTimestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    unique("pots_user_id_client_id_unique").on(table.userId, table.clientId),
    index("pots_kitchen_id_created_at_idx").on(table.kitchenId, table.createdAt),
    index("pots_user_id_created_at_idx").on(table.userId, table.createdAt),
    check("pots_servings_positive", sql`${table.servings} > 0`),
    check("pots_cooked_grams_positive", sql`${table.cookedGrams} > 0`),
    check("pots_calorie_total_non_negative", sql`${table.calorieTotal} >= 0`),
  ],
);

/** "Not tonight": the pot no longer shows on this person's Today. */
export const potDismissals = pgTable(
  "pot_dismissals",
  {
    potId: uuid("pot_id")
      .notNull()
      .references(() => pots.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: utcTimestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ name: "pot_dismissals_pot_id_user_id_pk", columns: [table.potId, table.userId] }),
  ],
);
