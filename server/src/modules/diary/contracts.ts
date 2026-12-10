import { Decimal } from "decimal.js";
import { z } from "zod";

import type { NutrientValues } from "../foods/contracts.js";

export const mealTypeSchema = z.enum([
  "breakfast",
  "lunch",
  "dinner",
  "snack",
]);

export type MealType = z.infer<typeof mealTypeSchema>;

export const localDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/u, "Date must use YYYY-MM-DD.")
  .refine(isCalendarDate, "Date must be a valid calendar date.")
  .refine(
    (value) => value >= "1900-01-01" && value <= "2100-12-31",
    "Date is outside the supported range.",
  );

export const quantitySchema = z
  .union([z.string(), z.number().finite()])
  .transform((value, context) => {
    try {
      return normalizeQuantity(value);
    } catch {
      context.addIssue({
        code: "custom",
        message:
          "Quantity must be a positive decimal number within the supported range.",
      });
      return z.NEVER;
    }
  });

const entryValuesSchema = {
  foodId: z.string().uuid(),
  servingId: z.string().uuid(),
  quantity: quantitySchema,
  mealType: mealTypeSchema,
  consumedAt: z.string().datetime({ offset: true }),
} as const;

export const captureMethodSchema = z.enum(["photo", "words", "barcode", "label"]);

export type CaptureMethod = z.infer<typeof captureMethodSchema>;

export const createDiaryEntrySchema = z
  .object({
    clientId: z.string().uuid(),
    ...entryValuesSchema,
    /** Left out for search. Set by the photo, barcode and label flows. */
    captureMethod: captureMethodSchema.optional(),
    /** The photo this food was read from. It must be the person's own. */
    photoId: z.string().uuid().optional(),
  })
  .strict();

export const updateDiaryEntrySchema = z.object(entryValuesSchema).strict();

const MAX_QUICK_ADD_CALORIES = 20_000;
const MAX_QUICK_ADD_MACRO_GRAMS = 2_000;

const quickAddMacroSchema = z
  .number()
  .finite()
  .min(0)
  .max(MAX_QUICK_ADD_MACRO_GRAMS)
  .optional();

const quickAddValuesSchema = {
  name: z.string().trim().min(1).max(80).optional(),
  calories: z.number().finite().positive().max(MAX_QUICK_ADD_CALORIES),
  proteinGrams: quickAddMacroSchema,
  carbohydrateGrams: quickAddMacroSchema,
  fatGrams: quickAddMacroSchema,
  mealType: mealTypeSchema,
  consumedAt: z.string().datetime({ offset: true }),
} as const;

export const createQuickAddSchema = z
  .object({ clientId: z.string().uuid(), ...quickAddValuesSchema })
  .strict();

export const updateQuickAddSchema = z.object(quickAddValuesSchema).strict();

const MAX_PORTION_GRAMS = 20_000;

export const portionGramsSchema = z.number().finite().positive().max(MAX_PORTION_GRAMS);

const portionValuesSchema = {
  grams: portionGramsSchema,
  mealType: mealTypeSchema,
  consumedAt: z.string().datetime({ offset: true }),
} as const;

/** A portion of a saved recipe, weighed in grams. The app turns servings into grams. */
export const createRecipePortionSchema = z
  .object({ clientId: z.string().uuid(), recipeId: z.string().uuid(), ...portionValuesSchema })
  .strict();

/** A share of a cooked pot. It counts toward the grams taken from the pot. */
export const createPotShareSchema = z
  .object({ clientId: z.string().uuid(), potId: z.string().uuid(), ...portionValuesSchema })
  .strict();

/** Changes the grams or meal of a recipe portion or a pot share. */
export const updatePortionSchema = z.object(portionValuesSchema).strict();

export const copyDiarySchema = z
  .object({
    clientId: z.string().uuid(),
    fromDate: localDateSchema,
    mealType: mealTypeSchema.optional(),
    consumedAt: z.string().datetime({ offset: true }),
  })
  .strict();

export const diaryDateParamsSchema = z
  .object({ date: localDateSchema })
  .strict();

export const diaryEntryParamsSchema = z
  .object({ id: z.string().uuid() })
  .strict();

