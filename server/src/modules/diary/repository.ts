import { createHash } from "node:crypto";

import { Decimal } from "decimal.js";
import {
  and,
  asc,
  eq,
  isNull,
  sql,
  type ExtractTablesWithRelations,
} from "drizzle-orm";
import type { NodePgTransaction } from "drizzle-orm/node-postgres";
import { z } from "zod";

import type { BiteIqDatabase } from "../../db/client.js";
import * as schema from "../../db/schema/index.js";
import {
  dailyNutritionSummaries,
  diaryDays,
  foodEntries,
  foodExternalSources,
  foodNutrients,
  foodServings,
  foods,
  mealPhotos,
  nutrientDefinitions,
  userGoals,
  userProfiles,
} from "../../db/schema/index.js";
import type { NutrientValues } from "../foods/contracts.js";
import { calculateServingNutrition } from "../foods/nutrition.js";
import type {
  CaptureMethod,
  CopyDiaryInput,
  CreateDiaryEntryInput,
  CreateQuickAddInput,
  DiaryDayDto,
  DiaryEntryDto,
  DiaryGoalSnapshot,
  DiaryServingSnapshot,
  DiarySourceSnapshot,
  MealType,
  PreviousMealDto,
  UpdateDiaryEntryInput,
  UpdateQuickAddInput,
} from "./contracts.js";
import { localDateSchema, normalizeQuantity } from "./contracts.js";

const authenticatedUserIdSchema = z.string().uuid();

type DiaryTransaction = NodePgTransaction<
  typeof schema,
  ExtractTablesWithRelations<typeof schema>
>;
type StoredEntry = typeof foodEntries.$inferSelect;

/** The columns that say what was eaten. The two entry kinds fill them differently. */
type EntryValues = Pick<
  typeof foodEntries.$inferInsert,
  | "entryKind"
  | "foodId"
  | "foodNameSnapshot"
  | "brandSnapshot"
  | "sourceSnapshot"
  | "servingSnapshot"
  | "quantity"
  | "consumedGrams"
  | "consumedMilliliters"
  | "calorieSnapshot"
  | "nutrientSnapshot"
>;
type BuildEntryValues = (
  transaction: DiaryTransaction,
) => Promise<EntryValues & Partial<CaptureValues>>;
type CaptureValues = Pick<typeof foodEntries.$inferInsert, "captureMethod" | "mealPhotoId">;
type EntryPlacement = { mealType: MealType; consumedAt: string };

const QUICK_ADD_NAME = "Quick add";
const NO_SOURCE: DiarySourceSnapshot = {
  provider: null,
  externalId: null,
  datasetType: null,
  providerUpdatedAt: null,
  importedAt: null,
  verificationState: null,
  attribution: null,
  licenseCategory: null,
};

export class DiaryRepositoryError extends Error {
  public constructor(
    public readonly code:
      | "PROFILE_REQUIRED"
      | "FOOD_NOT_FOUND"
      | "SERVING_NOT_FOUND"
      | "INVALID_QUANTITY"
      | "INVALID_NUTRITION"
      | "INVALID_COPY"
      | "PHOTO_NOT_FOUND",
    message: string,
  ) {
    super(message);
    this.name = "DiaryRepositoryError";
  }
}

