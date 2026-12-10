import { asc, eq } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";

import type { BiteIqDatabase } from "../../db/client.js";
import {
  account,
  dailyNutritionSummaries,
  diaryDays,
  foodEntries,
  session,
  user,
  userGoals,
  userProfiles,
} from "../../db/schema/index.js";

/** Bump when a section changes shape in a way an importer must know about. */
export const EXPORT_FORMAT_VERSION = 1;

export type ExportSection = {
  name: string;
  /** Every table this section reads. A test checks that each table with a `user_id` column is here or in `tablesNotExported`. */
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
];

export const tablesNotExported: readonly { table: PgTable; reason: string }[] = [
  {
    table: session,
    reason: "Sign-in sessions are secret tokens for one device. They are not the person's data and stop working once the account is gone.",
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
