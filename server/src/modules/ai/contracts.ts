import { z } from "zod";

import { mealTypeSchema } from "../diary/contracts.js";

export const aiModes = ["off", "server_model", "own_key"] as const;
export const aiProviders = ["openrouter", "anthropic", "openai", "openai_compatible"] as const;
export const photoRetentions = ["thumbnail", "30_days", "forever"] as const;

export type AiMode = (typeof aiModes)[number];
export type AiProvider = (typeof aiProviders)[number];
export type PhotoRetention = (typeof photoRetentions)[number];

/** Where each named provider lives. "Other" has no default: the person types it. */
export const PROVIDER_BASE_URLS: Record<Exclude<AiProvider, "openai_compatible">, string> = {
  openrouter: "https://openrouter.ai/api/v1",
  openai: "https://api.openai.com/v1",
  anthropic: "https://api.anthropic.com",
};

export const PROVIDER_LABELS: Record<AiProvider, string> = {
  openrouter: "OpenRouter",
  anthropic: "Anthropic",
  openai: "OpenAI",
  openai_compatible: "Your OpenAI-compatible server",
};

const baseUrlSchema = z
  .string()
  .trim()
  .max(300)
  .url("Enter the base URL, starting with http:// or https://.")
  .refine((value) => /^https?:\/\//iu.test(value), "The base URL must start with http:// or https://.");
const modelSchema = z.string().trim().min(1, "Enter a model name.").max(200);
const apiKeySchema = z
  .string()
  .trim()
  .min(8, "That API key looks too short.")
  .max(500)
  .refine((value) => !/\s/u.test(value), "An API key has no spaces.");
const retentionSchema = z.enum(photoRetentions);

export const saveAiSettingsSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("off"), photoRetention: retentionSchema }).strict(),
  z
    .object({
      mode: z.literal("server_model"),
      baseUrl: baseUrlSchema,
      model: modelSchema,
      photoRetention: retentionSchema,
    })
    .strict(),
  z
    .object({
      mode: z.literal("own_key"),
      provider: z.enum(aiProviders),
      baseUrl: baseUrlSchema.optional(),
      model: modelSchema,
      /** Leave it out to keep the saved key. */
      apiKey: apiKeySchema.optional(),
      photoRetention: retentionSchema,
    })
    .strict(),
]);

export type SaveAiSettingsInput = z.infer<typeof saveAiSettingsSchema>;

export interface AiSettingsDto {
  mode: AiMode;
  provider: AiProvider | null;
  baseUrl: string | null;
  model: string | null;
  keySaved: boolean;
  /** The last 4 characters, so the person can tell which key is saved. */
  keyLast4: string | null;
  photoRetention: PhotoRetention;
  /** True when a photo can be read now. */
  ready: boolean;
  /** "OpenRouter, with your own key", for the reading screen. */
  connectionLabel: string | null;
}

const base64Schema = z
  .string()
  .max(3_000_000)
  .transform((value) => value.replace(/^data:image\/jpeg;base64,/u, ""))
  .refine((value) => /^[A-Za-z0-9+/]+={0,2}$/u.test(value), "The photo must be base64 JPEG data.");

export const readPhotoSchema = z
  .object({
    clientId: z.string().uuid(),
    kind: z.enum(["meal", "label"]),
    mealType: mealTypeSchema,
    image: base64Schema,
    thumbnail: base64Schema,
    words: z.string().trim().max(300).optional(),
  })
  .strict();

export type ReadPhotoInput = z.infer<typeof readPhotoSchema>;

export const readWordsSchema = z
  .object({
    mealType: mealTypeSchema,
    text: z.string().trim().min(2, "Tell me what you ate.").max(300),
  })
  .strict();

export const usualPortionSchema = z
  .object({
    foodId: z.string().uuid(),
    grams: z.number().finite().positive().max(5000),
  })
  .strict();

export const photoParamsSchema = z.object({ id: z.string().uuid() }).strict();
