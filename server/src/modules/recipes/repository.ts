import { Decimal } from "decimal.js";
import { and, asc, eq, sql } from "drizzle-orm";

import type { BiteIqDatabase, BiteIqTransaction } from "../../db/client.js";
import { potDismissals, pots, recipeIngredients, recipes } from "../../db/schema/index.js";
import { buildFoodSnapshot } from "../diary/repository.js";
import type { NutrientValues } from "../foods/contracts.js";
import { findMembership } from "../household/repository.js";
import { OPEN_POT_HOURS } from "../household/contracts.js";
import {
  findVisiblePot,
  findVisibleRecipe,
  sumNutrients,
  visiblePotCondition,
  visibleRecipeCondition,
  type PotRow,
} from "./access.js";
import type {
  CreatePotInput,
  CreateRecipeInput,
  PotDto,
  RecipeDetailDto,
  RecipeDto,
  RecipeIngredientDto,
} from "./contracts.js";

type Executor = BiteIqDatabase | BiteIqTransaction;

export class RecipeError extends Error {
  public constructor(
    public readonly code: "RECIPE_NOT_FOUND" | "POT_NOT_FOUND" | "NOT_AUTHOR",
    message: string,
  ) {
    super(message);
    this.name = "RecipeError";
  }
}

export function createRecipesRepository(db: BiteIqDatabase) {
  return {
    async list(userId: string): Promise<RecipeDto[]> {
      const result = await db.execute<RecipeListRow>(sql`
        ${recipeSelect()}
        where ${visibleRecipeCondition(userId)}
        order by lower(r.name), r.created_at
      `);
      return result.rows.map((row) => recipeDto(row, userId));
    },

    async get(userId: string, recipeId: string): Promise<RecipeDetailDto | null> {
      return loadRecipeDetail(db, userId, recipeId);
    },

    /** Saves a recipe. Each ingredient keeps a snapshot of its food's nutrients. */
    async create(userId: string, input: CreateRecipeInput): Promise<RecipeDetailDto> {
      return db.transaction(async (tx) => {
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtext(${`recipe-client:${userId}:${input.clientId}`}))`,
        );
        const [existing] = await tx
          .select({ id: recipes.id })
          .from(recipes)
          .where(and(eq(recipes.userId, userId), eq(recipes.clientId, input.clientId)));
        if (existing) return (await loadRecipeDetail(tx, userId, existing.id))!;

        const ingredients = [];
        for (const ingredient of input.ingredients) {
          ingredients.push({
            foodId: ingredient.foodId,
            quantity: ingredient.quantity,
            ...(await buildFoodSnapshot(tx, ingredient.foodId, ingredient.servingId, ingredient.quantity)),
          });
        }
        const calorieTotal = ingredients
          .reduce((total, item) => total.plus(item.calorieSnapshot), new Decimal(0))
          .toFixed(6);
        const [recipe] = await tx
          .insert(recipes)
          .values({
            clientId: input.clientId,
            userId,
            name: input.name,
            servings: new Decimal(input.servings).toFixed(3),
            totalGrams: new Decimal(input.totalGrams).toFixed(4),
            calorieTotal,
            nutrientTotals: sumNutrients(ingredients.map((item) => item.nutrientSnapshot)),
          })
          .returning({ id: recipes.id });
        await tx.insert(recipeIngredients).values(
          ingredients.map((item, position) => ({ recipeId: recipe!.id, position, ...item })),
        );
        return (await loadRecipeDetail(tx, userId, recipe!.id))!;
      });
    },

    /** Only the author can delete. Logged portions keep their numbers. */
    async remove(userId: string, recipeId: string): Promise<void> {
      const recipe = await findVisibleRecipe(db, userId, recipeId);
      if (!recipe) throw recipeNotFound();
      if (recipe.user_id !== userId) {
        throw new RecipeError("NOT_AUTHOR", "Only the person who made this recipe can delete it.");
      }
      await db.delete(recipes).where(and(eq(recipes.id, recipeId), eq(recipes.userId, userId)));
    },

    /** Pots cooked in the last 48 hours that this person can see, newest first. */
    async listPots(userId: string): Promise<PotDto[]> {
      const result = await db.execute<PotRow>(sql`
        select p.id, p.user_id, p.kitchen_id, p.recipe_id, p.name_snapshot,
               p.servings::text, p.cooked_grams::text, p.calorie_total::text,
               p.nutrient_totals, p.created_at
        from pots p
        where ${visiblePotCondition(userId)}
          and p.created_at > now() - make_interval(hours => ${OPEN_POT_HOURS})
        order by p.created_at desc, p.id
      `);
      const list: PotDto[] = [];
      for (const row of result.rows) list.push(await potDto(db, row, userId));
      return list;
    },

    async getPot(userId: string, potId: string): Promise<PotDto | null> {
      const row = await findVisiblePot(db, userId, potId);
      return row ? potDto(db, row, userId) : null;
    },

    /**
     * Saves a cooked pot of a recipe. The pot copies the recipe's numbers, so
     * a later change to the recipe does not change the pot. It shows on the
     * Today of everyone else in the cook's kitchen.
     */
    async createPot(userId: string, input: CreatePotInput): Promise<PotDto> {
      return db.transaction(async (tx) => {
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtext(${`pot-client:${userId}:${input.clientId}`}))`,
        );
        const [existing] = await tx
          .select({ id: pots.id })
          .from(pots)
          .where(and(eq(pots.userId, userId), eq(pots.clientId, input.clientId)));
        if (existing) {
          return potDto(tx, (await findVisiblePot(tx, userId, existing.id))!, userId);
        }

        const recipe = await findVisibleRecipe(tx, userId, input.recipeId);
        if (!recipe) throw recipeNotFound();
        const membership = await findMembership(tx, userId);
        const [pot] = await tx
          .insert(pots)
          .values({
            clientId: input.clientId,
            userId,
            kitchenId: membership?.kitchenId ?? null,
            recipeId: recipe.id,
            nameSnapshot: recipe.name,
            servings: recipe.servings,
            cookedGrams: new Decimal(input.cookedGrams).toFixed(4),
            calorieTotal: recipe.calorie_total,
            nutrientTotals: recipe.nutrient_totals,
          })
          .returning({ id: pots.id });
        return potDto(tx, (await findVisiblePot(tx, userId, pot!.id))!, userId);
      });
    },

    /** "Not tonight": hides the pot from this person's Today. Doing it twice is fine. */
    async dismissPot(userId: string, potId: string): Promise<PotDto> {
      const row = await findVisiblePot(db, userId, potId);
      if (!row) throw potNotFound();
      await db.insert(potDismissals).values({ potId, userId }).onConflictDoNothing();
      return potDto(db, row, userId);
    },
  };
}

