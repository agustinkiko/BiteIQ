import { asc, eq, inArray } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";

import type { BiteIqDatabase } from "../../db/client.js";
import {
  account,
  dailyNutritionSummaries,
  diaryDays,
  foodEntries,
  kitchenInvites,
  kitchenMembers,
  kitchens,
  potDismissals,
  pots,
  recipeIngredients,
  recipes,
  session,
  user,
  userGoals,
  userProfiles,
  weeklyCheckIns,
  weighIns,
} from "../../db/schema/index.js";
import { createHouseholdRepository } from "../household/repository.js";

/** Bump when a section changes shape in a way an importer must know about. */
export const EXPORT_FORMAT_VERSION = 1;

export type ExportSection = {
  name: string;
  /** Every table this section reads. A test checks that each table that points at a person is here or in `tablesNotExported`. */
  tables: readonly PgTable[];
  read: (db: BiteIqDatabase, userId: string) => Promise<unknown>;
};

/**
 * The export file, one section per entry, in file order. A new feature that
 * stores a person's rows adds one line here (or to `tablesNotExported`).
 */
export const exportSections: readonly ExportSection[] = [
  { name: "account", tables: [user, account], read: readAccount },
  { name: "profile", tables: [userProfiles], read: readProfile },
  { name: "goals", tables: [userGoals], read: readGoals },
  { name: "diaryDays", tables: [diaryDays, foodEntries], read: readDiaryDays },
  { name: "dailySummaries", tables: [dailyNutritionSummaries], read: readDailySummaries },
  { name: "kitchen", tables: [kitchenMembers, kitchens], read: readKitchen },
  { name: "recipes", tables: [recipes, recipeIngredients], read: readRecipes },
  { name: "pots", tables: [pots], read: readPots },
  { name: "potDismissals", tables: [potDismissals], read: readPotDismissals },
  { name: "weighIns", tables: [weighIns], read: readWeighIns },
  { name: "weeklyCheckIns", tables: [weeklyCheckIns], read: readWeeklyCheckIns },
];

export const tablesNotExported: readonly { table: PgTable; reason: string }[] = [
  {
    table: session,
    reason: "Sign-in sessions are secret tokens for one device. They are not the person's data and stop working once the account is gone.",
  },
  {
    table: kitchenInvites,
    reason: "Invite links are short-lived secrets for joining a kitchen. Only a hash of each link is stored, which is of no use to the person.",
  },
];

export async function buildExport(db: BiteIqDatabase, userId: string, exportedAt: Date) {
  const sections: Record<string, unknown> = {};
  for (const section of exportSections) {
    sections[section.name] = await section.read(db, userId);
  }
  return {
    format: "openbowl-export",
    formatVersion: EXPORT_FORMAT_VERSION,
    exportedAt: exportedAt.toISOString(),
    sections,
  };
}

function withoutUserId<T extends { userId: string }>({ userId, ...rest }: T): Omit<T, "userId"> {
  void userId;
  return rest;
}

async function readAccount(db: BiteIqDatabase, userId: string) {
  const [person] = await db
    .select({
      id: user.id,
      name: user.name,
      email: user.email,
      emailVerified: user.emailVerified,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    })
    .from(user)
    .where(eq(user.id, userId));
  // Only the method names: the account table also holds password hashes and provider tokens.
  const methods = await db
    .select({ providerId: account.providerId, createdAt: account.createdAt })
    .from(account)
    .where(eq(account.userId, userId))
    .orderBy(asc(account.createdAt));
  return { ...person, signInMethods: methods };
}

async function readProfile(db: BiteIqDatabase, userId: string) {
  const [profile] = await db.select().from(userProfiles).where(eq(userProfiles.userId, userId));
  return profile ? withoutUserId(profile) : null;
}

async function readGoals(db: BiteIqDatabase, userId: string) {
  const [goal] = await db.select().from(userGoals).where(eq(userGoals.userId, userId));
  return goal ? withoutUserId(goal) : null;
}

async function readDiaryDays(db: BiteIqDatabase, userId: string) {
  const days = await db
    .select()
    .from(diaryDays)
    .where(eq(diaryDays.userId, userId))
    .orderBy(asc(diaryDays.localDate));
  const entries = await db
    .select()
    .from(foodEntries)
    .where(eq(foodEntries.userId, userId))
    .orderBy(asc(foodEntries.consumedAt), asc(foodEntries.createdAt));
  return days.map((day) => ({
    ...withoutUserId(day),
    entries: entries
      .filter((entry) => entry.diaryDayId === day.id)
      .map((entry) => {
        const { diaryDayId, ...rest } = withoutUserId(entry);
        void diaryDayId;
        return rest;
      }),
  }));
}

async function readDailySummaries(db: BiteIqDatabase, userId: string) {
  const summaries = await db
    .select()
    .from(dailyNutritionSummaries)
    .where(eq(dailyNutritionSummaries.userId, userId))
    .orderBy(asc(dailyNutritionSummaries.localDate));
  return summaries.map(withoutUserId);
}

/**
 * The kitchen as the person sees it on Household: its name and each member's
 * display name and role. Never other members' ids, emails, diaries or calories.
 */
async function readKitchen(db: BiteIqDatabase, userId: string) {
  const household = await createHouseholdRepository(db).get(userId);
  if (!household) return null;
  return {
    name: household.name,
    yourRole: household.role,
    members: household.members.map((member) => ({
      name: member.name,
      role: member.role,
      joinedAt: member.joinedAt,
      isYou: member.isYou,
    })),
  };
}

/** Recipes this person made, with their ingredients. Other members' shared recipes are theirs. */
async function readRecipes(db: BiteIqDatabase, userId: string) {
  const own = await db
    .select()
    .from(recipes)
    .where(eq(recipes.userId, userId))
    .orderBy(asc(recipes.createdAt));
  if (own.length === 0) return [];
  const ingredients = await db
    .select()
    .from(recipeIngredients)
    .where(inArray(recipeIngredients.recipeId, own.map((recipe) => recipe.id)))
    .orderBy(asc(recipeIngredients.position));
  return own.map((recipe) => ({
    ...withoutUserId(recipe),
    ingredients: ingredients
      .filter((ingredient) => ingredient.recipeId === recipe.id)
      .map(({ recipeId, ...rest }) => {
        void recipeId;
        return rest;
      }),
  }));
}

/** Pots this person cooked. Who took a share lives in each member's own diary. */
async function readPots(db: BiteIqDatabase, userId: string) {
  const rows = await db.select().from(pots).where(eq(pots.userId, userId)).orderBy(asc(pots.createdAt));
  return rows.map(withoutUserId);
}

async function readPotDismissals(db: BiteIqDatabase, userId: string) {
  const rows = await db
    .select()
    .from(potDismissals)
    .where(eq(potDismissals.userId, userId))
    .orderBy(asc(potDismissals.createdAt));
  return rows.map(withoutUserId);
}

async function readWeighIns(db: BiteIqDatabase, userId: string) {
  const rows = await db.select().from(weighIns).where(eq(weighIns.userId, userId)).orderBy(asc(weighIns.localDate));
  return rows.map(withoutUserId);
}

async function readWeeklyCheckIns(db: BiteIqDatabase, userId: string) {
  const rows = await db
    .select()
    .from(weeklyCheckIns)
    .where(eq(weeklyCheckIns.userId, userId))
    .orderBy(asc(weeklyCheckIns.weekStart));
  return rows.map(withoutUserId);
}
