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
import { createFoodRepository, type CanonicalFood } from "./repository.js";
import {
  createFoodSearch,
  providerWarning,
  searchProvider,
  type FoodSearchWarning,
} from "./search.js";

const searchQuerySchema = z
  .object({
    q: z.string().max(200).default(""),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();

const foodParamsSchema = z.object({ id: z.string().uuid() }).strict();

const barcodeParamsSchema = z
  .object({ code: z.string().regex(/^\d{8,14}$/u, "A barcode is 8 to 14 digits.") })
  .strict();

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

export const foodRoutes: FastifyPluginAsync<FoodRoutesOptions> = async (
  app,
  options,
) => {
  const repository = createFoodRepository(options.db);
  const searchFoods = createFoodSearch(repository, options.providers);
  const resolveUser = options.resolveUser ?? requireUser;

  app.get("/api/foods/search", async (request) => {
    const user = await resolveUser(request);
    const query = parseInput(searchQuerySchema, request.query);
    return searchFoods(user.id, query.q, query.limit, request.log);
  });

  app.get("/api/foods/barcode/:code", async (request) => {
    await resolveUser(request);
    const params = parseInput(barcodeParamsSchema, request.params);
    const provider = options.providers.get("openfoodfacts");
    const stored = await repository.findFoodBySource("openfoodfacts", params.code);
    if (stored) return { food: stored };
    if (!provider) throw barcodeNotFound();
    let product;
    try {
      product = await provider.lookupBarcode(params.code);
    } catch (error) {
      request.log.warn({ err: error, provider: provider.id }, "barcode lookup failed");
      throw new ApiError(
        503,
        ErrorCode.NUTRITION_PROVIDER_UNAVAILABLE,
        "Open Food Facts is not answering. Try again, or type the food in search.",
      );
    }
    if (!product) throw barcodeNotFound();
    return { food: await repository.upsertProviderFood(product) };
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

function barcodeNotFound(): ApiError {
  return new ApiError(
    404,
    ErrorCode.BARCODE_NOT_FOUND,
    "Open Food Facts does not know this barcode.",
  );
}
