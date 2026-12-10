import { z } from "zod";

import type { MealType } from "../diary/contracts.js";

/**
 * Everything a model is ever told about a person. Prompts are built from
 * these fields only, so a name, weight, goal or diary entry cannot reach a
 * provider by accident. M2 promises exactly this list.
 */
export interface PromptFacts {
  mealType: MealType;
  /** The person's own words about the meal, typed on the camera screen. */
  words: string | null;
  /** Foods this person has corrected before, with their usual grams. */
  usualPortions: { food: string; grams: number }[];
}

export interface ModelRequest {
  system: string;
  text: string;
  /** Base64 JPEG, metadata removed. Absent for "Tell me in words". */
  imageJpegBase64?: string;
}

const MEAL_SYSTEM = [
  "You estimate what is on a plate for a food diary.",
  "Name each separate food in plain words and guess its weight in grams as eaten.",
  "Give a low and a high guess for the grams.",
  "If the photo is too dark, blurred, or the food cannot be told apart, say so: return no items, a low confidence and a short reason.",
  "Answer with one JSON object only, no other text, in this shape:",
  '{"items":[{"name":"Chicken thigh, grilled","search":"chicken thigh grilled","grams":150,"low_grams":120,"high_grams":180,"confidence":0.8}],"confidence":0.8,"unsure_reason":null,"cooking_fat":"unknown"}',
  '"search" is a short generic term to look the food up in a nutrition database.',
  '"confidence" is from 0 to 1. "cooking_fat" is "likely", "unlikely" or "unknown".',
].join("\n");

const LABEL_SYSTEM = [
  "You read nutrition labels for a food diary.",
  "Copy the numbers exactly as printed. Use the per 100 g or per 100 ml column when the label has one.",
  "If the label cannot be read, set readable to false.",
  "Answer with one JSON object only, no other text, in this shape:",
  '{"readable":true,"name":"Oat drink, barista","brand":null,"per":"100ml","calories":59,"protein":1,"carbohydrate":6.6,"fat":3,"saturated_fat":0.3,"sugar":4,"fiber":null,"sodium_mg":40,"serving":{"name":"1 glass","amount":250}}',
  '"per" is "100g" or "100ml". Use null for a value the label does not show. "serving" is null when the label names none; its amount is in g or ml.',
].join("\n");

export function mealPhotoRequest(facts: PromptFacts, imageJpegBase64: string): ModelRequest {
  return { system: MEAL_SYSTEM, text: factsText(facts, "This is a photo of"), imageJpegBase64 };
}

export function mealWordsRequest(facts: PromptFacts & { words: string }): ModelRequest {
  return {
    system: MEAL_SYSTEM,
    text: `${factsText({ ...facts, words: null }, "There is no photo. The person describes")}\nTheir words: ${quote(facts.words)}`,
  };
}

export function labelPhotoRequest(imageJpegBase64: string): ModelRequest {
  return { system: LABEL_SYSTEM, text: "Read this nutrition label.", imageJpegBase64 };
}

function factsText(facts: PromptFacts, opening: string): string {
  const lines = [`${opening} their ${facts.mealType}.`];
  if (facts.words) lines.push(`They added: ${quote(facts.words)}`);
  if (facts.usualPortions.length > 0) {
    lines.push("Their usual portions, when you see these foods:");
    for (const portion of facts.usualPortions) {
      lines.push(`- ${portion.food}: ${Math.round(portion.grams)} g`);
    }
  }
  return lines.join("\n");
}

function quote(value: string): string {
  return JSON.stringify(value.slice(0, 300));
}

const looseNumber = z.preprocess(
  (value) => (typeof value === "string" && value.trim() !== "" ? Number(value) : value),
  z.number().finite(),
);
const optionalNumber = z.preprocess(
  (value) => (value === undefined || value === "" ? null : value),
  looseNumber.nullable(),
);
const confidence = looseNumber.transform((value) => Math.min(1, Math.max(0, value)));

const mealItemSchema = z.object({
  name: z.string().trim().min(1).max(80),
  search: z.string().trim().max(80).nullish(),
  grams: looseNumber.pipe(z.number().positive().max(3000)),
  low_grams: optionalNumber,
  high_grams: optionalNumber,
  confidence: confidence.optional(),
});

export const mealReadingSchema = z.object({
  items: z.array(mealItemSchema).max(12),
  confidence: confidence.optional(),
  unsure_reason: z.string().trim().max(200).nullish(),
  cooking_fat: z.enum(["likely", "unlikely", "unknown"]).catch("unknown").optional(),
});

export type MealReading = z.infer<typeof mealReadingSchema>;

const nutrientValue = optionalNumber.pipe(z.number().min(0).max(5000).nullable());

export const labelReadingSchema = z.object({
  readable: z.boolean(),
  name: z.string().trim().min(1).max(80).nullish(),
  brand: z.string().trim().max(80).nullish(),
  per: z.enum(["100g", "100ml"]).catch("100g"),
  calories: nutrientValue,
  protein: nutrientValue,
  carbohydrate: nutrientValue,
  fat: nutrientValue,
  saturated_fat: nutrientValue.optional(),
  sugar: nutrientValue.optional(),
  fiber: nutrientValue.optional(),
  sodium_mg: optionalNumber.pipe(z.number().min(0).max(100_000).nullable()).optional(),
  serving: z
    .object({ name: z.string().trim().min(1).max(40), amount: looseNumber.pipe(z.number().positive().max(5000)) })
    .nullish(),
});

export type LabelReading = z.infer<typeof labelReadingSchema>;

export class ModelOutputError extends Error {
  public constructor() {
    super("The AI model's answer could not be read.");
    this.name = "ModelOutputError";
  }
}

/** Finds the JSON object in a model's answer, even inside a code fence or after a sentence. */
export function parseModelJson<T>(raw: string, schema: z.ZodType<T>): T {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start === -1 || end <= start) throw new ModelOutputError();
  let value: unknown;
  try {
    value = JSON.parse(raw.slice(start, end + 1));
  } catch {
    throw new ModelOutputError();
  }
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new ModelOutputError();
  return parsed.data;
}
