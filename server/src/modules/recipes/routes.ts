import type { FastifyPluginAsync, FastifyRequest } from "fastify";

import { requireUser } from "../../auth/guard.js";
import type { AuthenticatedUser } from "../../auth/types.js";
import type { BiteIqDatabase } from "../../db/client.js";
import { ApiError, ErrorCode } from "../../errors.js";
import { DiaryRepositoryError } from "../diary/repository.js";
import { parseInput } from "../parseInput.js";
import { createPotSchema, createRecipeSchema, idParamsSchema } from "./contracts.js";
import { createRecipesRepository, RecipeError } from "./repository.js";

export interface RecipesRoutesOptions {
  db: BiteIqDatabase;
  resolveUser?: (request: FastifyRequest) => Promise<AuthenticatedUser>;
}

/** Recipes shared in a kitchen, and the pots cooked from them. */
export const recipesRoutes: FastifyPluginAsync<RecipesRoutesOptions> = async (app, options) => {
  const repository = createRecipesRepository(options.db);
  const resolveUser = options.resolveUser ?? requireUser;

  app.get("/api/recipes", async (request) => {
    const user = await resolveUser(request);
    return { recipes: await repository.list(user.id) };
  });

  app.get("/api/recipes/:id", async (request) => {
    const user = await resolveUser(request);
    const params = parseInput(idParamsSchema, request.params);
    const recipe = await repository.get(user.id, params.id);
    if (!recipe) throw recipeNotFound();
    return { recipe };
  });

  app.post("/api/recipes", async (request) => {
    const user = await resolveUser(request);
    const input = parseInput(createRecipeSchema, request.body);
    return { recipe: await withRecipeErrors(() => repository.create(user.id, input)) };
  });

  app.delete("/api/recipes/:id", async (request) => {
    const user = await resolveUser(request);
    const params = parseInput(idParamsSchema, request.params);
    await withRecipeErrors(() => repository.remove(user.id, params.id));
    return { deleted: true };
  });

  app.get("/api/pots", async (request) => {
    const user = await resolveUser(request);
    return { pots: await repository.listPots(user.id) };
  });

  app.get("/api/pots/:id", async (request) => {
    const user = await resolveUser(request);
    const params = parseInput(idParamsSchema, request.params);
    const pot = await repository.getPot(user.id, params.id);
    if (!pot) throw potNotFound();
    return { pot };
  });

  app.post("/api/pots", async (request) => {
    const user = await resolveUser(request);
    const input = parseInput(createPotSchema, request.body);
    return { pot: await withRecipeErrors(() => repository.createPot(user.id, input)) };
  });

  app.post("/api/pots/:id/dismiss", async (request) => {
    const user = await resolveUser(request);
    const params = parseInput(idParamsSchema, request.params);
    return { pot: await withRecipeErrors(() => repository.dismissPot(user.id, params.id)) };
  });
};

async function withRecipeErrors<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof RecipeError) {
      if (error.code === "NOT_AUTHOR") throw new ApiError(403, ErrorCode.FORBIDDEN, error.message);
      if (error.code === "POT_NOT_FOUND") throw new ApiError(404, ErrorCode.POT_NOT_FOUND, error.message);
      throw new ApiError(404, ErrorCode.RECIPE_NOT_FOUND, error.message);
    }
    if (error instanceof DiaryRepositoryError) {
      if (error.code === "FOOD_NOT_FOUND" || error.code === "SERVING_NOT_FOUND") {
        throw new ApiError(404, ErrorCode.FOOD_NOT_FOUND, "An ingredient is no longer available. Search for it again.");
      }
      throw new ApiError(400, ErrorCode.INVALID_INPUT, error.message);
    }
    throw error;
  }
}

function recipeNotFound(): ApiError {
  return new ApiError(404, ErrorCode.RECIPE_NOT_FOUND, "That recipe is not in your kitchen.");
}

function potNotFound(): ApiError {
  return new ApiError(404, ErrorCode.POT_NOT_FOUND, "That pot is not in your kitchen.");
}
