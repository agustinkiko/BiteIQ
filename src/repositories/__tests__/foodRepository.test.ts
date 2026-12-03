import { authClient } from "@/auth/authClient";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import React from "react";
import {
  defaultFoodSourceConfig,
  defaultProviderConfig,
  providerPresets
} from "@/config/defaults";
import { DEVELOPMENT_PREVIEW } from "@/config/features";
import { FoodSourceSettingsCard } from "@/components/FoodSourceSettingsCard";
import { foodRepository } from "@/repositories/foodRepository";
import { FoodDetailScreen } from "@/screens/FoodDetailScreen";
import { SettingsScreen } from "@/screens/SettingsScreen";
import { createModelProvider } from "@/services/ai/providerRegistry";
import { LocalHttpProvider } from "@/services/ai/providers/localHttpProvider";
import { fatSecretSource } from "@/services/food/sources/fatSecret";
import { usdaSource } from "@/services/food/sources/usda";
import { searchFoods } from "@/services/foodSearch";
import { useAppStore } from "@/store/useAppStore";

jest.mock("@/auth/authClient", () => ({
  authClient: {
    getCookie: jest.fn(),
    useSession: jest.fn(() => ({ data: null, isPending: false, error: null }))
  }
}));

const mockGetCookie = authClient.getCookie as jest.MockedFunction<typeof authClient.getCookie>;

type StubResponse = {
  ok: boolean;
  status: number;
  json: jest.Mock<Promise<unknown>, []>;
};

function response(status: number, body: unknown): StubResponse {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: jest.fn().mockResolvedValue(body)
  };
}

const testQueryClients = new Set<QueryClient>();

function createTestQueryClient(): QueryClient {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false, gcTime: 0 }
    }
  });
  testQueryClients.add(client);
  return client;
}

function renderWithQueryClient(element: React.ReactElement) {
  const client = createTestQueryClient();
  return render(React.createElement(QueryClientProvider, { client }, element));
}

afterEach(() => {
  for (const client of testQueryClients) client.clear();
  testQueryClients.clear();
});

const canonicalFood = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Chicken breast, cooked",
  normalizedName: "chicken breast, cooked",
  brand: "Test Brand",
  description: "Cooked chicken breast",
  category: "Poultry",
  countryCode: null,
  languageCode: null,
  foodType: "generic",
  preparationState: "cooked",
  ingredientsText: null,
  dataQuality: "verified_authoritative",
  verified: true,
  source: {
    provider: "usda",
    externalId: "171077",
    datasetType: "Foundation",
    providerUpdatedAt: "2019-04-01T00:00:00.000Z",
    importedAt: "2026-09-08T00:00:00.000Z",
    verificationState: "verified_authoritative",
    attribution: "USDA FoodData Central",
    licenseCategory: null
  },
  calories: "165.000000",
  nutrients: {
    protein: { amount: "31.000000", unit: "g" },
    carbohydrate: { amount: "0.000000", unit: "g" },
    fat: { amount: "3.600000", unit: "g" },
    sodium: { amount: "74.000000", unit: "mg" }
  },
  basisQuantity: "100.0000",
  basisUnit: "g",
  servings: [
    {
      id: "serving-breast",
      name: "1 breast",
      quantity: "1.0000",
      unit: "serving",
      gramWeight: "172.0000",
      milliliterVolume: null,
      isDefault: true,
      source: "usda",
      sourceServingId: "breast"
    },
    {
      id: "serving-100g",
      name: "100 g",
      quantity: "100.0000",
      unit: "g",
      gramWeight: "100.0000",
      milliliterVolume: null,
      isDefault: false,
      source: "usda",
      sourceServingId: "100g"
    }
  ],
  createdAt: "2026-09-08T00:00:00.000Z",
  updatedAt: "2026-09-08T00:00:00.000Z"
};

