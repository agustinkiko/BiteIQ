import type { FastifyBaseLogger } from "fastify";

import type { MealType } from "../diary/contracts.js";
import type { FoodServing, NutrientValues } from "../foods/contracts.js";
import { portionForMeasure, type FoodPortion } from "../foods/portions.js";
import type { CanonicalFood, FoodRepository } from "../foods/repository.js";
import type { FoodSearch } from "../foods/search.js";
import type { ProviderFood } from "../../providers/nutrition/types.js";
import { PROVIDER_BASE_URLS, PROVIDER_LABELS, type AiSettingsDto } from "./contracts.js";
import { cleanJpeg } from "./jpeg.js";
import {
  labelPhotoRequest,
  labelReadingSchema,
  mealPhotoRequest,
  mealReadingSchema,
  mealWordsRequest,
  parseModelJson,
  type LabelReading,
  type MealReading,
  type ModelRequest,
} from "./prompt.js";
import { callModel, type AiConnection } from "./providers.js";
import type { AiRepository, StoredAiSettings } from "./repository.js";
import type { SecretBox } from "./secretBox.js";

/** The app shrinks photos to 1024 px. A little room for other clients, no more. */
export const MAX_PHOTO_SIDE = 1280;
export const MAX_THUMBNAIL_SIDE = 512;
const USUAL_PORTIONS_FOR_PROMPT = 20;
const CANDIDATES_PER_ITEM = 3;
/** Below this, P7 "Not sure" asks the person instead of guessing. */
export const UNSURE_BELOW = 0.4;

export interface PhotoItemDto {
  name: string;
  grams: number;
  lowGrams: number;
  highGrams: number;
  confidence: number | null;
  /** The food it was matched to, at the guessed grams. Null when nothing matched. */
  match: FoodPortion | null;
  /** Up to three foods to choose from on "Fix an item", the match first. */
  alternatives: CanonicalFood[];
}

export interface MealReadingDto {
  kind: "meal";
  photoId: string | null;
  status: "ready" | "unsure";
  reason: string | null;
  items: PhotoItemDto[];
  cookingFat: "likely" | "unlikely" | "unknown";
}

export interface LabelReadingDto {
  kind: "label";
  photoId: string | null;
  status: "ready" | "unsure";
  reason: string | null;
  food: CanonicalFood | null;
}

export class AiNotReadyError extends Error {
  public constructor(message = "Photo logging is off. Set up an AI model in AI for photos.") {
    super(message);
    this.name = "AiNotReadyError";
  }
}

export interface PhotoReaderOptions {
  aiRepository: AiRepository;
  foodRepository: FoodRepository;
  searchFoods: FoodSearch;
  secretBox: SecretBox | null;
  fetch: typeof fetch;
  timeoutMs: number;
}

