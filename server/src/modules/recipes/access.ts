import { Decimal } from "decimal.js";
import { sql } from "drizzle-orm";

import type { BiteIqDatabase, BiteIqTransaction } from "../../db/client.js";
import type { NutrientValues } from "../foods/contracts.js";

type Executor = BiteIqDatabase | BiteIqTransaction;

/**
 * Who sees what. A recipe is visible to its author and to everyone in the
 * author's kitchen today. A pot is visible to its cook and to everyone in the
 * kitchen it was cooked for. Diaries stay private: only grams cross over.
 */
export const visibleRecipeCondition = (userId: string) => sql`(
  r.user_id = ${userId}
  or r.user_id in (
    select other.user_id from kitchen_members other
    join kitchen_members mine on mine.kitchen_id = other.kitchen_id
    where mine.user_id = ${userId}
  )
)`;

export const visiblePotCondition = (userId: string) => sql`(
  p.user_id = ${userId}
  or p.kitchen_id = (select kitchen_id from kitchen_members where user_id = ${userId})
)`;

export type PotRow = {
  id: string;
  user_id: string;
  kitchen_id: string | null;
  recipe_id: string | null;
  name_snapshot: string;
  servings: string;
  cooked_grams: string;
  calorie_total: string;
  nutrient_totals: NutrientValues;
  created_at: Date | string;
};

export type RecipeRow = {
  id: string;
  user_id: string;
  name: string;
  servings: string;
  total_grams: string;
  calorie_total: string;
  nutrient_totals: NutrientValues;
  created_at: Date | string;
};

export async function findVisibleRecipe(
  executor: Executor,
  userId: string,
  recipeId: string,
): Promise<RecipeRow | null> {
  const result = await executor.execute<RecipeRow>(sql`
    select r.id, r.user_id, r.name, r.servings::text, r.total_grams::text,
           r.calorie_total::text, r.nutrient_totals, r.created_at
    from recipes r
    where r.id = ${recipeId} and ${visibleRecipeCondition(userId)}
  `);
  return result.rows[0] ?? null;
}

/** With `lock`, holds the pot row so two shares cannot both take the last grams. */
export async function findVisiblePot(
  executor: Executor,
  userId: string,
  potId: string,
  lock = false,
): Promise<PotRow | null> {
  const result = await executor.execute<PotRow>(sql`
    select p.id, p.user_id, p.kitchen_id, p.recipe_id, p.name_snapshot,
           p.servings::text, p.cooked_grams::text, p.calorie_total::text,
           p.nutrient_totals, p.created_at
    from pots p
    where p.id = ${potId} and ${visiblePotCondition(userId)}
    ${lock ? sql`for update of p` : sql``}
  `);
  return result.rows[0] ?? null;
}

/** Grams already logged from a pot, leaving out one entry that is being changed. */
export async function potTakenGrams(
  executor: Executor,
  potId: string,
  exceptEntryId?: string,
): Promise<Decimal> {
  const result = await executor.execute<{ grams: string | null }>(sql`
    select sum(consumed_grams)::text as grams from food_entries
    where pot_id = ${potId}
    ${exceptEntryId ? sql`and id <> ${exceptEntryId}` : sql``}
  `);
  return new Decimal(result.rows[0]?.grams ?? 0);
}

export function sumNutrients(list: NutrientValues[]): NutrientValues {
  const totals: NutrientValues = {};
  for (const nutrients of list) {
    for (const [name, nutrient] of Object.entries(nutrients)) {
      const current = totals[name];
      if (current && current.unit !== nutrient.unit) {
        throw new Error(`NUTRIENT_UNIT_MISMATCH:${name}`);
      }
      totals[name] = {
        amount: new Decimal(current?.amount ?? 0).plus(nutrient.amount).toFixed(6),
        unit: nutrient.unit,
      };
    }
  }
  return totals;
}

export function scaleNutrients(nutrients: NutrientValues, factor: Decimal.Value): NutrientValues {
  return Object.fromEntries(
    Object.entries(nutrients).map(([name, nutrient]) => [
      name,
      { amount: new Decimal(nutrient.amount).times(factor).toFixed(6), unit: nutrient.unit },
    ]),
  );
}
