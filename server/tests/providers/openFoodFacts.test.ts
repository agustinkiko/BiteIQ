import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { calculateServingNutrition } from "../../src/modules/foods/nutrition.js";
import { createOpenFoodFactsProvider } from "../../src/providers/nutrition/openFoodFacts.js";

const oatDrink = readFileSync(new URL("../fixtures/off-oat-drink.json", import.meta.url), "utf8");
const spread = readFileSync(new URL("../fixtures/off-spread.json", import.meta.url), "utf8");

function fakeFetch(status: number, body: string) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(body, { status, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

describe("Open Food Facts barcode lookup", () => {
  it("names OpenBowl in the User-Agent and sends nothing about the person", async () => {
    const { fetchImpl, calls } = fakeFetch(200, oatDrink);
    const provider = createOpenFoodFactsProvider({ baseUrl: "https://off.example.test/", fetch: fetchImpl });

    await provider.lookupBarcode("7394376616228");

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toMatch(/^https:\/\/off\.example\.test\/api\/v2\/product\/7394376616228\.json\?fields=/u);
    expect(calls[0]?.init.headers).toEqual({
      accept: "application/json",
      "user-agent": "OpenBowl/0.1 (self-hosted)",
    });
  });

  it("stores a drink per 100 ml, with sodium in mg", async () => {
    const provider = createOpenFoodFactsProvider({ fetch: fakeFetch(200, oatDrink).fetchImpl });
    const food = await provider.lookupBarcode("7394376616228");

    expect(food).toMatchObject({
      provider: "openfoodfacts",
      externalId: "7394376616228",
      foodType: "branded",
      name: "The original oat-ly barista edition oat drink",
      brand: "Oatly",
      verificationState: "community",
      basisUnit: "ml",
      calories: "61.000000",
      nutrients: {
        protein: { amount: "1.100000", unit: "g" },
        carbohydrate: { amount: "7.100000", unit: "g" },
        fat: { amount: "3.000000", unit: "g" },
        fiber: { amount: "0.800000", unit: "g" },
        sugar: { amount: "3.400000", unit: "g" },
        saturated_fat: { amount: "0.300000", unit: "g" },
        sodium: { amount: "39.000000", unit: "mg" },
      },
    });
    expect(food?.attribution).toContain("ODbL");
    // Its label serving is 100 ml, the same as the basis, so it is listed once.
    expect(food?.servings.map((serving) => serving.name)).toEqual(["100 ml"]);
    const glass = calculateServingNutrition(food!, food!.servings[0]!, "2.5");
    expect(glass.calories).toBe("152.500000");
    expect(glass.consumedMilliliters).toBe("250.0000");
  });

  it("stores a spread per 100 g", async () => {
    const provider = createOpenFoodFactsProvider({ fetch: fakeFetch(200, spread).fetchImpl });
    const food = await provider.lookupBarcode("3017620422003");
    expect(food).toMatchObject({ name: "Nutella", brand: "Ferrero", basisUnit: "g", calories: "539.000000" });
  });

  it.each([
    ["an unknown product (404)", 404, '{"status":0}'],
    ["an unknown product (status 0)", 200, '{"status":0,"status_verbose":"product not found"}'],
    ["a product with no calories", 200, '{"status":1,"product":{"product_name":"Mystery","nutriments":{}}}'],
  ])("returns null for %s", async (_label, status, body) => {
    const provider = createOpenFoodFactsProvider({ fetch: fakeFetch(status, body).fetchImpl });
    await expect(provider.lookupBarcode("1234567890123")).resolves.toBeNull();
  });

  it("does not call the API for something that is not a barcode", async () => {
    const { fetchImpl, calls } = fakeFetch(200, oatDrink);
    const provider = createOpenFoodFactsProvider({ fetch: fetchImpl });
    await expect(provider.lookupBarcode("12ab")).resolves.toBeNull();
    expect(calls).toHaveLength(0);
  });

  it("fails loudly when the API is down", async () => {
    const provider = createOpenFoodFactsProvider({ fetch: fakeFetch(503, "{}").fetchImpl });
    await expect(provider.lookupBarcode("7394376616228")).rejects.toThrow("OPEN_FOOD_FACTS_UNAVAILABLE");
  });
});
