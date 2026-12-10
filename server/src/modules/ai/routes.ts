import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import type { z } from "zod";

import { requireUser } from "../../auth/guard.js";
import type { AuthenticatedUser } from "../../auth/types.js";
import type { BiteIqDatabase } from "../../db/client.js";
import { ApiError, ErrorCode } from "../../errors.js";
import type { NutritionProviderRegistry } from "../../providers/nutrition/types.js";
import { createFoodRepository } from "../foods/repository.js";
import { createFoodSearch } from "../foods/search.js";
import {
  photoParamsSchema,
  readPhotoSchema,
  readWordsSchema,
  saveAiSettingsSchema,
  usualPortionSchema,
  type SaveAiSettingsInput,
} from "./contracts.js";
import { JpegError } from "./jpeg.js";
import { ModelOutputError } from "./prompt.js";
import { AiProviderError } from "./providers.js";
import { createUserRateLimiter } from "./rateLimit.js";
import { AiNotReadyError, createPhotoReader, settingsDto } from "./reader.js";
import { createAiRepository, type StoredAiSettings } from "./repository.js";
import { SAMPLE_PLATE_JPEG_BASE64 } from "./samplePhoto.js";
import type { SecretBox } from "./secretBox.js";

export interface AiRoutesOptions {
  db: BiteIqDatabase;
  providers: NutritionProviderRegistry;
  /** Null when the server has no secret to encrypt keys with. Saving a key then fails. */
  secretBox: SecretBox | null;
  fetch?: typeof fetch;
  timeoutMs?: number;
  /** Photo reads, word reads and tests, per person per minute. */
  readsPerMinute?: number;
  resolveUser?: (request: FastifyRequest) => Promise<AuthenticatedUser>;
}

export const DEFAULT_AI_TIMEOUT_MS = 60_000;
/** A 1024 px JPEG and its thumbnail, as base64 in JSON. */
const PHOTO_BODY_LIMIT = 3 * 1024 * 1024;

export const aiRoutes: FastifyPluginAsync<AiRoutesOptions> = async (app, options) => {
  const resolveUser = options.resolveUser ?? requireUser;
  const aiRepository = createAiRepository(options.db);
  const foodRepository = createFoodRepository(options.db);
  const reader = createPhotoReader({
    aiRepository,
    foodRepository,
    searchFoods: createFoodSearch(foodRepository, options.providers),
    secretBox: options.secretBox,
    fetch: options.fetch ?? fetch,
    timeoutMs: options.timeoutMs ?? DEFAULT_AI_TIMEOUT_MS,
  });
  const limiter = createUserRateLimiter({ max: options.readsPerMinute ?? 8, windowMs: 60_000 });

  function takeRead(userId: string) {
    if (!limiter.take(userId)) {
      throw new ApiError(
        429,
        ErrorCode.RATE_LIMITED,
        "That is a lot of photos in a minute. Wait a moment and try again.",
      );
    }
  }

  app.get("/api/ai/settings", async (request) => {
    const user = await resolveUser(request);
    return { settings: settingsDto(await aiRepository.getSettings(user.id)) };
  });

  app.put("/api/ai/settings", async (request) => {
    const user = await resolveUser(request);
    const input = parseInput(saveAiSettingsSchema, request.body);
    const current = await aiRepository.getSettings(user.id);
    const next = nextSettings(current, input, user.id, options.secretBox);
    await aiRepository.saveSettings(user.id, next);
    return { settings: settingsDto(next) };
  });

  app.post("/api/ai/test", async (request) => {
    const user = await resolveUser(request);
    takeRead(user.id);
    const result = await withAiErrors(() =>
      reader.testSettings(user.id, SAMPLE_PLATE_JPEG_BASE64, request.log),
    );
    return { test: result };
  });

  app.post("/api/photos/read", { bodyLimit: PHOTO_BODY_LIMIT }, async (request) => {
    const user = await resolveUser(request);
    const input = parseInput(readPhotoSchema, request.body);
    takeRead(user.id);
    return { reading: await withAiErrors(() => reader.readPhoto(user.id, input, request.log)) };
  });

  app.post("/api/photos/words", async (request) => {
    const user = await resolveUser(request);
    const input = parseInput(readWordsSchema, request.body);
    takeRead(user.id);
    return { reading: await withAiErrors(() => reader.readWords(user.id, input, request.log)) };
  });

  app.get("/api/photos/:id/thumbnail", async (request) => {
    const user = await resolveUser(request);
    const params = parseInput(photoParamsSchema, request.params);
    const thumbnail = await aiRepository.thumbnail(user.id, params.id);
    if (!thumbnail) throw photoNotFound();
    return { thumbnail: `data:image/jpeg;base64,${thumbnail.toString("base64")}` };
  });

  app.delete("/api/photos/:id", async (request) => {
    const user = await resolveUser(request);
    const params = parseInput(photoParamsSchema, request.params);
    return { discarded: await aiRepository.discardUnloggedPhoto(user.id, params.id) };
  });

  app.put("/api/ai/usual-portions", async (request) => {
    const user = await resolveUser(request);
    const input = parseInput(usualPortionSchema, request.body);
    const saved = await aiRepository.setUsualPortion(user.id, input.foodId, input.grams);
    if (!saved) {
      throw new ApiError(404, ErrorCode.FOOD_NOT_FOUND, "That food is no longer available.");
    }
    return { usualPortion: saved };
  });
};

