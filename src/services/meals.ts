import { MealType } from "@/types/domain";

/** The meal that fits the time of day on this phone. */
export function mealTypeForNow(now: Date = new Date()): MealType {
  const hour = now.getHours();
  if (hour < 10) return "breakfast";
  if (hour < 15) return "lunch";
  if (hour < 21) return "dinner";
  return "snack";
}