export function createDiaryRepository(db: BiteIqDatabase) {
  return {
    async getDiary(userId: string, localDate: string): Promise<DiaryDayDto> {
      const ownerId = authenticatedUserIdSchema.parse(userId);
      const date = localDateSchema.parse(localDate);
      return db.transaction(
        (transaction) => loadDiary(transaction, ownerId, date),
        { isolationLevel: "repeatable read", accessMode: "read only" },
      );
    },

    async createEntry(
      userId: string,
      input: CreateDiaryEntryInput,
    ): Promise<DiaryDayDto> {
      const quantity = normalizeInputQuantity(input.quantity);
      return insertEntry(db, userId, input, async (transaction) => ({
        ...(await foodEntryValues(transaction, input.foodId, input.servingId, quantity)),
        ...(await captureValues(transaction, userId, input.captureMethod, input.photoId)),
      }));
    },

    async createQuickAdd(
      userId: string,
      input: CreateQuickAddInput,
    ): Promise<DiaryDayDto> {
      return insertEntry(db, userId, input, async () => quickAddValues(input));
    },

    async updateEntry(
      userId: string,
      entryId: string,
      input: UpdateDiaryEntryInput,
    ): Promise<DiaryDayDto | null> {
      const quantity = normalizeInputQuantity(input.quantity);
      return replaceEntry(db, userId, entryId, input, (transaction) =>
        foodEntryValues(transaction, input.foodId, input.servingId, quantity),
      );
    },

    async updateQuickAdd(
      userId: string,
      entryId: string,
      input: UpdateQuickAddInput,
    ): Promise<DiaryDayDto | null> {
      return replaceEntry(db, userId, entryId, input, async () =>
        quickAddValues(input),
      );
    },

    /**
     * Copies a day, or one meal of it, onto the day that holds `consumedAt`.
     * A repeat with the same `clientId` adds nothing.
     */
    async copyEntries(
      userId: string,
      targetDate: string,
      input: CopyDiaryInput,
    ): Promise<{ diary: DiaryDayDto; copied: number }> {
      const ownerId = authenticatedUserIdSchema.parse(userId);
      const toDate = localDateSchema.parse(targetDate);
      return db.transaction(async (transaction) => {
        const timezone = await loadTimezone(transaction, ownerId);
        if (localDateForInstant(input.consumedAt, timezone) !== toDate) {
          throw new DiaryRepositoryError(
            "INVALID_COPY",
            "The time does not fall on that diary date.",
          );
        }
        if (input.fromDate === toDate) {
          throw new DiaryRepositoryError(
            "INVALID_COPY",
            "Pick a different day to copy from.",
          );
        }
        for (const date of [input.fromDate, toDate].sort()) {
          await advisoryLock(transaction, diaryLockKey(ownerId, date));
        }

        const sources = await transaction
          .select({ entry: foodEntries })
          .from(foodEntries)
          .innerJoin(diaryDays, eq(diaryDays.id, foodEntries.diaryDayId))
          .where(
            and(
              eq(foodEntries.userId, ownerId),
              eq(diaryDays.localDate, input.fromDate),
              input.mealType
                ? eq(foodEntries.mealType, input.mealType)
                : undefined,
            ),
          )
          .orderBy(
            asc(foodEntries.consumedAt),
            asc(foodEntries.createdAt),
            asc(foodEntries.id),
          );
        if (sources.length === 0) {
          return {
            diary: await loadDiary(transaction, ownerId, toDate),
            copied: 0,
          };
        }

        const day = await ensureDiaryDay(transaction, ownerId, toDate);
        const now = Date.now();
        const inserted = await transaction
          .insert(foodEntries)
          .values(
            sources.map(({ entry }, index) => {
              // One millisecond apart, so the copies keep the source order.
              const stamp = new Date(now + index);
              return {
                clientId: copyClientId(input.clientId, entry.id),
                diaryDayId: day.id,
                userId: ownerId,
                mealType: entry.mealType,
                entryKind: entry.entryKind,
                foodId: entry.foodId,
                foodNameSnapshot: entry.foodNameSnapshot,
                brandSnapshot: entry.brandSnapshot,
                sourceSnapshot: entry.sourceSnapshot,
                servingSnapshot: entry.servingSnapshot,
                quantity: entry.quantity,
                consumedGrams: entry.consumedGrams,
                consumedMilliliters: entry.consumedMilliliters,
                calorieSnapshot: entry.calorieSnapshot,
                nutrientSnapshot: entry.nutrientSnapshot,
                consumedAt: new Date(input.consumedAt),
                createdAt: stamp,
                updatedAt: stamp,
              };
            }),
          )
          .onConflictDoNothing({
            target: [foodEntries.userId, foodEntries.clientId],
          })
          .returning({ id: foodEntries.id });
        await persistSummary(
          transaction,
          ownerId,
          toDate,
          day.goalSnapshot as DiaryGoalSnapshot,
        );
        return {
          diary: await loadDiary(transaction, ownerId, toDate),
          copied: inserted.length,
        };
      });
    },

    /** For each meal, the latest earlier day that has entries in that meal. */
    async previousMeals(
      userId: string,
      localDate: string,
    ): Promise<PreviousMealDto[]> {
      const ownerId = authenticatedUserIdSchema.parse(userId);
      const before = localDateSchema.parse(localDate);
      const result = await db.execute<{
        meal_type: MealType;
        local_date: string;
        name: string;
        calories: string;
      }>(sql`
        with latest as (
          select ${foodEntries.mealType} as meal_type,
                 max(${diaryDays.localDate}) as local_date
          from ${foodEntries}
          join ${diaryDays} on ${diaryDays.id} = ${foodEntries.diaryDayId}
          where ${foodEntries.userId} = ${ownerId}
            and ${diaryDays.localDate} < ${before}::date
          group by ${foodEntries.mealType}
        )
        select ${foodEntries.mealType} as meal_type,
               ${diaryDays.localDate}::text as local_date,
               ${foodEntries.foodNameSnapshot} as name,
               ${foodEntries.calorieSnapshot}::text as calories
        from latest
        join ${diaryDays}
          on ${diaryDays.userId} = ${ownerId}
         and ${diaryDays.localDate} = latest.local_date
        join ${foodEntries}
          on ${foodEntries.diaryDayId} = ${diaryDays.id}
         and ${foodEntries.mealType} = latest.meal_type
        order by ${foodEntries.consumedAt}, ${foodEntries.createdAt}, ${foodEntries.id}
      `);

      const meals = new Map<MealType, PreviousMealDto & { total: Decimal }>();
      for (const row of result.rows) {
        const meal = meals.get(row.meal_type) ?? {
          mealType: row.meal_type,
          localDate: row.local_date,
          entryCount: 0,
          calorieTotal: "0.000000",
          names: [],
          total: new Decimal(0),
        };
        meal.entryCount += 1;
        meal.total = meal.total.plus(row.calories);
        meal.names.push(row.name);
        meals.set(row.meal_type, meal);
      }
      return MEAL_ORDER.flatMap((mealType) => {
        const meal = meals.get(mealType);
        if (!meal) return [];
        const { total, ...dto } = meal;
        return [{ ...dto, calorieTotal: total.toFixed(6) }];
      });
    },

    async deleteEntry(
      userId: string,
      entryId: string,
    ): Promise<DiaryDayDto | null> {
      const ownerId = authenticatedUserIdSchema.parse(userId);
      const id = z.string().uuid().parse(entryId);
      return db.transaction(async (transaction) => {
        await advisoryLock(transaction, `diary-entry:${id}`);
        const existing = await findOwnedEntry(transaction, ownerId, id);
        if (!existing) return null;

        await advisoryLock(transaction, diaryLockKey(ownerId, existing.localDate));
        const day = await lockDiaryDay(transaction, ownerId, existing.localDate);
        await transaction
          .delete(foodEntries)
          .where(and(eq(foodEntries.id, id), eq(foodEntries.userId, ownerId)));
        await persistSummary(
          transaction,
          ownerId,
          existing.localDate,
          day.goalSnapshot as DiaryGoalSnapshot,
        );
        return loadDiary(transaction, ownerId, existing.localDate);
      });
    },
  };
}