function nextSettings(
  current: StoredAiSettings,
  input: SaveAiSettingsInput,
  userId: string,
  secretBox: SecretBox | null,
): StoredAiSettings {
  if (input.mode === "off") {
    // The saved provider and key stay, so turning photo logging back on is one tap.
    return { ...current, mode: "off", photoRetention: input.photoRetention };
  }
  if (input.mode === "server_model") {
    return {
      mode: "server_model",
      provider: null,
      baseUrl: input.baseUrl,
      model: input.model,
      apiKeyCiphertext: null,
      apiKeyLast4: null,
      photoRetention: input.photoRetention,
    };
  }

  if (input.provider === "openai_compatible" && !input.baseUrl) {
    throw invalid("Enter the base URL of your OpenAI-compatible server.");
  }
  const sameProvider = current.mode !== "server_model" && current.provider === input.provider;
  let apiKeyCiphertext = sameProvider ? current.apiKeyCiphertext : null;
  let apiKeyLast4 = sameProvider ? current.apiKeyLast4 : null;
  if (input.apiKey) {
    if (!secretBox) {
      throw new ApiError(503, ErrorCode.AI_NOT_SET_UP, "This server cannot store API keys safely right now.");
    }
    apiKeyCiphertext = secretBox.seal(input.apiKey, userId);
    apiKeyLast4 = input.apiKey.slice(-4);
  }
  if (!apiKeyCiphertext && input.provider !== "openai_compatible") {
    throw invalid("Enter your API key.");
  }
  return {
    mode: "own_key",
    provider: input.provider,
    baseUrl: input.provider === "openai_compatible" ? input.baseUrl ?? null : null,
    model: input.model,
    apiKeyCiphertext,
    apiKeyLast4,
    photoRetention: input.photoRetention,
  };
}

async function withAiErrors<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof AiNotReadyError) {
      throw new ApiError(409, ErrorCode.AI_NOT_SET_UP, error.message);
    }
    if (error instanceof AiProviderError || error instanceof ModelOutputError) {
      throw new ApiError(502, ErrorCode.AI_PROVIDER_FAILED, error.message);
    }
    if (error instanceof JpegError) throw invalid(error.message);
    throw error;
  }
}

function parseInput<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw invalid(parsed.error.issues[0]?.message ?? "Invalid input.");
  return parsed.data;
}

function invalid(message: string): ApiError {
  return new ApiError(400, ErrorCode.INVALID_INPUT, message);
}

function photoNotFound(): ApiError {
  return new ApiError(404, ErrorCode.PHOTO_NOT_FOUND, "That photo is no longer kept.");
}
