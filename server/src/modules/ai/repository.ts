import { and, desc, eq, isNull, lt, or, sql } from "drizzle-orm";

import type { BiteIqDatabase } from "../../db/client.js";
import { aiSettings, foods, mealPhotos, usualPortions } from "../../db/schema/index.js";
import type { MealType } from "../diary/contracts.js";
import type { AiMode, AiProvider, PhotoRetention } from "./contracts.js";

export interface StoredAiSettings {
  mode: AiMode;
  provider: AiProvider | null;
  baseUrl: string | null;
  model: string | null;
  apiKeyCiphertext: string | null;
  apiKeyLast4: string | null;
  photoRetention: PhotoRetention;
}

export const DEFAULT_AI_SETTINGS: StoredAiSettings = {
  mode: "off",
  provider: null,
  baseUrl: null,
  model: null,
  apiKeyCiphertext: null,
  apiKeyLast4: null,
  photoRetention: "thumbnail",
};

export interface NewMealPhoto {
  userId: string;
  clientId: string;
  kind: "meal" | "label";
  mealType: MealType;
  thumbnail: Buffer;
  image: Buffer | null;
  reading: unknown;
}

/** Photos never logged are removed after a day. Full photos kept for "30 days" go after 30. */
export const UNLOGGED_PHOTO_HOURS = 24;
export const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

export function createAiRepository(db: BiteIqDatabase) {
  return {
    async getSettings(userId: string): Promise<StoredAiSettings> {
      const [row] = await db.select().from(aiSettings).where(eq(aiSettings.userId, userId)).limit(1);
      if (!row) return DEFAULT_AI_SETTINGS;
      return {
        mode: row.mode as AiMode,
        provider: row.provider as AiProvider | null,
        baseUrl: row.baseUrl,
        model: row.model,
        apiKeyCiphertext: row.apiKeyCiphertext,
        apiKeyLast4: row.apiKeyLast4,
        photoRetention: row.photoRetention as PhotoRetention,
      };
    },

    async saveSettings(userId: string, settings: StoredAiSettings): Promise<void> {
      const values = { ...settings, updatedAt: new Date() };
      await db
        .insert(aiSettings)
        .values({ userId, ...values })
        .onConflictDoUpdate({ target: aiSettings.userId, set: values });
    },

    /** What the model may learn about portions: a food name and grams, newest first. */
    async usualPortionsForPrompt(userId: string, limit: number) {
      const rows = await db
        .select({ food: foods.name, grams: usualPortions.grams })
        .from(usualPortions)
        .innerJoin(foods, eq(foods.id, usualPortions.foodId))
        .where(eq(usualPortions.userId, userId))
        .orderBy(desc(usualPortions.updatedAt))
        .limit(limit);
      return rows.map((row) => ({ food: row.food, grams: Number(row.grams) }));
    },

    async setUsualPortion(userId: string, foodId: string, grams: number) {
      const [food] = await db
        .select({ name: foods.name })
        .from(foods)
        .where(and(eq(foods.id, foodId), isNull(foods.disabledAt)))
        .limit(1);
      if (!food) return null;
      const amount = grams.toFixed(4);
      await db
        .insert(usualPortions)
        .values({ userId, foodId, grams: amount })
        .onConflictDoUpdate({
          target: [usualPortions.userId, usualPortions.foodId],
          set: { grams: amount, updatedAt: new Date() },
        });
      return { foodId, foodName: food.name, grams: Math.round(grams) };
    },

    async findPhoto(userId: string, clientId: string) {
      const [row] = await db
        .select({ id: mealPhotos.id, reading: mealPhotos.reading })
        .from(mealPhotos)
        .where(and(eq(mealPhotos.userId, userId), eq(mealPhotos.clientId, clientId)))
        .limit(1);
      return row ?? null;
    },

    /** A retry with the same client id keeps the first reading. */
    async insertPhoto(photo: NewMealPhoto): Promise<string> {
      const [inserted] = await db
        .insert(mealPhotos)
        .values(photo)
        .onConflictDoNothing({ target: [mealPhotos.userId, mealPhotos.clientId] })
        .returning({ id: mealPhotos.id });
      if (inserted) return inserted.id;
      const existing = await this.findPhoto(photo.userId, photo.clientId);
      if (!existing) throw new Error("PHOTO_INSERT_FAILED");
      return existing.id;
    },

    async thumbnail(userId: string, photoId: string): Promise<Buffer | null> {
      const [row] = await db
        .select({ thumbnail: mealPhotos.thumbnail })
        .from(mealPhotos)
        .where(and(eq(mealPhotos.id, photoId), eq(mealPhotos.userId, userId)))
        .limit(1);
      return row?.thumbnail ?? null;
    },

    /** "Retake" or "Cancel" on a photo that was never logged. A logged photo stays. */
    async discardUnloggedPhoto(userId: string, photoId: string): Promise<boolean> {
      const deleted = await db
        .delete(mealPhotos)
        .where(
          and(eq(mealPhotos.id, photoId), eq(mealPhotos.userId, userId), isNull(mealPhotos.loggedAt)),
        )
        .returning({ id: mealPhotos.id });
      return deleted.length > 0;
    },

    /**
     * Enforces "Keep meal photos": drops full photos for people who keep
     * thumbnails only, and full photos older than 30 days for "30 days".
     * Removes photos that were read but never logged.
     */
    async cleanupPhotos(now: Date): Promise<{ imagesDropped: number; unloggedDeleted: number }> {
      const unloggedBefore = new Date(now.getTime() - UNLOGGED_PHOTO_HOURS * 60 * 60 * 1000);
      const deleted = await db
        .delete(mealPhotos)
        .where(and(isNull(mealPhotos.loggedAt), lt(mealPhotos.createdAt, unloggedBefore)))
        .returning({ id: mealPhotos.id });

      const thirtyDaysAgo = new Date(now.getTime() - THIRTY_DAYS_MS);
      const dropped = await db
        .update(mealPhotos)
        .set({ image: null })
        .where(
          and(
            sql`${mealPhotos.image} is not null`,
            or(
              sql`not exists (
                select 1 from ${aiSettings}
                where ${aiSettings.userId} = ${mealPhotos.userId}
                  and ${aiSettings.photoRetention} in ('30_days', 'forever')
              )`,
              and(
                lt(mealPhotos.createdAt, thirtyDaysAgo),
                sql`exists (
                  select 1 from ${aiSettings}
                  where ${aiSettings.userId} = ${mealPhotos.userId}
                    and ${aiSettings.photoRetention} = '30_days'
                )`,
              ),
            ),
          ),
        )
        .returning({ id: mealPhotos.id });
      return { imagesDropped: dropped.length, unloggedDeleted: deleted.length };
    },
  };
}

export type AiRepository = ReturnType<typeof createAiRepository>;