export type RecipesRepository = ReturnType<typeof createRecipesRepository>;

type RecipeListRow = {
  id: string;
  user_id: string;
  author_name: string;
  author_in_kitchen: boolean;
  name: string;
  servings: string;
  total_grams: string;
  calorie_total: string;
  nutrient_totals: NutrientValues;
  ingredient_count: string;
  created_at: Date | string;
};

function recipeSelect() {
  return sql`
    select r.id, r.user_id, coalesce(p.display_name, u.name) as author_name,
           exists (select 1 from kitchen_members m where m.user_id = r.user_id) as author_in_kitchen,
           r.name, r.servings::text, r.total_grams::text, r.calorie_total::text,
           r.nutrient_totals,
           (select count(*) from recipe_ingredients i where i.recipe_id = r.id)::text as ingredient_count,
           r.created_at
    from recipes r
    join "user" u on u.id = r.user_id
    left join user_profiles p on p.user_id = r.user_id
  `;
}

function recipeDto(row: RecipeListRow, userId: string): RecipeDto {
  return {
    id: row.id,
    name: row.name,
    author: { userId: row.user_id, name: row.author_name, isYou: row.user_id === userId },
    shared: row.author_in_kitchen,
    servings: row.servings,
    totalGrams: row.total_grams,
    calorieTotal: row.calorie_total,
    nutrientTotals: row.nutrient_totals,
    ingredientCount: Number(row.ingredient_count),
    createdAt: new Date(row.created_at).toISOString(),
  };
}

