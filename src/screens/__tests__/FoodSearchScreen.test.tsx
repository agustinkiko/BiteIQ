import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import { createFeatureFlags, featureFlags } from "@/config/features";
import { useDayLog } from "@/hooks/useDayLog";
import { FoodPortion, foodRepository } from "@/repositories/foodRepository";
import { Recipe, householdRepository } from "@/repositories/householdRepository";
import { FoodSearchScreen } from "@/screens/FoodSearchScreen";
import { DatabaseFood, MealType } from "@/types/domain";

jest.mock("@/hooks/useDayLog", () => ({ useDayLog: jest.fn() }));
jest.mock("@/auth/authClient", () => ({
  authClient: { useSession: () => ({ data: { user: { id: "search-test-user" } } }) }
}));
jest.mock("@/repositories/householdRepository", () => ({
  householdRepository: { recipes: jest.fn() }
}));
jest.mock("@/repositories/foodRepository", () => ({
  foodRepository: { usual: jest.fn(), search: jest.fn() }
}));

const chicken: DatabaseFood = {
  id: "food-chicken",
  name: "Chicken breast, grilled",
  category: "protein",
  source: "usda",
  dataQuality: "verified_authoritative",
  per100g: { calories: 165, proteinGrams: 31, carbGrams: 0, fatGrams: 3.6 },
  servings: [
    { id: "serving-breast", label: "1 breast", grams: 172, isDefault: true },
    { id: "serving-100g", label: "100 g", grams: 100 }
  ]
};
const broccoli: DatabaseFood = {
  id: "food-broccoli",
  name: "Broccoli, steamed",
  category: "vegetable",
  source: "usda",
  dataQuality: "verified_authoritative",
  per100g: { calories: 35, proteinGrams: 2.4, carbGrams: 7.2, fatGrams: 0.4 },
  servings: [{ id: "broccoli-100g", label: "100 g", grams: 100, isDefault: true }]
};

// 1.5 × the 100 g serving: the person's usual 150 g.
const usualChicken: FoodPortion = { food: chicken, servingId: "serving-100g", servingLabel: "100 g", quantity: 1.5, calories: 247.5, grams: 150 };
const recentBroccoli: FoodPortion = { food: broccoli, servingId: "broccoli-100g", servingLabel: "100 g", quantity: 1, calories: 35, grams: 100 };

const createEntry = jest.fn();

function renderSearch(mealType: MealType = "dinner") {
  const navigation = { navigate: jest.fn(), goBack: jest.fn() };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <QueryClientProvider client={client}>
      <FoodSearchScreen
        navigation={navigation as never}
        route={{ key: "food-search", name: "FoodSearch", params: { date: "2026-09-08", mealType } } as never}
      />
    </QueryClientProvider>
  );
  return navigation;
}

beforeEach(() => {
  jest.clearAllMocks();
  Object.assign(featureFlags, createFeatureFlags("production"));
  jest.mocked(useDayLog).mockReturnValue({ createEntry } as unknown as ReturnType<typeof useDayLog>);
  jest.mocked(foodRepository.usual).mockResolvedValue({ usual: [usualChicken], recent: [recentBroccoli] });
  jest.mocked(foodRepository.search).mockResolvedValue({ foods: [], warnings: [] });
  createEntry.mockResolvedValue({ queued: false, day: {} });
  jest.mocked(householdRepository.recipes).mockResolvedValue([]);
});

afterEach(() => {
  Object.assign(featureFlags, createFeatureFlags(process.env.NODE_ENV));
});

it("lists the usual foods for this meal with the amount last logged", async () => {
  renderSearch("dinner");

  expect(screen.getByText("Add to dinner")).toBeTruthy();
  expect(await screen.findByText("Chicken breast, grilled")).toBeTruthy();
  expect(foodRepository.usual).toHaveBeenCalledWith("dinner", expect.any(AbortSignal));
  expect(screen.getByText("Your usual dinners")).toBeTruthy();
  expect(screen.getByText("150 g · 248 kcal")).toBeTruthy();
  expect(screen.getByText("Recent")).toBeTruthy();
  expect(screen.getByText("100 g · 35 kcal")).toBeTruthy();
});

it("names the meal the way a sentence reads it", async () => {
  renderSearch("snack");
  expect(screen.getByText("Add to snacks")).toBeTruthy();
  expect(await screen.findByText("Your usual snacks")).toBeTruthy();
});

