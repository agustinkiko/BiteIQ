import type { ProviderFood, NutritionProvider } from "./types.js";

export interface DevelopmentNutritionProviderConfig {
  nodeEnv: string;
}

const chickenFixture: ProviderFood = {
  provider: "development",
  externalId: "chicken-test-food",
  dataType: "Development Seed",
  name: "Chicken Test Food",
  brand: null,
  description: "Deterministic cooked chicken fixture for local development",
  category: "Development fixture",
  foodType: "development",
  preparationState: "cooked",
  ingredientsText: null,
  verificationState: "unverified",
  sourceUpdatedAt: null,
  attribution: "BiteIQ deterministic development data",
  calories: "165.000000",
  basisQuantity: "100.0000",
  basisUnit: "g",
  nutrients: {
    protein: { amount: "31.000000", unit: "g" },
    carbohydrate: { amount: "0.000000", unit: "g" },
    fat: { amount: "3.600000", unit: "g" },
  },
  servings: [
    {
      id: "development-chicken-test-food-150g",
      name: "150 g",
      quantity: "1.0000",
      unit: "serving",
      gramWeight: "150.0000",
      milliliterVolume: null,
      isDefault: true,
      source: "development",
      sourceServingId: "chicken-150g",
    },
  ],
};

function fixture(params: {
  externalId: string;
  name: string;
  description: string;
  preparationState: string | null;
  calories: string;
  fat: string;
  protein: string;
  carbohydrate: string;
  servings: { name: string; grams: string }[];
}): ProviderFood {
  return {
    ...chickenFixture,
    externalId: params.externalId,
    name: params.name,
    description: params.description,
    preparationState: params.preparationState,
    calories: params.calories,
    nutrients: {
      protein: { amount: params.protein, unit: "g" },
      carbohydrate: { amount: params.carbohydrate, unit: "g" },
      fat: { amount: params.fat, unit: "g" },
    },
    servings: params.servings.map((serving, index) => ({
      id: `development-${params.externalId}-${index}`,
      name: serving.name,
      quantity: "1.0000",
      unit: "serving",
      gramWeight: serving.grams,
      milliliterVolume: null,
      isDefault: index === 0,
      source: "development",
      sourceServingId: `${params.externalId}-${index}`,
    })),
  };
}

function fatFixture(params: Omit<Parameters<typeof fixture>[0], "description" | "preparationState">) {
  return fixture({
    ...params,
    description: "Deterministic cooking fat fixture for local development",
    preparationState: null,
  });
}

/** Rice and broccoli let a local photo run match a whole plate. */
function sideFixture(params: Omit<Parameters<typeof fixture>[0], "description" | "preparationState">) {
  return fixture({
    ...params,
    description: "Deterministic side dish fixture for local development",
    preparationState: "cooked",
  });
}

const fixtures: ProviderFood[] = [
  chickenFixture,
  sideFixture({
    externalId: "white-rice-test-food",
    name: "White Rice Test Food",
    calories: "130.000000",
    fat: "0.300000",
    protein: "2.700000",
    carbohydrate: "28.200000",
    servings: [
      { name: "1 cup", grams: "158.0000" },
      { name: "100 g", grams: "100.0000" },
    ],
  }),
  sideFixture({
    externalId: "broccoli-test-food",
    name: "Broccoli Test Food",
    calories: "35.000000",
    fat: "0.400000",
    protein: "2.400000",
    carbohydrate: "7.200000",
    servings: [
      { name: "1 cup", grams: "91.0000" },
      { name: "100 g", grams: "100.0000" },
    ],
  }),
  fatFixture({
    externalId: "olive-oil-test-food",
    name: "Olive Oil Test Food",
    calories: "884.000000",
    fat: "100.000000",
    protein: "0.000000",
    carbohydrate: "0.000000",
    servings: [
      { name: "1 tbsp", grams: "13.5000" },
      { name: "1 tsp", grams: "4.5000" },
    ],
  }),
  fatFixture({
    externalId: "butter-test-food",
    name: "Butter Test Food",
    calories: "717.000000",
    fat: "81.110000",
    protein: "0.850000",
    carbohydrate: "0.060000",
    servings: [{ name: "1 tbsp", grams: "14.2000" }],
  }),
];

export function createDevelopmentNutritionProvider(
  config: DevelopmentNutritionProviderConfig,
): NutritionProvider {
  if (config.nodeEnv === "production") {
    throw new Error("DEVELOPMENT_PROVIDER_DISABLED");
  }

  return {
    id: "development",
    async searchFoods(input) {
      const query = input.query.trim().toLocaleLowerCase();
      if (!query || !Number.isInteger(input.limit) || input.limit < 1 || input.limit > 50) {
        throw new Error("INVALID_FOOD_SEARCH_INPUT");
      }
      return structuredClone(
        fixtures
          .filter((fixture) => fixture.name.toLocaleLowerCase().includes(query))
          .slice(0, input.limit),
      );
    },
    async getFood(externalId) {
      const fixture = fixtures.find((item) => item.externalId === externalId);
      return fixture ? structuredClone(fixture) : null;
    },
    async lookupBarcode() {
      return null;
    },
    providerMetadata() {
      return {
        id: "development",
        displayName: "Development nutrition fixtures",
        attribution: "BiteIQ deterministic development data",
      };
    },
  };
}