export type CreateDiaryEntryInput = z.infer<typeof createDiaryEntrySchema>;
export type UpdateDiaryEntryInput = z.infer<typeof updateDiaryEntrySchema>;
export type CreateQuickAddInput = z.infer<typeof createQuickAddSchema>;
export type UpdateQuickAddInput = z.infer<typeof updateQuickAddSchema>;
export type CopyDiaryInput = z.infer<typeof copyDiarySchema>;
export type CreateRecipePortionInput = z.infer<typeof createRecipePortionSchema>;
export type CreatePotShareInput = z.infer<typeof createPotShareSchema>;
export type UpdatePortionInput = z.infer<typeof updatePortionSchema>;

export interface DiarySourceSnapshot {
  provider: string | null;
  externalId: string | null;
  datasetType: string | null;
  providerUpdatedAt: string | null;
  importedAt: string | null;
  verificationState: string | null;
  attribution: string | null;
  licenseCategory: string | null;
}

export interface DiaryServingSnapshot {
  id: string;
  name: string;
  quantity: string;
  unit: "serving" | "g" | "ml";
  gramWeight: string | null;
  milliliterVolume: string | null;
  isDefault: boolean;
  source: string;
  sourceServingId: string | null;
}

export type DiaryGoalSnapshot = Record<string, unknown>;

interface DiaryEntryCommon {
  id: string;
  clientId: string;
  userId: string;
  mealType: MealType;
  foodNameSnapshot: string;
  brandSnapshot: string | null;
  sourceSnapshot: DiarySourceSnapshot;
  quantity: string;
  calorieSnapshot: string;
  nutrientSnapshot: NutrientValues;
  captureMethod: CaptureMethod | null;
  photoId: string | null;
  consumedAt: string;
  createdAt: string;
  updatedAt: string;
  /** The assistant that made or last changed this entry. */
  assistant: { connectionId: string; name: string } | null;
}

/** A food from the database, with the serving and weight that were eaten. */
export interface FoodDiaryEntryDto extends DiaryEntryCommon {
  kind: "food";
  foodId: string | null;
  servingSnapshot: DiaryServingSnapshot;
  consumedGrams: string | null;
  consumedMilliliters: string | null;
}

/** A typed-in calorie estimate. It has no food, serving or weight. */
export interface QuickAddDiaryEntryDto extends DiaryEntryCommon {
  kind: "quick_add";
  foodId: null;
  servingSnapshot: null;
  consumedGrams: null;
  consumedMilliliters: null;
}

/** A portion of a saved recipe, in grams. `recipeId` is null once the recipe is deleted. */
export interface RecipeDiaryEntryDto extends DiaryEntryCommon {
  kind: "recipe";
  foodId: null;
  recipeId: string | null;
  servingSnapshot: null;
  consumedGrams: string;
  consumedMilliliters: null;
}

/**
 * A share of a cooked pot, in grams. `potId` is null for a copy of a share
 * (a copy is not taken from the pot again) and once the pot is deleted.
 */
export interface PotDiaryEntryDto extends DiaryEntryCommon {
  kind: "pot";
  foodId: null;
  potId: string | null;
  recipeId: string | null;
  servingSnapshot: null;
  consumedGrams: string;
  consumedMilliliters: null;
}

export type DiaryEntryDto =
  | FoodDiaryEntryDto
  | QuickAddDiaryEntryDto
  | RecipeDiaryEntryDto
  | PotDiaryEntryDto;

export interface PreviousMealDto {
  mealType: MealType;
  localDate: string;
  entryCount: number;
  calorieTotal: string;
  names: string[];
}

export interface DiarySummaryDto {
  calorieTotal: string;
  nutrientTotals: NutrientValues;
  goalSnapshot: DiaryGoalSnapshot;
}

export interface DiaryDayDto {
  localDate: string;
  entries: DiaryEntryDto[];
  summary: DiarySummaryDto;
}

export function normalizeQuantity(value: string | number): string {
  const raw = String(value);
  if (!/^(?:0|[1-9]\d*)(?:\.\d+)?$/u.test(raw)) {
    throw new Error("INVALID_QUANTITY");
  }

  const normalized = new Decimal(raw).toDecimalPlaces(4, Decimal.ROUND_HALF_UP);
  if (!normalized.isFinite() || normalized.lte(0) || normalized.gt(1_000_000)) {
    throw new Error("INVALID_QUANTITY");
  }
  return normalized.toFixed(4);
}

function isCalendarDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}