it("logs the usual portion with one tap on + and says so", async () => {
  const navigation = renderSearch();

  fireEvent.press(await screen.findByLabelText("Add Chicken breast, grilled, 150 g · 248 kcal, to dinner"));

  expect(await screen.findByText("Added Chicken breast, grilled to dinner.")).toBeTruthy();
  expect(createEntry).toHaveBeenCalledTimes(1);
  expect(createEntry).toHaveBeenCalledWith(
    expect.objectContaining({ foodId: "food-chicken", servingId: "serving-100g", quantity: 1.5, mealType: "dinner" }),
    expect.objectContaining({ name: "Chicken breast, grilled", detail: "150 g", calories: 247.5 })
  );
  expect(navigation.navigate).not.toHaveBeenCalled();
});

it("says a food added offline is saved on the phone", async () => {
  createEntry.mockResolvedValue({ queued: true });
  renderSearch();

  fireEvent.press(await screen.findByLabelText(/^Add Chicken breast, grilled/));

  expect(await screen.findByText("Chicken breast, grilled is saved on this phone. It syncs when you're back online.")).toBeTruthy();
});

it("retries a failed add with the same id, and a later add with a new one", async () => {
  createEntry.mockRejectedValueOnce(new Error("The server did not answer."));
  renderSearch();
  const add = await screen.findByLabelText(/^Add Chicken breast, grilled/);

  fireEvent.press(add);
  expect(await screen.findByText("The server did not answer.")).toBeTruthy();
  fireEvent.press(add);
  await screen.findByText("Added Chicken breast, grilled to dinner.");
  fireEvent.press(add);
  await waitFor(() => expect(createEntry).toHaveBeenCalledTimes(3));

  const ids = createEntry.mock.calls.map(([selection]) => selection.clientId);
  expect(ids[0]).toEqual(expect.any(String));
  expect(ids[1]).toBe(ids[0]);
  expect(ids[2]).not.toBe(ids[0]);
});

it("opens the portion screen at the usual amount when the name is tapped", async () => {
  const navigation = renderSearch();

  fireEvent.press(await screen.findByLabelText("Chicken breast, grilled, 150 g · 248 kcal"));

  expect(navigation.navigate).toHaveBeenCalledWith("FoodDetail", {
    mode: "add",
    date: "2026-09-08",
    mealType: "dinner",
    foodId: "food-chicken",
    servingId: "serving-100g",
    quantity: 1.5
  });
  expect(createEntry).not.toHaveBeenCalled();
});

it("sends one search for the text the person stopped on and opens a result", async () => {
  jest.mocked(foodRepository.search).mockResolvedValue({ foods: [broccoli], warnings: [] });
  const navigation = renderSearch();
  const input = screen.getByLabelText("Search foods");

  fireEvent.changeText(input, "br");
  fireEvent.changeText(input, "broc");
  fireEvent.changeText(input, " broccoli ");

  fireEvent.press(await screen.findByLabelText("Broccoli, steamed, 100 g · 35 kcal"));
  expect(foodRepository.search).toHaveBeenCalledTimes(1);
  expect(foodRepository.search).toHaveBeenCalledWith("broccoli", expect.any(AbortSignal));
  expect(navigation.navigate).toHaveBeenCalledWith("FoodDetail", {
    mode: "add",
    date: "2026-09-08",
    mealType: "dinner",
    foodId: "food-broccoli"
  });
});

it("offers quick add with the typed name when nothing matches", async () => {
  const navigation = renderSearch();

  fireEvent.changeText(screen.getByLabelText("Search foods"), "kwek kwek");

  expect(await screen.findByText("No match for “kwek kwek”")).toBeTruthy();
  fireEvent.press(screen.getByLabelText("Quick add calories"));
  expect(navigation.navigate).toHaveBeenCalledWith("QuickAdd", { date: "2026-09-08", mealType: "dinner", name: "kwek kwek" });
});

it("keeps the usual foods usable when search is down, and can try again", async () => {
  jest.mocked(foodRepository.search)
    .mockRejectedValueOnce(new Error("database host 10.0.0.8 timed out"))
    .mockResolvedValueOnce({ foods: [broccoli], warnings: [] });
  renderSearch();
  await screen.findByText("Chicken breast, grilled");

  fireEvent.changeText(screen.getByLabelText("Search foods"), "broccoli");

  expect(await screen.findByText("Food search is taking a break")).toBeTruthy();
  expect(screen.queryByText(/10\.0\.0\.8/)).toBeNull();
  expect(screen.queryByText(/^No match/)).toBeNull();
  expect(screen.getByText("Still available · your usual dinners")).toBeTruthy();
  fireEvent.press(screen.getByLabelText(/^Add Chicken breast, grilled/));
  await waitFor(() => expect(createEntry).toHaveBeenCalledTimes(1));

  fireEvent.press(screen.getByText("Try search again"));
  expect(await screen.findByText("Broccoli, steamed")).toBeTruthy();
  expect(screen.queryByText("Food search is taking a break")).toBeNull();
});