export function createPhotoReader(options: PhotoReaderOptions) {
  const { aiRepository, secretBox } = options;

  async function connectionFor(userId: string): Promise<AiConnection> {
    const settings = await aiRepository.getSettings(userId);
    const connection = buildConnection(settings, userId, secretBox);
    if (!connection) throw new AiNotReadyError();
    return connection;
  }

  async function ask(connection: AiConnection, request: ModelRequest, signal?: AbortSignal) {
    return callModel(connection, request, {
      fetch: options.fetch,
      timeoutMs: options.timeoutMs,
      ...(signal ? { signal } : {}),
    });
  }

  async function matchItems(
    userId: string,
    reading: MealReading,
    log: FastifyBaseLogger,
  ): Promise<PhotoItemDto[]> {
    const items: PhotoItemDto[] = [];
    // One at a time: each search may call the nutrition provider and store foods.
    for (const item of reading.items) {
      const low = positiveOr(item.low_grams, item.grams * 0.8);
      const high = positiveOr(item.high_grams, item.grams * 1.2);
      const candidates = await findCandidates(userId, [item.search, item.name.split(",")[0], item.name], log);
      const match = candidates[0] ? portionAtGrams(candidates[0], item.grams) : null;
      items.push({
        name: item.name,
        grams: Math.round(item.grams),
        lowGrams: Math.round(Math.min(low, item.grams)),
        highGrams: Math.round(Math.max(high, item.grams)),
        confidence: item.confidence ?? null,
        match,
        alternatives: candidates,
      });
    }
    return items;
  }

  async function findCandidates(
    userId: string,
    queries: (string | null | undefined)[],
    log: FastifyBaseLogger,
  ): Promise<CanonicalFood[]> {
    const tried = new Set<string>();
    for (const raw of queries) {
      const query = raw?.trim().toLocaleLowerCase("en-US");
      if (!query || query.length < 3 || tried.has(query)) continue;
      tried.add(query);
      const result = await options.searchFoods(userId, query, CANDIDATES_PER_ITEM, log);
      const usable = result.foods.filter((food) => portionAtGrams(food, 100) !== null);
      if (usable.length > 0) return usable.slice(0, CANDIDATES_PER_ITEM);
    }
    return [];
  }

  function mealResult(
    reading: MealReading,
    items: PhotoItemDto[],
    photoId: string | null,
  ): MealReadingDto {
    const matched = items.filter((item) => item.match !== null).length;
    const unsure = items.length === 0 || matched === 0 || (reading.confidence ?? 1) < UNSURE_BELOW;
    return {
      kind: "meal",
      photoId,
      status: unsure ? "unsure" : "ready",
      reason: unsure ? reading.unsure_reason ?? null : null,
      items,
      cookingFat: reading.cooking_fat ?? "unknown",
    };
  }

  return {
    connectionFor,

    async readPhoto(
      userId: string,
      input: {
        clientId: string;
        kind: "meal" | "label";
        mealType: MealType;
        image: string;
        thumbnail: string;
        words?: string | undefined;
      },
      log: FastifyBaseLogger,
      signal?: AbortSignal,
    ): Promise<MealReadingDto | LabelReadingDto> {
      const stored = await aiRepository.findPhoto(userId, input.clientId);
      if (stored) return { ...(stored.reading as MealReadingDto | LabelReadingDto), photoId: stored.id };

      const settings = await aiRepository.getSettings(userId);
      const connection = buildConnection(settings, userId, secretBox);
      if (!connection) throw new AiNotReadyError();
      const image = cleanJpeg(Buffer.from(input.image, "base64"), MAX_PHOTO_SIDE);
      const thumbnail = cleanJpeg(Buffer.from(input.thumbnail, "base64"), MAX_THUMBNAIL_SIDE);
      const keepImage = settings.photoRetention !== "thumbnail" ? image.bytes : null;
      const imageBase64 = image.bytes.toString("base64");

      if (input.kind === "label") {
        const raw = await ask(connection, labelPhotoRequest(imageBase64), signal);
        const label = parseModelJson(raw, labelReadingSchema);
        const providerFood = labelFood(label, input.clientId);
        if (!providerFood) {
          return {
            kind: "label",
            photoId: null,
            status: "unsure",
            reason: "The label could not be read. Try again with the whole table in frame.",
            food: null,
          };
        }
        const food = await options.foodRepository.upsertProviderFood(providerFood);
        const result: LabelReadingDto = { kind: "label", photoId: null, status: "ready", reason: null, food };
        const photoId = await aiRepository.insertPhoto({
          userId,
          clientId: input.clientId,
          kind: "label",
          mealType: input.mealType,
          thumbnail: thumbnail.bytes,
          image: keepImage,
          reading: result,
        });
        return { ...result, photoId };
      }

      const usualPortions = await aiRepository.usualPortionsForPrompt(userId, USUAL_PORTIONS_FOR_PROMPT);
      const raw = await ask(
        connection,
        mealPhotoRequest({ mealType: input.mealType, words: input.words ?? null, usualPortions }, imageBase64),
        signal,
      );
      const reading = parseModelJson(raw, mealReadingSchema);
      const items = await matchItems(userId, reading, log);
      const result = mealResult(reading, items, null);
      // P7 promises "Your photo was not saved" when the model is not sure.
      if (result.status === "unsure") return result;
      const photoId = await aiRepository.insertPhoto({
        userId,
        clientId: input.clientId,
        kind: "meal",
        mealType: input.mealType,
        thumbnail: thumbnail.bytes,
        image: keepImage,
        reading: result,
      });
      return { ...result, photoId };
    },

    async readWords(
      userId: string,
      input: { mealType: MealType; text: string },
      log: FastifyBaseLogger,
      signal?: AbortSignal,
    ): Promise<MealReadingDto> {
      const connection = await connectionFor(userId);
      const usualPortions = await aiRepository.usualPortionsForPrompt(userId, USUAL_PORTIONS_FOR_PROMPT);
      const raw = await ask(
        connection,
        mealWordsRequest({ mealType: input.mealType, words: input.text, usualPortions }),
        signal,
      );
      const reading = parseModelJson(raw, mealReadingSchema);
      return mealResult(reading, await matchItems(userId, reading, log), null);
    },

    /** M2's Test: reads the bundled sample photo with the saved settings. Stores nothing. */
    async testSettings(userId: string, sampleJpegBase64: string, log: FastifyBaseLogger) {
      const connection = await connectionFor(userId);
      const started = Date.now();
      const raw = await ask(
        connection,
        mealPhotoRequest({ mealType: "lunch", words: null, usualPortions: [] }, sampleJpegBase64),
      );
      const reading = parseModelJson(raw, mealReadingSchema);
      const items = await matchItems(userId, reading, log);
      const matched = items.filter((item) => item.match !== null);
      return {
        seconds: Math.max(1, Math.round((Date.now() - started) / 1000)),
        found: items.length,
        matched: matched.length,
        allUsda: matched.length > 0 && matched.every((item) => item.match?.food.source?.provider === "usda"),
      };
    },
  };
}

export type PhotoReader = ReturnType<typeof createPhotoReader>;

