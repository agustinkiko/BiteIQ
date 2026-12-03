import { MealType } from "@/types/domain";

/**
 * How much was eaten, in words: "1 cup", "150 g", or "2 × 1 breast".
 * "1.5 × 100 g" reads better as "150 g" when the serving is a plain weight or volume.
 */
export function formatAmount(quantity: number, servingLabel: string): string {
  if (quantity === 1) return servingLabel;
  const match = /^(\d+(?:\.\d+)?)\s?(g|ml|oz)$/i.exec(servingLabel.trim());
  // One decimal is enough for a weight, and it hides the rounding of a stored quantity: 199.995 g reads as 200 g.
  if (match) return `${Math.round(quantity * Number(match[1]) * 10) / 10} ${match[2]}`;
  return `${formatNumber(quantity)} × ${servingLabel}`;
}

/** At most two decimals, with no trailing zeros: 1.5, 0.35, 150. */
export function formatNumber(value: number): string {
  return String(Math.round(value * 100) / 100);
}

/** The meal as it reads inside a sentence: "Add to dinner", "Add to snacks". */
export function mealWord(mealType: MealType): string {
  return mealType === "snack" ? "snacks" : mealType;
}

/** More than one of a meal: "Your usual lunches". */
export function mealPlural(mealType: MealType): string {
  return mealType === "lunch" ? "lunches" : `${mealType}s`;
}