const MEAL_ORDER: MealType[] = ["breakfast", "lunch", "dinner", "snack"];

async function insertEntry(
  db: BiteIqDatabase,
  userId: string,
  input: EntryPlacement & { clientId: string },
  buildValues: BuildEntryValues,
): Promise<DiaryDayDto> {
  const ownerId = authenticatedUserIdSchema.parse(userId);
  return db.transaction(async (transaction) => {
    await advisoryLock(transaction, `diary-client:${ownerId}:${input.clientId}`);
    const existing = await findByClientId(transaction, ownerId, input.clientId);
    if (existing) {
      return loadDiary(transaction, ownerId, existing.localDate);
    }

    const timezone = await loadTimezone(transaction, ownerId);
    const localDate = localDateForInstant(input.consumedAt, timezone);
    await advisoryLock(transaction, diaryLockKey(ownerId, localDate));
    const day = await ensureDiaryDay(transaction, ownerId, localDate);
    const values = await buildValues(transaction);
    await transaction.insert(foodEntries).values({
      clientId: input.clientId,
      diaryDayId: day.id,
      userId: ownerId,
      mealType: input.mealType,
      ...values,
      consumedAt: new Date(input.consumedAt),
      updatedAt: new Date(),
    });
    await persistSummary(
      transaction,
      ownerId,
      localDate,
      day.goalSnapshot as DiaryGoalSnapshot,
    );
    return loadDiary(transaction, ownerId, localDate);
  });
}

