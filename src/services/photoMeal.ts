import { CookingFat } from "@/repositories/foodRepository";
import { MealReading, PhotoItem } from "@/repositories/aiRepository";
import { createClientId } from "@/repositories/diaryRepository";
import { scaleNutrients } from "@/services/foodEntry";
import { DatabaseFood, MealType, NutritionEstimate } from "@/types/domain";

/** One food on "Check it". The person can change the food and the grams before anything is saved. */
export type CheckItem = {
  /** The diary entry's clientId, so a retry never logs this food twice. */
  key: string;
  /** What the AI called it. */
  name: string;
  /** The AI's guess, kept to tell whether the person changed the amount. */
  aiGrams: number;
  lowGrams: number;
  highGrams: number;
  grams: number;
  /** Null when the food database has no match. Such an item cannot be logged until it is fixed. */
  food: DatabaseFood | null;
  alternatives: DatabaseFood[];
  /** True once the person set the grams themselves. */
  fixed: boolean;
};

export type FatChoice = "none" | "little" | "lot";

/** "A little" is half a tablespoon of oil, "A lot" a whole one. */
export const FAT_FACTORS: Record<FatChoice, number> = { none: 0, little: 0.5, lot: 1 };
export const FAT_KEY = "olive_oil_tbsp";

/** A change of 10% or more teaches the app this person's usual portion. */
export const USUAL_PORTION_CHANGE = 0.1;

export function checkItems(reading: MealReading): CheckItem[] {
  return reading.items.map(checkItem);
}

export function checkItem(item: PhotoItem): CheckItem {
  return {
    key: createClientId(),
    name: item.name,
    aiGrams: item.grams,
    lowGrams: item.lowGrams,
    highGrams: item.highGrams,
    grams: item.grams,
    food: item.match?.food ?? null,
    alternatives: item.alternatives,
    fixed: false
  };
}

export function itemNutrition(item: Pick<CheckItem, "food" | "grams">): NutritionEstimate | null {
  return item.food ? scaleNutrients(item.food.per100g, item.grams, ["ai_vision", "nutrition_database"]) : null;
}

export function kcalPer100(food: DatabaseFood): number {
  return Math.round(food.per100g.calories);
}

/** The fat the person picked, or none. */
export function fatPortion(fats: CookingFat[], choice: FatChoice): { fat: CookingFat; quantity: number; calories: number } | null {
  const fat = fats.find((option) => option.key === FAT_KEY);
  const factor = FAT_FACTORS[choice];
  if (!fat || factor === 0) return null;
  return { fat, quantity: fat.quantity * factor, calories: fat.calories * factor };
}

export type MealTotals = {
  calories: number;
  low: number;
  high: number;
  proteinGrams: number;
  carbGrams: number;
  fatGrams: number;
};

/**
 * The meal's calories and a likely range. An item the person set themselves
 * has no range: they know the amount. Fat adds the same to every number.
 */
export function mealTotals(items: CheckItem[], fatCalories = 0, fatGrams = 0): MealTotals {
  const totals: MealTotals = { calories: fatCalories, low: fatCalories, high: fatCalories, proteinGrams: 0, carbGrams: 0, fatGrams };
  for (const item of items) {
    if (!item.food) continue;
    const per = item.food.per100g;
    const at = (grams: number) => (per.calories * grams) / 100;
    totals.calories += at(item.grams);
    totals.low += at(item.fixed ? item.grams : Math.min(item.lowGrams, item.grams));
    totals.high += at(item.fixed ? item.grams : Math.max(item.highGrams, item.grams));
    totals.proteinGrams += (per.proteinGrams * item.grams) / 100;
    totals.carbGrams += (per.carbGrams * item.grams) / 100;
    totals.fatGrams += (per.fatGrams * item.grams) / 100;
  }
  return totals;
}

/**
 * The serving and count that log `grams` of a food. A serving in the food's
 * own unit ("100 g") comes first, so the diary reads "180 g", not "1.14 cup".
 */
export function servingForGrams(food: DatabaseFood, grams: number): { servingId: string; quantity: number } | null {
  const basis = food.nutritionBasisUnit ?? "g";
  const servings = food.servings.filter((serving) => serving.grams > 0);
  const serving = servings.find((option) => option.unit === basis) ?? servings[0];
  if (!serving) return null;
  return { servingId: serving.id, quantity: Math.round((grams / serving.grams) * 10_000) / 10_000 };
}

/** Items whose grams the person changed by 10% or more: the app remembers these. */
export function changedPortions(items: CheckItem[]): CheckItem[] {
  return items.filter(
    (item) => item.food && item.aiGrams > 0 && Math.abs(item.grams - item.aiGrams) / item.aiGrams >= USUAL_PORTION_CHANGE
  );
}

export function mealTimeTitle(mealType: MealType): string {
  if (mealType === "breakfast") return "Breakfast time";
  if (mealType === "lunch") return "Lunchtime";
  if (mealType === "dinner") return "Dinnertime";
  return "Snack time";
}

export function mealTypeForNow(now = new Date()): MealType {
  const hour = now.getHours();
  if (hour < 10) return "breakfast";
  if (hour < 15) return "lunch";
  if (hour < 21) return "dinner";
  return "snack";
}

export function mealLabel(mealType: MealType): string {
  return mealType === "snack" ? "Snack" : mealType.slice(0, 1).toUpperCase() + mealType.slice(1);
}

export function grams(value: number): string {
  return `${Math.round(value)} g`;
}

export function kcal(value: number): string {
  return `${Math.round(value).toLocaleString("en-US")} kcal`;
}