describe("foodRepository", () => {
  const fetchMock = jest.fn<Promise<StubResponse>, [RequestInfo | URL, RequestInit?]>();

  beforeEach(() => {
    mockGetCookie.mockReset();
    mockGetCookie.mockReturnValue("better-auth.session_token=session-value");
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  it("trims the query, forwards cancellation, and maps canonical search results", async () => {
    fetchMock.mockResolvedValue(response(200, { foods: [canonicalFood], warnings: [] }));
    const controller = new AbortController();

    const result = await foodRepository.search("  chicken breast  ", controller.signal);

    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "https://biteiq.test/api/foods/search?q=chicken%20breast&limit=40"
    );
    expect(fetchMock.mock.calls[0]?.[1]?.signal).toBe(controller.signal);
    expect(result).toEqual({
      foods: [
        expect.objectContaining({
          id: canonicalFood.id,
          name: "Chicken breast, cooked",
          brand: "Test Brand",
          category: "protein",
          source: "usda",
          preparationState: "cooked",
          dataQuality: "verified_authoritative",
          verified: true,
          per100g: expect.objectContaining({
            calories: 165,
            proteinGrams: 31,
            carbGrams: 0,
            fatGrams: 3.6,
            sodiumMg: 74
          }),
          servings: [
            expect.objectContaining({ id: "serving-breast", label: "1 breast", grams: 172 }),
            expect.objectContaining({ id: "serving-100g", label: "100 g", grams: 100 })
          ],
          sourceDetails: expect.objectContaining({
            provider: "usda",
            attribution: "USDA FoodData Central"
          })
        })
      ],
      warnings: []
    });
  });

  it("maps provider warnings while preserving usable local results", async () => {
    fetchMock.mockResolvedValue(
      response(200, {
        foods: [{ ...canonicalFood, source: null, brand: null, dataQuality: "unverified" }],
        warnings: [
          {
            code: "NUTRITION_PROVIDER_UNAVAILABLE",
            provider: "usda",
            message: "The nutrition database is unavailable. Try again."
          }
        ]
      })
    );

    const result = await foodRepository.search("chicken");

    expect(result.foods[0]).toEqual(expect.objectContaining({ source: "local", dataQuality: "unverified" }));
    expect(result.warnings).toEqual([
      {
        code: "NUTRITION_PROVIDER_UNAVAILABLE",
        provider: "usda",
        message: "The nutrition database is unavailable. Try again."
      }
    ]);
  });

  it.each(["community", "user_created"] as const)(
    "preserves %s quality for the food and source verification state",
    async (quality) => {
      fetchMock.mockResolvedValue(
        response(200, {
          foods: [
            {
              ...canonicalFood,
              dataQuality: quality,
              source: { ...canonicalFood.source, verificationState: quality }
            }
          ],
          warnings: []
        })
      );

      const result = await foodRepository.search("chicken");

      expect(result.foods[0]?.dataQuality).toBe(quality);
      expect(result.foods[0]?.sourceDetails?.verificationState).toBe(quality);
    }
  );

  it.each([
    { basisUnit: "g" as const, expectedAmount: 250 },
    { basisUnit: "ml" as const, expectedAmount: 240 }
  ])("uses the serving $basisUnit amount when nutrition is based on $basisUnit", async ({ basisUnit, expectedAmount }) => {
    fetchMock.mockResolvedValue(
      response(200, {
        foods: [
          {
            ...canonicalFood,
            basisUnit,
            servings: [
              {
                ...canonicalFood.servings[0],
                gramWeight: "250.0000",
                milliliterVolume: "240.0000"
              }
            ]
          }
        ],
        warnings: []
      })
    );

    const result = await foodRepository.search("milk");

    expect(result.foods[0]?.nutritionBasisUnit).toBe(basisUnit);
    expect(result.foods[0]?.servings[0]?.grams).toBe(expectedAmount);
  });

  it("returns an empty search result without inventing local food", async () => {
    fetchMock.mockResolvedValue(response(200, { foods: [], warnings: [] }));

    await expect(foodRepository.search("dragonfruit crisps")).resolves.toEqual({ foods: [], warnings: [] });
  });

  it("loads and maps the complete food detail", async () => {
    fetchMock.mockResolvedValue(response(200, { food: canonicalFood }));

    const food = await foodRepository.get(canonicalFood.id);

    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      `https://biteiq.test/api/foods/${canonicalFood.id}`
    );
    expect(food.servings).toHaveLength(2);
    expect(food.preparationState).toBe("cooked");
    expect(food.sourceDetails?.externalId).toBe("171077");
  });

  it("maps usual and recent foods with the amount last logged", async () => {
    const portion = {
      food: canonicalFood,
      servingId: "serving-100g",
      servingName: "100 g",
      quantity: "1.5000",
      calories: "247.500000",
      consumedGrams: "150.0000",
      consumedMilliliters: null,
      useCount: 4,
      lastUsedAt: "2026-09-07T04:00:00.000Z"
    };
    fetchMock.mockResolvedValue(response(200, { usual: [portion], recent: [] }));

    const result = await foodRepository.usual("dinner");

    expect(fetchMock.mock.calls[0]?.[0]).toBe("https://biteiq.test/api/foods/usual?mealType=dinner");
    expect(result.recent).toEqual([]);
    expect(result.usual).toEqual([
      {
        food: expect.objectContaining({ id: canonicalFood.id, name: "Chicken breast, cooked" }),
        servingId: "serving-100g",
        servingLabel: "100 g",
        quantity: 1.5,
        calories: 247.5,
        grams: 150
      }
    ]);
  });

  it("maps cooking fats with their chip label and the line shown under the chips", async () => {
    fetchMock.mockResolvedValue(
      response(200, {
        fats: [
          {
            key: "olive_oil_tsp",
            label: "1 tsp oil",
            detail: "1 tsp olive oil",
            food: { ...canonicalFood, name: "Oil, olive, salad or cooking" },
            servingId: "serving-tsp",
            servingName: "1 tsp",
            quantity: "1.0000",
            calories: "39.780000",
            consumedGrams: "4.5000",
            consumedMilliliters: null
          }
        ],
        warnings: []
      })
    );

    const fats = await foodRepository.cookingFats();

    expect(fetchMock.mock.calls[0]?.[0]).toBe("https://biteiq.test/api/foods/cooking-fats");
    expect(fats).toEqual([
      expect.objectContaining({
        key: "olive_oil_tsp",
        label: "1 tsp oil",
        detail: "1 tsp olive oil",
        servingId: "serving-tsp",
        quantity: 1,
        calories: 39.78,
        grams: 4.5
      })
    ]);
  });

  it("serializes client defaults without provider secret fields", () => {
    const configuration = {
      foodSources: defaultFoodSourceConfig,
      modelProvider: defaultProviderConfig,
      providerPresets
    };
    const serialized = JSON.stringify(configuration);
    const keys = serialized.match(/"[^"]+"(?=:)/g)?.map((key) => key.slice(1, -1)) ?? [];

    expect(keys).not.toEqual(expect.arrayContaining(["apiKey", "clientId", "clientSecret"]));
    expect(serialized).not.toMatch(/USDA_API_KEY|FATSECRET_CLIENT_SECRET|EDAMAM_APP_KEY|OPENAI_API_KEY|ANTHROPIC_API_KEY/i);
  });
});

