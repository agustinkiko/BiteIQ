import { Decimal } from "decimal.js";

import type { FoodServing, NutritionBasisUnit } from "./contracts.js";
import { calculateServingNutrition } from "./nutrition.js";
import type { CanonicalFood } from "./repository.js";

/** One loggable amount of a food: a serving, how many, and what that comes to. */
export interface FoodPortion {
  food: CanonicalFood;
  servingId: string;
  servingName: string;
  quantity: string;
  calories: string;
  consumedGrams: string | null;
  consumedMilliliters: string | null;
}

export interface LoggedAmount {
  servingId: string | null;
  servingName: string | null;
  quantity: string;
  consumedGrams: string | null;
  consumedMilliliters: string | null;
}

/**
 * The amount a person logged last time, on the food as it is stored today.
 * A provider refresh can replace a food's servings, so an old serving id may
 * be gone. Then the same weight is rebuilt from a serving that still exists.
 */
export function portionFromLoggedAmount(
  food: CanonicalFood,
  logged: LoggedAmount,
): FoodPortion | null {
  const sameServing =
    food.servings.find((serving) => serving.id === logged.servingId) ??
    food.servings.find((serving) => serving.name === logged.servingName);
  if (sameServing) return portion(food, sameServing, logged.quantity);

  const measured =
    food.basisUnit === "ml" ? logged.consumedMilliliters : logged.consumedGrams;
  if (!food.basisUnit || measured === null) return null;
  return portionForMeasure(food, { amount: measured, unit: food.basisUnit });
}

/** A portion that weighs `amount`, built from the closest-fitting serving. */
export function portionForMeasure(
  food: CanonicalFood,
  measure: { amount: string; unit: NutritionBasisUnit },
): FoodPortion | null {
  if (food.basisUnit !== measure.unit) return null;
  const wanted = new Decimal(measure.amount);
  const measured = food.servings.flatMap((serving) => {
    const size =
      measure.unit === "ml" ? serving.milliliterVolume : serving.gramWeight;
    return size === null ? [] : [{ serving, size: new Decimal(size) }];
  });
  const exact = measured.find(({ size }) => size.eq(wanted));
  if (exact) return portion(food, exact.serving, "1.0000");

  // A serving counted in grams or millilitres, or one of exactly 100, gives an exact quantity.
  const base =
    measured.find(({ serving }) => serving.unit === measure.unit) ??
    measured.find(({ size }) => size.eq(100)) ??
    measured.find(({ serving }) => serving.isDefault) ??
    measured[0];
  if (!base) return null;
  const quantity = wanted.div(base.size).toDecimalPlaces(4, Decimal.ROUND_HALF_UP);
  if (quantity.lte(0)) return null;
  return portion(food, base.serving, quantity.toFixed(4));
}

function portion(
  food: CanonicalFood,
  serving: FoodServing,
  quantity: string,
): FoodPortion | null {
  if (food.calories === null || !food.basisQuantity || !food.basisUnit) {
    return null;
  }
  try {
    const calculated = calculateServingNutrition(
      {
        calories: food.calories,
        nutrients: food.nutrients,
        basisQuantity: food.basisQuantity,
        basisUnit: food.basisUnit,
      },
      serving,
      quantity,
    );
    return {
      food,
      servingId: serving.id,
      servingName: serving.name,
      quantity,
      calories: calculated.calories,
      consumedGrams: calculated.consumedGrams,
      consumedMilliliters: calculated.consumedMilliliters,
    };
  } catch {
    // A serving that cannot be measured on this food's basis is not loggable.
    return null;
  }
}
