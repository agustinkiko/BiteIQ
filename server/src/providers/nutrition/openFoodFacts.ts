import { Decimal } from "decimal.js";

import type { FoodServing, NutrientValues } from "../../modules/foods/contracts.js";
import type { NutritionProvider, ProviderFood } from "./types.js";

export const OPEN_FOOD_FACTS_URL = "https://world.openfoodfacts.org";
/** Open Food Facts asks every app to name itself. No personal data goes in it. */
export const OPEN_FOOD_FACTS_USER_AGENT = "OpenBowl/0.1 (self-hosted)";
const ATTRIBUTION = "Open Food Facts contributors, under the Open Database License (ODbL)";
const REQUEST_TIMEOUT_MS = 8_000;
const FIELDS = [
  "code",
  "product_name",
  "brands",
  "quantity",
  "product_quantity_unit",
  "serving_size",
  "serving_quantity",
  "serving_quantity_unit",
  "nutriments",
  "last_modified_t",
].join(",");

export interface OpenFoodFactsConfig {
  baseUrl?: string;
  fetch?: typeof fetch;
}

type JsonRecord = Record<string, unknown>;

/** Barcodes only: EAN-8, UPC-A, EAN-13 and GTIN-14 are 8 to 14 digits. */
export function isBarcode(value: string): boolean {
  return /^\d{8,14}$/u.test(value);
}

export function createOpenFoodFactsProvider(config: OpenFoodFactsConfig = {}): NutritionProvider {
  const baseUrl = (config.baseUrl ?? OPEN_FOOD_FACTS_URL).replace(/\/+$/u, "");
  const request = config.fetch ?? fetch;

  async function lookupBarcode(barcode: string): Promise<ProviderFood | null> {
    if (!isBarcode(barcode)) return null;
    const response = await request(
      `${baseUrl}/api/v2/product/${encodeURIComponent(barcode)}.json?fields=${FIELDS}`,
      {
        headers: { accept: "application/json", "user-agent": OPEN_FOOD_FACTS_USER_AGENT },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      },
    );
    if (response.status === 404) return null;
    if (!response.ok) throw new Error("OPEN_FOOD_FACTS_UNAVAILABLE");
    const payload = record(await response.json());
    if (payload?.status !== 1) return null;
    const product = record(payload.product);
    return product ? normalizeProduct(barcode, product) : null;
  }

  return {
    id: "openfoodfacts",
    async searchFoods() {
      return [];
    },
    getFood: lookupBarcode,
    lookupBarcode,
    providerMetadata() {
      return { id: "openfoodfacts", displayName: "Open Food Facts", attribution: ATTRIBUTION };
    },
  };
}

/** A product without a name or calories cannot be logged, so it counts as not found. */
export function normalizeProduct(barcode: string, product: JsonRecord): ProviderFood | null {
  const name = text(product.product_name);
  const nutriments = record(product.nutriments) ?? {};
  const calories = amount(nutriments["energy-kcal_100g"]) ??
    kilojoulesToKcal(amount(nutriments["energy-kj_100g"]));
  if (!name || !calories) return null;

  // Open Food Facts keeps "_100g" keys for drinks too; for them they mean 100 ml.
  const basisUnit = text(product.product_quantity_unit)?.toLowerCase() === "ml" ? "ml" : "g";
  const nutrients: NutrientValues = {};
  const grams = (key: string, name: string) => {
    const value = amount(nutriments[key]);
    if (value) nutrients[name] = { amount: value.toFixed(6), unit: "g" };
  };
  grams("proteins_100g", "protein");
  grams("carbohydrates_100g", "carbohydrate");
  grams("fat_100g", "fat");
  grams("fiber_100g", "fiber");
  grams("sugars_100g", "sugar");
  grams("saturated-fat_100g", "saturated_fat");
  const sodium = amount(nutriments.sodium_100g);
  if (sodium) nutrients.sodium = { amount: sodium.times(1000).toFixed(6), unit: "mg" };

  const servings: FoodServing[] = [measureServing(barcode, "100", `100 ${basisUnit}`, basisUnit, true)];
  const servingAmount = amount(product.serving_quantity);
  const servingUnit = text(product.serving_quantity_unit)?.toLowerCase() ?? basisUnit;
  if (servingAmount && servingAmount.gt(0) && servingUnit === basisUnit && !servingAmount.eq(100)) {
    servings.push({
      ...measureServing(barcode, "serving", servingName(product.serving_size, servingAmount, basisUnit), basisUnit, false),
      gramWeight: basisUnit === "g" ? servingAmount.toFixed(4) : null,
      milliliterVolume: basisUnit === "ml" ? servingAmount.toFixed(4) : null,
    });
  }

  const brand = text(product.brands)?.split(",")[0]?.trim() || null;
  const modified = Number(product.last_modified_t);
  return {
    provider: "openfoodfacts",
    externalId: barcode,
    dataType: "Open Food Facts product",
    name,
    brand,
    description: text(product.quantity),
    category: null,
    foodType: "branded",
    preparationState: null,
    ingredientsText: null,
    verificationState: "community",
    sourceUpdatedAt: Number.isFinite(modified) && modified > 0 ? new Date(modified * 1000).toISOString() : null,
    attribution: ATTRIBUTION,
    basisQuantity: "100.0000",
    basisUnit,
    calories: calories.toFixed(6),
    nutrients,
    servings,
  };
}

function measureServing(
  barcode: string,
  suffix: string,
  name: string,
  unit: "g" | "ml",
  isDefault: boolean,
): FoodServing {
  return {
    id: `openfoodfacts-${barcode}-${suffix}`,
    name,
    quantity: "1.0000",
    unit: "serving",
    gramWeight: unit === "g" ? "100.0000" : null,
    milliliterVolume: unit === "ml" ? "100.0000" : null,
    isDefault,
    source: "openfoodfacts",
    sourceServingId: suffix,
  };
}

function servingName(label: unknown, size: Decimal, unit: string): string {
  const own = text(label);
  return own && own.length <= 40 ? own : `1 serving (${size.toString()} ${unit})`;
}

function kilojoulesToKcal(kilojoules: Decimal | null): Decimal | null {
  return kilojoules ? kilojoules.div(4.184).toDecimalPlaces(1) : null;
}

function amount(value: unknown): Decimal | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  try {
    const decimal = new Decimal(value);
    return decimal.isFinite() && !decimal.isNegative() && decimal.lt(100_000) ? decimal : null;
  } catch {
    return null;
  }
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function record(value: unknown): JsonRecord | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as JsonRecord) : null;
}