async function replaceEntry(
  db: BiteIqDatabase,
  userId: string,
  entryId: string,
  input: EntryPlacement,
  buildValues: BuildEntryValues,
): Promise<DiaryDayDto | null> {
  const ownerId = authenticatedUserIdSchema.parse(userId);
  const id = z.string().uuid().parse(entryId);
  return db.transaction(async (transaction) => {
    await advisoryLock(transaction, `diary-entry:${id}`);
    const existing = await findOwnedEntry(transaction, ownerId, id);
    if (!existing) return null;

    const timezone = await loadTimezone(transaction, ownerId);
    const nextLocalDate = localDateForInstant(input.consumedAt, timezone);
    const dates = [...new Set([existing.localDate, nextLocalDate])].sort();
    for (const date of dates) {
      await advisoryLock(transaction, diaryLockKey(ownerId, date));
    }

    const sourceDay = await lockDiaryDay(transaction, ownerId, existing.localDate);
    const targetDay =
      nextLocalDate === existing.localDate
        ? sourceDay
        : await ensureDiaryDay(transaction, ownerId, nextLocalDate);
    const values = await buildValues(transaction);
    await transaction
      .update(foodEntries)
      .set({
        diaryDayId: targetDay.id,
        mealType: input.mealType,
        ...values,
        consumedAt: new Date(input.consumedAt),
        updatedAt: new Date(),
      })
      .where(and(eq(foodEntries.id, id), eq(foodEntries.userId, ownerId)));

    await persistSummary(
      transaction,
      ownerId,
      existing.localDate,
      sourceDay.goalSnapshot as DiaryGoalSnapshot,
    );
    if (nextLocalDate !== existing.localDate) {
      await persistSummary(
        transaction,
        ownerId,
        nextLocalDate,
        targetDay.goalSnapshot as DiaryGoalSnapshot,
      );
    }
    return loadDiary(transaction, ownerId, nextLocalDate);
  });
}

async function foodEntryValues(
  transaction: DiaryTransaction,
  foodId: string,
  servingId: string,
  quantity: string,
): Promise<EntryValues> {
  return {
    entryKind: "food",
    foodId,
    quantity,
    ...(await buildSnapshot(transaction, foodId, servingId, quantity)),
  };
}

/**
 * Marks an entry as captured by photo, words, barcode or label. A photo id
 * must be the person's own; logging from it keeps the photo past the
 * cleanup of photos that were read but never logged.
 */
async function captureValues(
  transaction: DiaryTransaction,
  userId: string,
  captureMethod: CaptureMethod | undefined,
  photoId: string | undefined,
): Promise<CaptureValues> {
  if (!photoId) return { captureMethod: captureMethod ?? null, mealPhotoId: null };
  const [photo] = await transaction
    .update(mealPhotos)
    .set({ loggedAt: sql`coalesce(${mealPhotos.loggedAt}, now())` })
    .where(and(eq(mealPhotos.id, photoId), eq(mealPhotos.userId, userId)))
    .returning({ id: mealPhotos.id });
  if (!photo) {
    throw new DiaryRepositoryError("PHOTO_NOT_FOUND", "That photo is no longer kept. Take it again.");
  }
  return { captureMethod: captureMethod ?? "photo", mealPhotoId: photo.id };
}

function quickAddValues(
  input: Omit<UpdateQuickAddInput, keyof EntryPlacement>,
): EntryValues {
  const nutrients: NutrientValues = {};
  const macros = {
    protein: input.proteinGrams,
    carbohydrate: input.carbohydrateGrams,
    fat: input.fatGrams,
  };
  for (const [name, grams] of Object.entries(macros)) {
    // A macro the person left blank stays unreported, not zero.
    if (grams !== undefined) {
      nutrients[name] = { amount: new Decimal(grams).toFixed(6), unit: "g" };
    }
  }
  return {
    entryKind: "quick_add",
    foodId: null,
    foodNameSnapshot: input.name ?? QUICK_ADD_NAME,
    brandSnapshot: null,
    sourceSnapshot: NO_SOURCE,
    servingSnapshot: null,
    quantity: "1.0000",
    consumedGrams: null,
    consumedMilliliters: null,
    calorieSnapshot: new Decimal(input.calories).toFixed(6),
    nutrientSnapshot: nutrients,
  };
}