async function loadRecipeDetail(
  executor: Executor,
  userId: string,
  recipeId: string,
): Promise<RecipeDetailDto | null> {
  const result = await executor.execute<RecipeListRow>(sql`
    ${recipeSelect()}
    where r.id = ${recipeId} and ${visibleRecipeCondition(userId)}
  `);
  const row = result.rows[0];
  if (!row) return null;
  const ingredients = await executor
    .select()
    .from(recipeIngredients)
    .where(eq(recipeIngredients.recipeId, recipeId))
    .orderBy(asc(recipeIngredients.position));
  return {
    ...recipeDto(row, userId),
    ingredients: ingredients.map(
      (item): RecipeIngredientDto => ({
        id: item.id,
        foodId: item.foodId,
        name: item.foodNameSnapshot,
        brand: item.brandSnapshot,
        servingName: (item.servingSnapshot as { name: string }).name,
        quantity: item.quantity,
        consumedGrams: item.consumedGrams,
        consumedMilliliters: item.consumedMilliliters,
        calories: item.calorieSnapshot,
      }),
    ),
  };
}

async function potDto(executor: Executor, row: PotRow, userId: string): Promise<PotDto> {
  const people = await executor.execute<{ user_id: string; name: string }>(sql`
    select u.id as user_id, coalesce(p.display_name, u.name) as name
    from "user" u left join user_profiles p on p.user_id = u.id
    where u.id = ${row.user_id}
  `);
  const shares = await executor.execute<{ user_id: string; name: string; grams: string }>(sql`
    select e.user_id, coalesce(p.display_name, u.name) as name, sum(e.consumed_grams)::text as grams
    from food_entries e
    join "user" u on u.id = e.user_id
    left join user_profiles p on p.user_id = e.user_id
    where e.pot_id = ${row.id}
    group by e.user_id, p.display_name, u.name
    order by min(e.created_at), e.user_id
  `);
  const dismissed = await executor
    .select({ userId: potDismissals.userId })
    .from(potDismissals)
    .where(and(eq(potDismissals.potId, row.id), eq(potDismissals.userId, userId)));

  const cooked = new Decimal(row.cooked_grams);
  const taken = shares.rows.reduce((total, share) => total.plus(share.grams), new Decimal(0));
  const left = Decimal.max(cooked.minus(taken), 0);
  const cookedAt = new Date(row.created_at);
  const fresh = cookedAt.getTime() > Date.now() - OPEN_POT_HOURS * 60 * 60 * 1000;

  return {
    id: row.id,
    recipeId: row.recipe_id,
    name: row.name_snapshot,
    cook: { userId: row.user_id, name: people.rows[0]?.name ?? "Someone", isYou: row.user_id === userId },
    cookedAt: cookedAt.toISOString(),
    servings: row.servings,
    cookedGrams: row.cooked_grams,
    calorieTotal: row.calorie_total,
    nutrientTotals: row.nutrient_totals,
    takenGrams: taken.toFixed(4),
    leftGrams: left.toFixed(4),
    shares: shares.rows.map((share) => ({
      userId: share.user_id,
      name: share.name,
      isYou: share.user_id === userId,
      grams: new Decimal(share.grams).toFixed(4),
    })),
    dismissed: dismissed.length > 0,
    suggestedGrams: (await suggestedShare(executor, userId, row, left)).toFixed(4),
    open: fresh && left.gt(0),
  };
}

/** The person's last share of this recipe, or one serving, rounded to whole grams and capped at what is left. */
async function suggestedShare(
  executor: Executor,
  userId: string,
  pot: PotRow,
  left: Decimal,
): Promise<Decimal> {
  let grams = new Decimal(pot.cooked_grams).div(pot.servings);
  if (pot.recipe_id) {
    const last = await executor.execute<{ grams: string }>(sql`
      select consumed_grams::text as grams from food_entries
      where user_id = ${userId} and entry_kind = 'pot' and recipe_id = ${pot.recipe_id}
      order by created_at desc, id desc limit 1
    `);
    if (last.rows[0]) grams = new Decimal(last.rows[0].grams);
  }
  return Decimal.min(grams.toDecimalPlaces(0, Decimal.ROUND_HALF_UP), left.toDecimalPlaces(0, Decimal.ROUND_DOWN));
}

function recipeNotFound(): RecipeError {
  return new RecipeError("RECIPE_NOT_FOUND", "That recipe is not in your kitchen.");
}

function potNotFound(): RecipeError {
  return new RecipeError("POT_NOT_FOUND", "That pot is not in your kitchen.");
}