export function buildConnection(
  settings: StoredAiSettings,
  userId: string,
  secretBox: SecretBox | null,
): AiConnection | null {
  if (!settings.model) return null;
  if (settings.mode === "server_model") {
    return settings.baseUrl
      ? { api: "openai_compatible", baseUrl: settings.baseUrl, model: settings.model, apiKey: null }
      : null;
  }
  if (settings.mode !== "own_key" || !settings.provider) return null;

  let apiKey: string | null = null;
  if (settings.apiKeyCiphertext) {
    if (!secretBox) throw new AiNotReadyError("This server cannot unlock saved API keys. Ask the person who runs it to set AUTH_SECRET.");
    try {
      apiKey = secretBox.open(settings.apiKeyCiphertext, userId);
    } catch {
      throw new AiNotReadyError("Your saved API key can no longer be read. Enter it again in AI for photos.");
    }
  }

  if (settings.provider === "openai_compatible") {
    return settings.baseUrl
      ? { api: "openai_compatible", baseUrl: settings.baseUrl, model: settings.model, apiKey }
      : null;
  }
  if (!apiKey) return null;
  if (settings.provider === "anthropic") {
    return { api: "anthropic", baseUrl: PROVIDER_BASE_URLS.anthropic, model: settings.model, apiKey };
  }
  return {
    api: "openai_compatible",
    baseUrl: PROVIDER_BASE_URLS[settings.provider],
    model: settings.model,
    apiKey,
  };
}

export function settingsDto(settings: StoredAiSettings): AiSettingsDto {
  const ready =
    Boolean(settings.model) &&
    ((settings.mode === "server_model" && Boolean(settings.baseUrl)) ||
      (settings.mode === "own_key" &&
        settings.provider !== null &&
        (settings.provider === "openai_compatible"
          ? Boolean(settings.baseUrl)
          : Boolean(settings.apiKeyCiphertext))));
  return {
    mode: settings.mode,
    provider: settings.provider,
    baseUrl: settings.baseUrl,
    model: settings.model,
    keySaved: Boolean(settings.apiKeyCiphertext),
    keyLast4: settings.apiKeyLast4,
    photoRetention: settings.photoRetention,
    ready,
    connectionLabel: !ready
      ? null
      : settings.mode === "server_model"
        ? "The model on your server"
        : settings.provider === "openai_compatible"
          ? `${PROVIDER_LABELS.openai_compatible}${settings.apiKeyCiphertext ? ", with your own key" : ""}`
          : `${PROVIDER_LABELS[settings.provider ?? "openrouter"]}, with your own key`,
  };
}

export function portionAtGrams(food: CanonicalFood, grams: number): FoodPortion | null {
  // A drink is measured in ml. The model guesses grams; for drinks they are close enough.
  const unit = food.basisUnit ?? "g";
  return portionForMeasure(food, { amount: grams.toFixed(4), unit });
}

function positiveOr(value: number | null | undefined, fallback: number): number {
  return typeof value === "number" && value > 0 ? value : fallback;
}

/** A label becomes a food anyone on this server can find, like a barcode product. */
export function labelFood(label: LabelReading, clientId: string): ProviderFood | null {
  if (!label.readable || !label.name || label.calories === null) return null;
  const unit = label.per === "100ml" ? "ml" : "g";
  const nutrients: NutrientValues = {};
  const add = (name: string, value: number | null | undefined, nutrientUnit = "g") => {
    if (typeof value === "number") nutrients[name] = { amount: value.toFixed(6), unit: nutrientUnit };
  };
  add("protein", label.protein);
  add("carbohydrate", label.carbohydrate);
  add("fat", label.fat);
  add("saturated_fat", label.saturated_fat);
  add("sugar", label.sugar);
  add("fiber", label.fiber);
  add("sodium", label.sodium_mg, "mg");

  const measure = (suffix: string, name: string, amount: number, isDefault: boolean): FoodServing => ({
    id: `label-${clientId}-${suffix}`,
    name,
    quantity: "1.0000",
    unit: "serving",
    gramWeight: unit === "g" ? amount.toFixed(4) : null,
    milliliterVolume: unit === "ml" ? amount.toFixed(4) : null,
    isDefault,
    source: "openbowl_label",
    sourceServingId: suffix,
  });
  const servings = [measure("100", `100 ${unit}`, 100, true)];
  if (label.serving && label.serving.amount !== 100) {
    servings.push(measure("serving", `${label.serving.name} (${Math.round(label.serving.amount)} ${unit})`, label.serving.amount, false));
  }

  return {
    provider: "openbowl_label",
    externalId: clientId,
    dataType: "Nutrition label read by AI",
    name: label.name,
    brand: label.brand ?? null,
    description: null,
    category: null,
    foodType: "user_created",
    preparationState: null,
    ingredientsText: null,
    verificationState: "user_created",
    sourceUpdatedAt: null,
    attribution: "Read from a label photo by an AI model. Check the numbers.",
    basisQuantity: "100.0000",
    basisUnit: unit,
    calories: label.calories.toFixed(6),
    nutrients,
    servings,
  };
}