describe("FoodSourceSettingsCard development copy", () => {
  it("does not claim bundled offline foods are available in production", () => {
    const runtime = globalThis as typeof globalThis & { __DEV__: boolean };
    const previous = runtime.__DEV__;
    runtime.__DEV__ = false;

    try {
      const screen = render(React.createElement(FoodSourceSettingsCard));

      expect(screen.getByText("Canonical food search uses OpenBowl's server database.")).toBeTruthy();
      expect(screen.queryByText("OpenBowl built-in")).toBeNull();
      expect(screen.queryByText("Offline, always on")).toBeNull();
    } finally {
      runtime.__DEV__ = previous;
    }
  });

  it("labels bundled food examples as a development preview", () => {
    const runtime = globalThis as typeof globalThis & { __DEV__: boolean };
    const previous = runtime.__DEV__;
    runtime.__DEV__ = true;

    try {
      const screen = render(React.createElement(FoodSourceSettingsCard));

      expect(screen.getByText("Bundled food examples")).toBeTruthy();
      expect(screen.getByText(DEVELOPMENT_PREVIEW)).toBeTruthy();
    } finally {
      runtime.__DEV__ = previous;
    }
  });
});

describe("client provider credential boundary", () => {
  const fetchMock = jest.fn<Promise<StubResponse>, [RequestInfo | URL, RequestInit?]>();

  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
    useAppStore.setState({ providerConfig: defaultProviderConfig });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("does not render provider credential inputs or direct vendor choices", () => {
    const client = createTestQueryClient();
    const screen = render(
      React.createElement(
        QueryClientProvider,
        { client },
        React.createElement(SettingsScreen, { navigation: { goBack: jest.fn() } })
      )
    );

    expect(screen.queryByText(/^API key$/i)).toBeNull();
    expect(screen.queryByText("Codex API")).toBeNull();
    expect(screen.queryByText("Claude API")).toBeNull();
    expect(screen.getByText("Provider credentials are managed by the OpenBowl server.")).toBeTruthy();
  });

  it("drops a stale secret when Settings saves a provider", async () => {
    const save = jest.fn();
    useAppStore.setState({
      providerConfig: { ...defaultProviderConfig, apiKey: "stale-secret" } as never,
      upsertProviderConfig: save
    });
    const client = createTestQueryClient();
    const screen = render(
      React.createElement(
        QueryClientProvider,
        { client },
        React.createElement(SettingsScreen, { navigation: { goBack: jest.fn() } })
      )
    );

    fireEvent.press(screen.getByText("Save provider"));

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(save.mock.calls[0]?.[0]).toEqual(defaultProviderConfig);
    expect(save.mock.calls[0]?.[0]).not.toHaveProperty("apiKey");
  });

  it("rejects stale direct-vendor provider types", () => {
    expect(() =>
      createModelProvider({
        ...defaultProviderConfig,
        providerType: "openai",
        baseUrl: "https://api.openai.com/v1",
        apiKey: "stale-secret"
      } as never)
    ).toThrow("Direct AI provider credentials are not supported in the client.");
  });

  it("never attaches a stale credential to a self-hosted AI request", async () => {
    fetchMock.mockResolvedValue(
      response(200, {
        taskId: "task-1",
        confidence: 1,
        data: { message: "ok", suggestedActions: [], confidence: 1 },
        clarifyingQuestions: [],
        provenance: ["hosted"]
      })
    );
    const provider = new LocalHttpProvider({
      ...defaultProviderConfig,
      providerType: "hosted",
      apiKey: "stale-secret"
    } as never);

    await provider.chat({ message: "hello" });

    const headers = fetchMock.mock.calls[0]?.[1]?.headers as Record<string, string>;
    expect(headers.Authorization).toBeUndefined();
    expect(JSON.stringify(fetchMock.mock.calls[0])).not.toContain("stale-secret");
  });

  it("blocks direct USDA credentials before any network request", async () => {
    await expect(
      usdaSource.search({
        query: "chicken",
        limit: 10,
        settings: { enabled: true, apiKey: "stale-secret" } as never
      })
    ).rejects.toThrow("USDA search is managed by the OpenBowl server.");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("requires a server proxy for FatSecret and ignores stale credentials", async () => {
    await expect(
      fatSecretSource.search({
        query: "chicken",
        limit: 10,
        settings: { enabled: true, clientId: "stale-id", clientSecret: "stale-secret" } as never
      })
    ).rejects.toThrow("FatSecret requires a server proxy URL.");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("bundled food development boundary", () => {
  it("hides bundled foods and prevents their local Add path in production", async () => {
    const runtime = globalThis as typeof globalThis & { __DEV__: boolean };
    const previous = runtime.__DEV__;
    runtime.__DEV__ = false;
    const addMeal = jest.fn();
    useAppStore.setState({ addMeal, cachedFoods: {} });

    try {
      expect(searchFoods("chicken")).toEqual([]);

      const screen = renderWithQueryClient(
        React.createElement(FoodDetailScreen, {
          navigation: { goBack: jest.fn(), navigate: jest.fn() } as never,
          route: {
            key: "food-detail-production",
            name: "FoodDetail",
            params: {
              mode: "add",
              date: "2026-09-08",
              mealType: "lunch",
              foodId: "chicken-breast"
            }
          }
        })
      );
      await act(async () => fireEvent.press(screen.getByText(/^Add to lunch/)));

      expect(addMeal).not.toHaveBeenCalled();
    } finally {
      runtime.__DEV__ = previous;
    }
  });
});
