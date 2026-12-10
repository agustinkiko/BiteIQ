import { formatAmount, formatNumber, mealPlural, mealWord } from "@/services/amounts";

describe("formatAmount", () => {
  it.each([
    [1, "1 cup", "1 cup"],
    [1.5, "100 g", "150 g"],
    [0.35, "100 ml", "35 ml"],
    [2, "1 breast", "2 × 1 breast"],
    [1.3333, "150 g", "200 g"],
    [0.5, "1 cup", "0.5 × 1 cup"]
  ])("reads %p of %p as %p", (quantity, serving, expected) => {
    expect(formatAmount(quantity, serving)).toBe(expected);
  });
});

it("keeps at most two decimals and no trailing zeros", () => {
  expect(formatNumber(150)).toBe("150");
  expect(formatNumber(1.5)).toBe("1.5");
  expect(formatNumber(0.3449)).toBe("0.34");
});

it("names a meal inside a sentence and in the plural", () => {
  expect(mealWord("dinner")).toBe("dinner");
  expect(mealWord("snack")).toBe("snacks");
  expect(mealPlural("lunch")).toBe("lunches");
  expect(mealPlural("breakfast")).toBe("breakfasts");
  expect(mealPlural("snack")).toBe("snacks");
});