it("shows saved matches when the food database gives a warning", async () => {
  jest.mocked(foodRepository.search).mockResolvedValue({
    foods: [broccoli],
    warnings: [{ code: "NUTRITION_PROVIDER_UNAVAILABLE", provider: "usda", message: "The nutrition database is unavailable." }]
  });
  renderSearch();

  fireEvent.changeText(screen.getByLabelText("Search foods"), "broccoli");

  expect(await screen.findByText("Food search is taking a break")).toBeTruthy();
  expect(screen.getByText("Saved foods that match")).toBeTruthy();
  expect(screen.getByText("Broccoli, steamed")).toBeTruthy();
});

it("shows Quick add, Recipes and Barcode, and no chip for a feature that is not built", async () => {
  const navigation = renderSearch();
  await screen.findByText("Chicken breast, grilled");

  expect(screen.queryByText("Photo")).toBeNull();
  fireEvent.press(screen.getByLabelText("Quick add"));
  expect(navigation.navigate).toHaveBeenCalledWith("QuickAdd", { date: "2026-09-08", mealType: "dinner" });
  fireEvent.press(screen.getByLabelText("Barcode"));
  expect(navigation.navigate).toHaveBeenCalledWith("Barcode", { date: "2026-09-08", mealType: "dinner" });
  fireEvent.press(screen.getByLabelText("Recipes"));
  expect(navigation.navigate).toHaveBeenCalledWith("Recipes", { mode: "log", date: "2026-09-08", mealType: "dinner" });
});

it("explains the usual list to a person with no history", async () => {
  jest.mocked(foodRepository.usual).mockResolvedValue({ usual: [], recent: [] });
  renderSearch("lunch");

  expect(await screen.findByText("Search for what you ate")).toBeTruthy();
  expect(screen.getByText("After a few days, your usual lunches show here. One tap on + logs your normal portion.")).toBeTruthy();
  expect(screen.queryByText("Your usual lunches")).toBeNull();
});

const adobo: Recipe = {
  id: "recipe-adobo",
  name: "Chicken adobo",
  author: { userId: "mia", name: "Mia", isYou: false },
  shared: true,
  servings: "4",
  totalGrams: "1200",
  calorieTotal: "1800",
  nutrientTotals: {},
  ingredientCount: 3,
  createdAt: "2026-09-01T00:00:00.000Z"
};

it("finds the kitchen's recipes by name next to the food database and opens one", async () => {
  jest.mocked(householdRepository.recipes).mockResolvedValue([adobo]);
  const navigation = renderSearch();
  await screen.findByText("Chicken breast, grilled");

  fireEvent.changeText(screen.getByLabelText("Search foods"), "adobo");

  expect(await screen.findByText("Your kitchen's recipes")).toBeTruthy();
  expect(screen.getByText("450 kcal a serving")).toBeTruthy();
  expect(screen.getByText("Shared recipe")).toBeTruthy();
  expect(screen.queryByLabelText("Create it as a recipe")).toBeNull();
  fireEvent.press(screen.getByLabelText("Chicken adobo, recipe"));
  expect(navigation.navigate).toHaveBeenCalledWith("RecipePortion", { recipeId: "recipe-adobo", date: "2026-09-08", mealType: "dinner" });
});

it("opens the kitchen's recipe list from the Recipes chip", async () => {
  const navigation = renderSearch("lunch");
  fireEvent.press(screen.getByText("Recipes"));
  expect(navigation.navigate).toHaveBeenCalledWith("Recipes", { mode: "log", date: "2026-09-08", mealType: "lunch" });
});

it("offers to create a dish nobody has as a recipe", async () => {
  const navigation = renderSearch();

  fireEvent.changeText(screen.getByLabelText("Search foods"), "lola's sinigang");

  expect(await screen.findByText("It's not in the food database or your kitchen's recipes yet.")).toBeTruthy();
  fireEvent.press(screen.getByLabelText("Create it as a recipe"));
  expect(navigation.navigate).toHaveBeenCalledWith("NewRecipe", { name: "lola's sinigang", date: "2026-09-08", mealType: "dinner" });
});
