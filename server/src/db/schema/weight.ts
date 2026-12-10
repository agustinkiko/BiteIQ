import { sql } from "drizzle-orm";
import {
  check,
  date,
  numeric,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import { user } from "./auth.js";

const utcTimestamp = (name: string) => timestamp(name, { withTimezone: true });

/** One weight per person per local day. A second one that day replaces the first. */
export const weighIns = pgTable(
  "weigh_ins",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    clientId: uuid("client_id").notNull(),
    localDate: date("local_date").notNull(),
    weightKg: numeric("weight_kg", { precision: 7, scale: 3 }).notNull(),
    createdAt: utcTimestamp("created_at").defaultNow().notNull(),
    updatedAt: utcTimestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    unique("weigh_ins_user_id_local_date_unique").on(
      table.userId,
      table.localDate,
    ),
    unique("weigh_ins_user_id_client_id_unique").on(
      table.userId,
      table.clientId,
    ),
    check("weigh_ins_weight_kg_positive", sql`${table.weightKg} > 0`),
  ],
);

/** The answer to one weekly check-in, with the numbers the person saw. */
export const weeklyCheckIns = pgTable(
  "weekly_check_ins",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    weekStart: date("week_start").notNull(),
    choice: text("choice").notNull(),
    previousTargetKcal: numeric("previous_target_kcal", {
      precision: 9,
      scale: 3,
    }).notNull(),
    newTargetKcal: numeric("new_target_kcal", {
      precision: 9,
      scale: 3,
    }).notNull(),
    suggestedTargetKcal: numeric("suggested_target_kcal", {
      precision: 9,
      scale: 3,
    }),
    burnEstimateKcal: numeric("burn_estimate_kcal", {
      precision: 9,
      scale: 3,
    }),
    trendWeightKg: numeric("trend_weight_kg", { precision: 7, scale: 3 }),
    createdAt: utcTimestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    unique("weekly_check_ins_user_id_week_start_unique").on(
      table.userId,
      table.weekStart,
    ),
    check(
      "weekly_check_ins_choice_check",
      sql`${table.choice} in ('accept', 'keep')`,
    ),
  ],
);
