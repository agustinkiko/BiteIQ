import type { FastifyBaseLogger } from "fastify";

import { ErrorCode } from "../../errors.js";
import type { NutritionProviderRegistry } from "../../providers/nutrition/types.js";
import { normalizeFoodText, type CanonicalFood, type FoodRepository } from "./repository.js";

export interface FoodSearchWarning {
  code: typeof ErrorCode.NUTRITION_PROVIDER_UNAVAILABLE;
  provider: string;
  message: string;
}

export interface FoodSearchResult {
  foods: CanonicalFood[];
  warnings: FoodSearchWarning[];
}

/**
 * Searches stored foods first. With too few, asks the nutrition provider and
 * stores what it returns. Food search and photo matching share it, so a photo
 * finds the same foods a person would.
 */
export function createFoodSearch(
  repository: FoodRepository,
  providers: NutritionProviderRegistry,
) {
  return async function searchFoods(
    userId: string,
    query: string,
    limit: number,
    log: FastifyBaseLogger,
  ): Promise<FoodSearchResult> {
    const normalizedQuery = normalizeFoodText(query);
    let localFoods = await repository.searchLocalFoods(userId, normalizedQuery, limit);
    const warnings: FoodSearchWarning[] = [];

    if (normalizedQuery.length >= 3 && localFoods.length < limit) {
      const provider = searchProvider(providers);
      if (provider) {
        let providerFoods;
        try {
          providerFoods = await provider.searchFoods({ query: normalizedQuery, limit });
        } catch (error) {
          log.warn({ err: error, provider: provider.id }, "nutrition provider search failed");
          warnings.push(providerWarning(provider.id));
          return { foods: localFoods, warnings };
        }

        for (const providerFood of providerFoods) {
          await repository.upsertProviderFood(providerFood);
        }
        localFoods = await repository.searchLocalFoods(userId, normalizedQuery, limit);
      }
    }

    return { foods: localFoods, warnings };
  };
}

export type FoodSearch = ReturnType<typeof createFoodSearch>;

/** The one outside database that search and lookups use: USDA when the server has a key, else the development foods. */
export function searchProvider(providers: NutritionProviderRegistry) {
  return providers.get("usda") ?? providers.get("development");
}

export function providerWarning(provider: string): FoodSearchWarning {
  return {
    code: ErrorCode.NUTRITION_PROVIDER_UNAVAILABLE,
    provider,
    message: "The nutrition database is unavailable. Try again.",
  };
}
