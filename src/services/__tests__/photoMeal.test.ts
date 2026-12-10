import { mapCanonicalFood } from "@/repositories/foodRepository";
import { CheckItem, changedPortions, mealTotals, servingForGrams } from "@/services/photoMeal";
import { BROCCOLI, CHICKEN, RICE, canonicalFood } from "@/test-support/photoKit";

function item(food: ReturnType<typeof mapCanonicalFood> | null, grams: number, low: number, high: number, extra: Partial<CheckItem> = {}): CheckItem {
  return { key: `key-${grams}`, name: food?.name ?? "Mystery", aiGrams: grams, lowGrams: low, highGrams: high, grams, food, alternatives: [], fixed: false, ...extra };
}

const chicken = mapCanonicalFood(CHICKEN);
const rice = mapCanonicalFood(RICE);
const broccoli = mapCanonicalFood(BROCCOLI);

describe("the meal on Check it", () => {
  it("adds calories from the food database at the guessed grams, plus the fat", () => {
    // 150 g at 180 kcal/100 g = 270, 180 g at 130 = 234, 90 g at 35 = 31.5. Half a tablespoon of oil is 60.
    const totals = mealTotals([item(chicken, 150, 120, 180), item(rice, 180, 150, 220), item(broccoli, 90, 70, 110)], 60, 6.75);

    expect(totals.calories).toBeCloseTo(270 + 234 + 31.5 + 60, 5);
    // Low: 120 g, 150 g and 70 g. High: 180 g, 220 g and 110 g. The fat is in both.
    expect(totals.low).toBeCloseTo(216 + 195 + 24.5 + 60, 5);
    expect(totals.high).toBeCloseTo(324 + 286 + 38.5 + 60, 5);
    expect(totals.proteinGrams).toBeCloseTo(36 + 4.86 + 2.16, 5);
    expect(totals.fatGrams).toBeCloseTo(13.5 + 0.54 + 0.36 + 6.75, 5);
  });

  it("has no range for an amount the person set, and skips a food not in the database", () => {
    const totals = mealTotals([item(rice, 200, 150, 220, { fixed: true }), item(null, 100, 50, 150)]);

    expect(totals).toMatchObject({ calories: 260, low: 260, high: 260 });
  });
});

describe("logging a weight", () => {
  it("counts in the food's 100 g serving, so the diary shows the grams", () => {
    expect(servingForGrams(rice, 180)).toEqual({ servingId: `${RICE.id}-100g`, quantity: 1.8 });
  });

  it("uses another serving's weight when the food has no gram serving", () => {
    const cupOnly = mapCanonicalFood(canonicalFood("cup-only", "Rice", { calories: 130, protein: 2.7, carbohydrate: 28, fat: 0.3 }, {
      servings: [{ id: "cup", name: "1 cup", quantity: "1", unit: "serving", gramWeight: "158", milliliterVolume: null, isDefault: true, source: "usda", sourceServingId: null }]
    }));

    expect(servingForGrams(cupOnly, 158)).toEqual({ servingId: "cup", quantity: 1 });
    expect(servingForGrams(cupOnly, 180)).toEqual({ servingId: "cup", quantity: 1.1392 });
  });
});

describe("usual portions", () => {
  it("remembers an amount changed by 10% or more, and nothing smaller", () => {
    const items = [
      item(rice, 180, 150, 220, { aiGrams: 160 }),
      item(chicken, 150, 120, 180, { aiGrams: 140 }),
      item(broccoli, 99, 70, 110, { aiGrams: 90 }),
      item(null, 300, 200, 400, { aiGrams: 100 })
    ];

    // 180 vs 160 is 12.5%. 150 vs 140 is 7%. 99 vs 90 is exactly 10%. An unmatched item has no food to remember.
    expect(changedPortions(items).map((changed) => changed.food?.name)).toEqual([rice.name, broccoli.name]);
  });
});