/** The same copy request and source entry always give the same entry id. */
function copyClientId(copyId: string, sourceEntryId: string): string {
  const bytes = createHash("sha256")
    .update(`${copyId}:${sourceEntryId}`)
    .digest()
    .subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

async function advisoryLock(
  transaction: DiaryTransaction,
  key: string,
): Promise<void> {
  await transaction.execute(sql`select pg_advisory_xact_lock(hashtext(${key}))`);
}

function diaryLockKey(userId: string, localDate: string): string {
  return `diary-day:${userId}:${localDate}`;
}

async function loadTimezone(
  transaction: DiaryTransaction,
  userId: string,
): Promise<string> {
  const [profile] = await transaction
    .select({ timezone: userProfiles.timezone })
    .from(userProfiles)
    .where(eq(userProfiles.userId, userId))
    .limit(1);
  if (!profile) {
    throw new DiaryRepositoryError(
      "PROFILE_REQUIRED",
      "Complete your profile before using the diary.",
    );
  }
  return profile.timezone;
}

function localDateForInstant(consumedAt: string, timezone: string): string {
  const instant = new Date(consumedAt);
  if (!Number.isFinite(instant.getTime())) {
    throw new DiaryRepositoryError("INVALID_NUTRITION", "Invalid consumed time.");
  }
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(instant);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

async function loadGoalSnapshot(
  transaction: DiaryTransaction,
  userId: string,
): Promise<DiaryGoalSnapshot> {
  const [goal] = await transaction
    .select({
      goalType: userGoals.goalType,
      calorieTargetKcal: userGoals.calorieTargetKcal,
      proteinTargetG: userGoals.proteinTargetG,
      carbohydrateTargetG: userGoals.carbohydrateTargetG,
      fatTargetG: userGoals.fatTargetG,
      targetMode: userGoals.targetMode,
      isManualCalorieTarget: userGoals.isManualCalorieTarget,
    })
    .from(userGoals)
    .where(eq(userGoals.userId, userId))
    .limit(1);
  return goal ?? {};
}

async function ensureDiaryDay(
  transaction: DiaryTransaction,
  userId: string,
  localDate: string,
) {
  const goalSnapshot = await loadGoalSnapshot(transaction, userId);
  await transaction
    .insert(diaryDays)
    .values({ userId, localDate, goalSnapshot })
    .onConflictDoNothing({ target: [diaryDays.userId, diaryDays.localDate] });
  return lockDiaryDay(transaction, userId, localDate);
}

async function lockDiaryDay(
  transaction: DiaryTransaction,
  userId: string,
  localDate: string,
) {
  const [day] = await transaction
    .select()
    .from(diaryDays)
    .where(and(eq(diaryDays.userId, userId), eq(diaryDays.localDate, localDate)))
    .limit(1)
    .for("update");
  if (!day) throw new Error("DIARY_DAY_NOT_FOUND");
  return day;
}

async function findByClientId(
  transaction: DiaryTransaction,
  userId: string,
  clientId: string,
) {
  const [entry] = await transaction
    .select({ localDate: diaryDays.localDate })
    .from(foodEntries)
    .innerJoin(diaryDays, eq(diaryDays.id, foodEntries.diaryDayId))
    .where(and(eq(foodEntries.userId, userId), eq(foodEntries.clientId, clientId)))
    .limit(1);
  return entry ?? null;
}

async function findOwnedEntry(
  transaction: DiaryTransaction,
  userId: string,
  entryId: string,
) {
  const [entry] = await transaction
    .select({ entry: foodEntries, localDate: diaryDays.localDate })
    .from(foodEntries)
    .innerJoin(diaryDays, eq(diaryDays.id, foodEntries.diaryDayId))
    .where(and(eq(foodEntries.id, entryId), eq(foodEntries.userId, userId)))
    .limit(1)
    .for("update");
  return entry ?? null;
}

async function buildSnapshot(
  transaction: DiaryTransaction,
  foodId: string,
  servingId: string,
  quantity: string,
) {
  const [food] = await transaction
    .select()
    .from(foods)
    .where(and(eq(foods.id, foodId), isNull(foods.disabledAt)))
    .limit(1);
  if (!food) {
    throw new DiaryRepositoryError(
      "FOOD_NOT_FOUND",
      "That food is no longer available. Search again.",
    );
  }

  const [serving] = await transaction
    .select()
    .from(foodServings)
    .where(and(eq(foodServings.id, servingId), eq(foodServings.foodId, foodId)))
    .limit(1);
  if (!serving) {
    throw new DiaryRepositoryError(
      "SERVING_NOT_FOUND",
      "That serving is no longer available. Search again.",
    );
  }

  const nutrientRows = await transaction
    .select({
      canonicalName: nutrientDefinitions.canonicalName,
      unit: nutrientDefinitions.unit,
      amount: foodNutrients.amount,
      basisQuantity: foodNutrients.basisQuantity,
      basisUnit: foodNutrients.basisUnit,
    })
    .from(foodNutrients)
    .innerJoin(
      nutrientDefinitions,
      eq(nutrientDefinitions.id, foodNutrients.nutrientId),
    )
    .where(eq(foodNutrients.foodId, foodId))
    .orderBy(asc(nutrientDefinitions.displayOrder));
  const calories = nutrientRows.find((row) => row.canonicalName === "calories");
  if (!calories || (calories.basisUnit !== "g" && calories.basisUnit !== "ml")) {
    throw new DiaryRepositoryError(
      "INVALID_NUTRITION",
      "This food does not have usable nutrition data.",
    );
  }
  const nutrients: NutrientValues = {};
  for (const row of nutrientRows) {
    if (row.canonicalName !== "calories") {
      nutrients[row.canonicalName] = { amount: row.amount, unit: row.unit };
    }
  }

  const servingSnapshot: DiaryServingSnapshot = {
    id: serving.id,
    name: serving.servingName,
    quantity: serving.quantity,
    unit: serving.unit as DiaryServingSnapshot["unit"],
    gramWeight: serving.gramWeight,
    milliliterVolume: serving.milliliterVolume,
    isDefault: serving.isDefault,
    source: serving.source,
    sourceServingId: serving.sourceServingId,
  };
  let calculated;
  try {
    calculated = calculateServingNutrition(
      {
        calories: calories.amount,
        nutrients,
        basisQuantity: calories.basisQuantity,
        basisUnit: calories.basisUnit,
      },
      servingSnapshot,
      quantity,
    );
  } catch (error) {
    throw new DiaryRepositoryError(
      "INVALID_NUTRITION",
      error instanceof Error ? error.message : "Invalid nutrition data.",
    );
  }

  const [source] = await transaction
    .select()
    .from(foodExternalSources)
    .where(eq(foodExternalSources.foodId, foodId))
    .orderBy(sql`${foodExternalSources.importedAt} desc`, asc(foodExternalSources.id))
    .limit(1);
  const reference = source?.originalServingReference as
    | { attribution?: unknown }
    | null
    | undefined;
  const sourceSnapshot: DiarySourceSnapshot = {
    provider: source?.provider ?? null,
    externalId: source?.externalId ?? null,
    datasetType: source?.datasetType ?? null,
    providerUpdatedAt: source?.providerUpdatedAt?.toISOString() ?? null,
    importedAt: source?.importedAt.toISOString() ?? null,
    verificationState: source?.verificationState ?? null,
    attribution:
      typeof reference?.attribution === "string" ? reference.attribution : null,
    licenseCategory: source?.licenseCategory ?? null,
  };

  return {
    foodNameSnapshot: food.name,
    brandSnapshot: food.brand,
    sourceSnapshot,
    servingSnapshot,
    consumedGrams: calculated.consumedGrams,
    consumedMilliliters: calculated.consumedMilliliters,
    calorieSnapshot: calculated.calories,
    nutrientSnapshot: calculated.nutrients,
  };
}

async function persistSummary(
  transaction: DiaryTransaction,
  userId: string,
  localDate: string,
  goalSnapshot: DiaryGoalSnapshot,
): Promise<void> {
  const rows = await transaction
    .select({
      calories: foodEntries.calorieSnapshot,
      nutrients: foodEntries.nutrientSnapshot,
    })
    .from(foodEntries)
    .innerJoin(diaryDays, eq(diaryDays.id, foodEntries.diaryDayId))
    .where(and(eq(foodEntries.userId, userId), eq(diaryDays.localDate, localDate)));

  let calorieTotal = new Decimal(0);
  const nutrientTotals: NutrientValues = {};
  for (const row of rows) {
    calorieTotal = calorieTotal.plus(row.calories);
    const nutrients = row.nutrients as NutrientValues;
    for (const [name, nutrient] of Object.entries(nutrients)) {
      const current = nutrientTotals[name];
      if (current && current.unit !== nutrient.unit) {
        throw new Error(`NUTRIENT_UNIT_MISMATCH:${name}`);
      }
      nutrientTotals[name] = {
        amount: new Decimal(current?.amount ?? 0)
          .plus(nutrient.amount)
          .toFixed(6),
        unit: nutrient.unit,
      };
    }
  }

  await transaction
    .insert(dailyNutritionSummaries)
    .values({
      userId,
      localDate,
      calorieTotal: calorieTotal.toFixed(6),
      nutrientTotals,
      goalSnapshot,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: [dailyNutritionSummaries.userId, dailyNutritionSummaries.localDate],
      set: {
        calorieTotal: calorieTotal.toFixed(6),
        nutrientTotals,
        goalSnapshot,
        updatedAt: new Date(),
      },
    });
}

async function loadDiary(
  transaction: DiaryTransaction,
  userId: string,
  localDate: string,
): Promise<DiaryDayDto> {
  const rows = await transaction
    .select({ entry: foodEntries })
    .from(foodEntries)
    .innerJoin(diaryDays, eq(diaryDays.id, foodEntries.diaryDayId))
    .where(and(eq(foodEntries.userId, userId), eq(diaryDays.localDate, localDate)))
    .orderBy(asc(foodEntries.consumedAt), asc(foodEntries.createdAt), asc(foodEntries.id));
  const [day] = await transaction
    .select({ goalSnapshot: diaryDays.goalSnapshot })
    .from(diaryDays)
    .where(and(eq(diaryDays.userId, userId), eq(diaryDays.localDate, localDate)))
    .limit(1);
  const [summary] = await transaction
    .select()
    .from(dailyNutritionSummaries)
    .where(
      and(
        eq(dailyNutritionSummaries.userId, userId),
        eq(dailyNutritionSummaries.localDate, localDate),
      ),
    )
    .limit(1);
  const goalSnapshot = (summary?.goalSnapshot ??
    day?.goalSnapshot ??
    (await loadGoalSnapshot(transaction, userId))) as DiaryGoalSnapshot;

  return {
    localDate,
    entries: rows.map(({ entry }) => entryDto(entry)),
    summary: {
      calorieTotal: summary?.calorieTotal ?? "0.000000",
      nutrientTotals: (summary?.nutrientTotals as NutrientValues | undefined) ?? {},
      goalSnapshot,
    },
  };
}

function entryDto(entry: StoredEntry): DiaryEntryDto {
  const common = {
    id: entry.id,
    clientId: entry.clientId,
    userId: entry.userId,
    mealType: entry.mealType as MealType,
    foodNameSnapshot: entry.foodNameSnapshot,
    brandSnapshot: entry.brandSnapshot,
    sourceSnapshot: entry.sourceSnapshot as DiarySourceSnapshot,
    quantity: entry.quantity,
    calorieSnapshot: entry.calorieSnapshot,
    nutrientSnapshot: entry.nutrientSnapshot as NutrientValues,
    captureMethod: entry.captureMethod as CaptureMethod | null,
    photoId: entry.mealPhotoId,
    consumedAt: entry.consumedAt.toISOString(),
    createdAt: entry.createdAt.toISOString(),
    updatedAt: entry.updatedAt.toISOString(),
  };
  // The table's shape check allows these two kinds only.
  if (entry.entryKind === "quick_add") {
    return {
      ...common,
      kind: "quick_add",
      foodId: null,
      servingSnapshot: null,
      consumedGrams: null,
      consumedMilliliters: null,
    };
  }
  return {
    ...common,
    kind: "food",
    foodId: entry.foodId,
    servingSnapshot: entry.servingSnapshot as DiaryServingSnapshot,
    consumedGrams: entry.consumedGrams,
    consumedMilliliters: entry.consumedMilliliters,
  };
}

export type DiaryRepository = ReturnType<typeof createDiaryRepository>;

function normalizeInputQuantity(value: string): string {
  try {
    return normalizeQuantity(value);
  } catch {
    throw new DiaryRepositoryError(
      "INVALID_QUANTITY",
      "Quantity must be a positive decimal number within the supported range.",
    );
  }
}
