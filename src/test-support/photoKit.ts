import { CanonicalFood } from "@/repositories/foodRepository";

/** One request the app sent, as the server would see it. */
export type SentRequest = { method: string; path: string; body: unknown };

type Reply = { status: number; body: unknown } | Error;
type Route = (request: SentRequest) => Reply | Promise<Reply>;

/**
 * Replaces fetch with a small fake OpenBowl API. Each route is "METHOD /path"
 * under /api. Every request is recorded so a test can assert what the server
 * received.
 */
export function fakeApi(routes: Record<string, Route>) {
  const sent: SentRequest[] = [];
  const fetchMock = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const path = url.pathname.replace(/^\/api/, "") + url.search;
    const method = (init?.method ?? "GET").toUpperCase();
    const request: SentRequest = { method, path, body: init?.body ? JSON.parse(String(init.body)) : undefined };
    sent.push(request);
    const route = routes[`${method} ${path}`] ?? routes[`${method} ${url.pathname.replace(/^\/api/, "")}`];
    if (!route) return reply({ status: 404, body: { error: { code: "API_ERROR", message: `No fake route for ${method} ${path}` } } });
    const answer = await route(request);
    if (answer instanceof Error) throw answer;
    return reply(answer);
  });
  global.fetch = fetchMock as unknown as typeof fetch;
  return { sent, fetchMock, to: (method: string, path: string) => sent.filter((item) => item.method === method && item.path === path) };
}

export function ok(body: unknown): Reply {
  return { status: 200, body };
}

export function apiError(status: number, code: string, message: string): Reply {
  return { status, body: { error: { code, message } } };
}

function reply({ status, body }: { status: number; body: unknown }) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

/** A food per 100 g, shaped as the server sends it. */
export function canonicalFood(
  id: string,
  name: string,
  per100: { calories: number; protein: number; carbohydrate: number; fat: number },
  options: { provider?: string; servings?: CanonicalFood["servings"]; basisUnit?: "g" | "ml" } = {}
): CanonicalFood {
  const provider = options.provider ?? "usda";
  const unit = options.basisUnit ?? "g";
  return {
    id,
    name,
    brand: null,
    category: null,
    preparationState: null,
    dataQuality: provider === "usda" ? "verified_authoritative" : "community",
    verified: provider === "usda",
    source: {
      provider,
      externalId: id,
      datasetType: null,
      providerUpdatedAt: null,
      importedAt: "2026-12-01T00:00:00.000Z",
      verificationState: provider === "usda" ? "verified_authoritative" : "community",
      attribution: provider === "openfoodfacts" ? "Open Food Facts, ODbL" : null,
      licenseCategory: null
    },
    calories: String(per100.calories),
    nutrients: {
      protein: { amount: String(per100.protein), unit: "g" },
      carbohydrate: { amount: String(per100.carbohydrate), unit: "g" },
      fat: { amount: String(per100.fat), unit: "g" }
    },
    basisQuantity: "100",
    basisUnit: unit,
    servings: options.servings ?? [
      {
        id: `${id}-100${unit}`,
        name: `100 ${unit}`,
        quantity: "100",
        unit,
        gramWeight: unit === "g" ? "100" : null,
        milliliterVolume: unit === "ml" ? "100" : null,
        isDefault: true,
        source: provider,
        sourceServingId: null
      }
    ]
  };
}

/** Jo's lunch from Penpot P4: chicken thigh 150 g, white rice 180 g, broccoli 90 g. */
export const CHICKEN = canonicalFood("aaaaaaaa-0000-4000-8000-000000000001", "Chicken thigh, grilled", { calories: 180, protein: 24, carbohydrate: 0, fat: 9 });
export const RICE = canonicalFood("aaaaaaaa-0000-4000-8000-000000000002", "White rice, cooked", { calories: 130, protein: 2.7, carbohydrate: 28, fat: 0.3 });
export const BROCCOLI = canonicalFood("aaaaaaaa-0000-4000-8000-000000000003", "Broccoli, steamed", { calories: 35, protein: 2.4, carbohydrate: 7, fat: 0.4 });
export const CHICKEN_BREAST = canonicalFood("aaaaaaaa-0000-4000-8000-000000000004", "Chicken breast, grilled", { calories: 165, protein: 31, carbohydrate: 0, fat: 3.6 });
/** One tablespoon of olive oil is 13.5 g: 119 kcal. */
export const OLIVE_OIL = canonicalFood("aaaaaaaa-0000-4000-8000-000000000005", "Oil, olive", { calories: 884, protein: 0, carbohydrate: 0, fat: 100 }, {
  servings: [
    { id: "oil-tbsp", name: "1 tbsp", quantity: "1", unit: "serving", gramWeight: "13.5", milliliterVolume: null, isDefault: true, source: "usda", sourceServingId: null }
  ]
});

export const PHOTO_ID = "bbbbbbbb-0000-4000-8000-000000000001";

function portion(food: CanonicalFood, grams: number) {
  return {
    food,
    servingId: food.servings[0].id,
    servingName: food.servings[0].name,
    quantity: String(grams / 100),
    calories: String((Number(food.calories) * grams) / 100),
    consumedGrams: String(grams),
    consumedMilliliters: null
  };
}

export function photoItem(name: string, food: CanonicalFood | null, grams: number, low: number, high: number, alternatives: CanonicalFood[] = []) {
  return {
    name,
    grams,
    lowGrams: low,
    highGrams: high,
    confidence: 0.82,
    match: food ? portion(food, grams) : null,
    alternatives: food ? [food, ...alternatives] : alternatives
  };
}

/** The server's answer for the P4 plate. */
export const PLATE_READING = {
  kind: "meal",
  photoId: PHOTO_ID,
  status: "ready",
  reason: null,
  cookingFat: "likely",
  items: [
    photoItem("Chicken thigh", CHICKEN, 150, 120, 180, [CHICKEN_BREAST]),
    photoItem("White rice", RICE, 180, 150, 220),
    photoItem("Broccoli", BROCCOLI, 90, 70, 110)
  ]
};

export const COOKING_FATS = {
  fats: [
    {
      key: "olive_oil_tbsp",
      label: "1 tbsp oil",
      detail: "1 tbsp olive oil",
      food: OLIVE_OIL,
      servingId: "oil-tbsp",
      servingName: "1 tbsp",
      quantity: "1",
      calories: "119.34",
      consumedGrams: "13.5",
      consumedMilliliters: null
    }
  ],
  warnings: []
};
