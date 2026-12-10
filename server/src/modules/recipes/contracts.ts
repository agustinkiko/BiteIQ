import { z } from "zod";

import { quantitySchema } from "../diary/contracts.js";
import type { NutrientValues } from "../foods/contracts.js";

const MAX_INGREDIENTS = 60;
const MAX_POT_GRAMS = 100_000;

export const createRecipeSchema = z
  .object({
    clientId: z.string().uuid(),
    name: z.string().trim().min(1).max(80),
    servings: z.number().finite().positive().max(1_000),
    /** What the whole recipe weighs, ready to eat. Portions in grams use it. */
    totalGrams: z.number().finite().positive().max(MAX_POT_GRAMS),
    ingredients: z
      .array(
        z
          .object({
            foodId: z.string().uuid(),
            servingId: z.string().uuid(),
            quantity: quantitySchema,
          })
          .strict(),
      )
      .min(1, "Add at least one ingredient.")
      .max(MAX_INGREDIENTS),
  })
  .strict();

export const createPotSchema = z
  .object({
    clientId: z.string().uuid(),
    recipeId: z.string().uuid(),
    /** The pot's weight after cooking, minus the empty pot. */
    cookedGrams: z.number().finite().positive().max(MAX_POT_GRAMS),
  })
  .strict();

export const idParamsSchema = z.object({ id: z.string().uuid() }).strict();

export type CreateRecipeInput = z.infer<typeof createRecipeSchema>;
export type CreatePotInput = z.infer<typeof createPotSchema>;

export interface PersonDto {
  userId: string;
  name: string;
  isYou: boolean;
}

export interface RecipeIngredientDto {
  id: string;
  foodId: string | null;
  name: string;
  brand: string | null;
  servingName: string;
  quantity: string;
  consumedGrams: string | null;
  consumedMilliliters: string | null;
  calories: string;
}

export interface RecipeDto {
  id: string;
  name: string;
  author: PersonDto;
  /** True while the author is in a kitchen: everyone there can use it. */
  shared: boolean;
  servings: string;
  totalGrams: string;
  calorieTotal: string;
  nutrientTotals: NutrientValues;
  ingredientCount: number;
  createdAt: string;
}

export interface RecipeDetailDto extends RecipeDto {
  ingredients: RecipeIngredientDto[];
}

/** One person's grams from a pot. Never their calories or goals. */
export interface PotShareDto extends PersonDto {
  grams: string;
}

export interface PotDto {
  id: string;
  recipeId: string | null;
  name: string;
  cook: PersonDto;
  cookedAt: string;
  servings: string;
  cookedGrams: string;
  calorieTotal: string;
  nutrientTotals: NutrientValues;
  takenGrams: string;
  leftGrams: string;
  shares: PotShareDto[];
  /** This person tapped "Not tonight". */
  dismissed: boolean;
  /** This person's last share of the same recipe, or one serving. Never more than is left. */
  suggestedGrams: string;
  /** Cooked in the last 48 hours with food left. */
  open: boolean;
}
