import { sql } from "drizzle-orm";
import {
  check,
  customType,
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

import { user } from "./auth.js";
import { foods } from "./foods.js";

const utcTimestamp = (name: string) => timestamp(name, { withTimezone: true });

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => "bytea",
});

/** One row per person: which AI model reads their photos, and how long photos are kept. */
export const aiSettings = pgTable(
  "ai_settings",
  {
    userId: uuid("user_id")
      .primaryKey()
      .references(() => user.id, { onDelete: "cascade" }),
    mode: text("mode").default("off").notNull(),
    provider: text("provider"),
    baseUrl: text("base_url"),
    model: text("model"),
    /** AES-256-GCM, see modules/ai/secretBox.ts. Never sent back to the app. */
    apiKeyCiphertext: text("api_key_ciphertext"),
    apiKeyLast4: text("api_key_last4"),
    photoRetention: text("photo_retention").default("thumbnail").notNull(),
    createdAt: utcTimestamp("created_at").defaultNow().notNull(),
    updatedAt: utcTimestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    check(
      "ai_settings_mode_check",
      sql`${table.mode} in ('off', 'server_model', 'own_key')`,
    ),
    check(
      "ai_settings_provider_check",
      sql`${table.provider} is null or ${table.provider} in ('openrouter', 'anthropic', 'openai', 'openai_compatible')`,
    ),
    check(
      "ai_settings_photo_retention_check",
      sql`${table.photoRetention} in ('thumbnail', '30_days', 'forever')`,
    ),
  ],
);

/**
 * A photo the AI read. `image` is the shrunk photo; it is dropped when the
 * person keeps thumbnails only, or after 30 days. Rows never logged are
 * removed by the cleanup.
 */
export const mealPhotos = pgTable(
  "meal_photos",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    clientId: uuid("client_id").notNull(),
    kind: text("kind").notNull(),
    mealType: text("meal_type").notNull(),
    thumbnail: bytea("thumbnail").notNull(),
    image: bytea("image"),
    reading: jsonb("reading").notNull(),
    loggedAt: utcTimestamp("logged_at"),
    createdAt: utcTimestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    unique("meal_photos_user_id_client_id_unique").on(table.userId, table.clientId),
    index("meal_photos_created_at_idx").on(table.createdAt),
    check("meal_photos_kind_check", sql`${table.kind} in ('meal', 'label')`),
    check(
      "meal_photos_meal_type_check",
      sql`${table.mealType} in ('breakfast', 'lunch', 'dinner', 'snack')`,
    ),
  ],
);

/** The grams a person says they usually eat of a food, learned when they fix an AI guess. */
export const usualPortions = pgTable(
  "usual_portions",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    foodId: uuid("food_id")
      .notNull()
      .references(() => foods.id, { onDelete: "cascade" }),
    grams: numeric("grams", { precision: 12, scale: 4 }).notNull(),
    updatedAt: utcTimestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.foodId] }),
    check("usual_portions_grams_positive", sql`${table.grams} > 0`),
  ],
);
