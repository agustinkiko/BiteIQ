import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import { z } from "zod";

import { requireUser } from "../../auth/guard.js";
import type { AuthenticatedUser } from "../../auth/types.js";
import type { BiteIqDatabase } from "../../db/client.js";
import { ApiError, ErrorCode } from "../../errors.js";
import type { NutritionProviderRegistry } from "../../providers/nutrition/types.js";
import { mealTypeSchema } from "../diary/contracts.js";
import { COOKING_FATS } from "./cookingFats.js";
import { portionForMeasure } from "./portions.js";
import {
  createFoodRepository,
  normalizeFoodText,
  type CanonicalFood,
} from "./repository.js";

const searchQuerySchema = z
  .object({
    q: z.string().max(200).default(""),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();

const foodParamsSchema = z.object({ id: z.string().uuid() }).strict();

const usualQuerySchema = z
  .object({
    mealType: mealTypeSchema,
    limit: z.coerce.number().int().min(1).max(20).default(8),
  })
  .strict();

export interface FoodRoutesOptions {
  db: BiteIqDatabase;
  providers: NutritionProviderRegistry;
  resolveUser?: (request: FastifyRequest) => Promise<AuthenticatedUser>;
}

export interface FoodSearchWarning {
  code: typeof ErrorCode.NUTRITION_PROVIDER_UNAVAILABLE;
  provider: string;
  message: string;
}

export const foodRoutes: FastifyPluginAsync<FoodRoutesOptions> = async (
  app,
  options,
) => {
  const repository = createFoodRepository(options.db);
  const resolveUser = options.resolveUser ?? requireUser;

  app.get("/api/foods/search", async (request) => {
    const user = await resolveUser(request);
    const query = parseInput(searchQuerySchema, request.query);
    const normalizedQuery = normalizeFoodText(query.q);
    let localFoods = await repository.searchLocalFoods(
      user.id,
      normalizedQuery,
      query.limit,
    );
    const warnings: FoodSearchWarning[] = [];

    if (normalizedQuery.length >= 3 && localFoods.length < query.limit) {
      const provider = searchProvider(options.providers);
      if (provider) {
        let providerFoods;
        try {
          providerFoods = await provider.searchFoods({
            query: normalizedQuery,
            limit: query.limit,
          });
        } catch (error) {
          request.log.warn(
            { err: error, provider: provider.id },
            "nutrition provider search failed",
          );
          warnings.push(providerWarning(provider.id));
          return { foods: localFoods, warnings };
        }

        for (const providerFood of providerFoods) {
          await repository.upsertProviderFood(providerFood);
        }
        localFoods = await repository.searchLocalFoods(
          user.id,
          normalizedQuery,
          query.limit,
        );
      }
    }

    return { foods: localFoods, warnings };
  });

  app.get("/api/foods/usual", async (request) => {
    const user = await resolveUser(request);
    const query = parseInput(usualQuerySchema, request.query);
    return repository.usualPortions(user.id, query.mealType, query.limit);
  });

  app.get("/api/foods/cooking-fats", async (request) => {
    await resolveUser(request);
    const provider = searchProvider(options.providers);
    const warnings: FoodSearchWarning[] = [];
    if (!provider) return { fats: [], warnings };

    const foodByExternalId = new Map<string, CanonicalFood | null>();
    const loadFat = async (externalId: string): Promise<CanonicalFood | null> => {
      const stored = await repository.findFoodBySource(provider.id, externalId);
      if (stored) return stored;
      try {
        const fetched = await provider.getFood(externalId);
        return fetched ? await repository.upsertProviderFood(fetched) : null;
      } catch (error) {
        request.log.warn(
          { err: error, provider: provider.id, externalId },
          "cooking fat lookup failed",
        );
        if (warnings.length === 0) warnings.push(providerWarning(provider.id));
        return null;
      }
    };

    const fats = [];
    for (const fat of COOKING_FATS) {
      const externalId = fat.externalIds[provider.id];
      if (!externalId) continue;
      if (!foodByExternalId.has(externalId)) {
        foodByExternalId.set(externalId, await loadFat(externalId));
      }
      const food = foodByExternalId.get(externalId);
      if (!food || !fat.namePattern.test(food.name)) continue;
      const portion = portionForMeasure(food, { amount: fat.grams, unit: "g" });
      if (!portion) continue;
      fats.push({ key: fat.key, label: fat.label, detail: fat.detail, ...portion });
    }
    return { fats, warnings };
  });

  app.get("/api/foods/sources", async (request) => {
    await resolveUser(request);
    const provider = searchProvider(options.providers);
    if (!provider) return { sources: [] };
    const metadata = provider.providerMetadata();
    return {
      sources: [
        {
          id: metadata.id,
          name: metadata.displayName,
          attribution: metadata.attribution,
          testData: metadata.id === "development",
        },
      ],
    };
  });

  app.get("/api/foods/:id", async (request) => {
    await resolveUser(request);
    const params = parseInput(foodParamsSchema, request.params);
    const food = await repository.getFoodById(params.id);
    if (!food) {
      throw new ApiError(
        404,
        ErrorCode.FOOD_NOT_FOUND,
        "That food is no longer available. Search again.",
      );
    }

    return { food };
  });
};

function parseInput<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new ApiError(
      400,
      ErrorCode.INVALID_INPUT,
      parsed.error.issues[0]?.message ?? "Invalid input.",
    );
  }
  return parsed.data;
}

/** The one outside database that search and lookups use: USDA when the server has a key, else the development foods. */
function searchProvider(providers: NutritionProviderRegistry) {
  return providers.get("usda") ?? providers.get("development");
}

function providerWarning(provider: string): FoodSearchWarning {
  return {
    code: ErrorCode.NUTRITION_PROVIDER_UNAVAILABLE,
    provider,
    message: "The nutrition database is unavailable. Try again.",
  };
}
