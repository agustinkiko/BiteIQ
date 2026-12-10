import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import { foodRepository } from "@/repositories/foodRepository";
import { RecipeDetail, householdRepository } from "@/repositories/householdRepository";
import { NewRecipeScreen } from "@/screens/NewRecipeScreen";
import { DatabaseFood } from "@/types/domain";

jest.mock("@/auth/authClient", () => ({
  authClient: { useSession: () => ({ data: { user: { id: "recipe-test-user" } } }) }
}));
jest.mock("@/repositories/householdRepository", () => ({
  householdRepository: { get: jest.fn(), createRecipe: jest.fn(), recipes: jest.fn() }
}));
jest.mock("@/repositories/foodRepository", () => ({
  foodRepository: { search: jest.fn() }
}));

const chicken: DatabaseFood = {
  id: "food-chicken",
  name: "Chicken thigh",
  category: "protein",
  source: "usda",
  dataQuality: "verified_authoritative",
  per100g: { calories: 200, proteinGrams: 25, carbGrams: 0, fatGrams: 10 },
  servings: [{ id: "chicken-100g", label: "100 g", grams: 100, isDefault: true }]
};

const saved: RecipeDetail = {
  id: "recipe-new",
  name: "Grandma's adobo",
  author: { userId: "recipe-test-user", name: "Jo", isYou: true },
  shared: true,
  servings: "4",
  totalGrams: "1100",
  calorieTotal: "1600",
  nutrientTotals: {},
  ingredientCount: 1,
  createdAt: "2026-09-01T00:00:00.000Z",
  ingredients: []
};

function renderNew(params?: Record<string, string>) {
  const navigation = { navigate: jest.fn(), goBack: jest.fn(), replace: jest.fn() };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <QueryClientProvider client={client}>
      <NewRecipeScreen navigation={navigation as never} route={{ key: "new", name: "NewRecipe", params } as never} />
    </QueryClientProvider>
  );
  return navigation;
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(householdRepository.get).mockResolvedValue({
    id: "kitchen-1",
    name: "Our kitchen",
    role: "owner",
    members: [
      { userId: "recipe-test-user", name: "Jo", role: "owner", joinedAt: "2026-09-01T00:00:00.000Z", isYou: true },
      { userId: "mia", name: "Mia", role: "member", joinedAt: "2026-09-02T00:00:00.000Z", isYou: false }
    ],
    recipeCount: 0,
    openPotCount: 0
  });
  jest.mocked(foodRepository.search).mockResolvedValue({ foods: [chicken], warnings: [] });
  jest.mocked(householdRepository.createRecipe).mockResolvedValue(saved);
});

async function addChicken(grams: string) {
  fireEvent.changeText(screen.getByLabelText("Search ingredients"), "chicken");
  fireEvent.press(await screen.findByLabelText("Chicken thigh"));
  fireEvent.changeText(screen.getByLabelText("Ingredient amount"), grams);
  expect(screen.getByText(`${Math.round(Number(grams) * 2).toLocaleString("en-US")} kcal`)).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "Add ingredient" }));
}

it("builds a recipe from food database ingredients and shares it with the kitchen", async () => {
  const navigation = renderNew({ name: "Grandma's adobo", date: "2026-09-08", mealType: "dinner" });

  expect(screen.getByDisplayValue("Grandma's adobo")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "Next: ingredients" }));
  expect(screen.getByRole("button", { name: "Next: servings & weight" }).props.accessibilityState).toMatchObject({ disabled: true });
  await addChicken("800");
  fireEvent.press(screen.getByRole("button", { name: "Next: servings & weight" }));

  // The weight starts from the raw ingredients; the cook can weigh it cooked instead.
  expect(screen.getByDisplayValue("800")).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText("Total weight"), "1100");
  fireEvent.press(await screen.findByRole("button", { name: "Save & share" }));

  await waitFor(() => expect(householdRepository.createRecipe).toHaveBeenCalledTimes(1));
  expect(householdRepository.createRecipe).toHaveBeenCalledWith({
    clientId: expect.any(String),
    name: "Grandma's adobo",
    servings: 4,
    totalGrams: 1100,
    ingredients: [{ foodId: "food-chicken", servingId: "chicken-100g", quantity: 8 }]
  });
  expect(await screen.findByText("Shared with Our kitchen. Everyone there can log it or cook it as a pot.")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "Log a portion" }));
  expect(navigation.replace).toHaveBeenCalledWith("RecipePortion", { recipeId: "recipe-new", date: "2026-09-08", mealType: "dinner" });
});

it("keeps the steps and sends the same client id when a save fails and is retried", async () => {
  jest.mocked(householdRepository.createRecipe).mockRejectedValueOnce(new Error("The server could not be reached."));
  renderNew({ name: "Soup" });
  fireEvent.press(screen.getByRole("button", { name: "Next: ingredients" }));
  await addChicken("300");
  fireEvent.press(screen.getByRole("button", { name: "Next: servings & weight" }));

  fireEvent.press(await screen.findByRole("button", { name: "Save & share" }));
  expect(await screen.findByText("The server could not be reached.")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "Save & share" }));

  await waitFor(() => expect(householdRepository.createRecipe).toHaveBeenCalledTimes(2));
  const [first, second] = jest.mocked(householdRepository.createRecipe).mock.calls.map(([input]) => input);
  expect(second.clientId).toBe(first.clientId);
});

it("refuses a recipe with no weight", async () => {
  renderNew({ name: "Soup" });
  fireEvent.press(screen.getByRole("button", { name: "Next: ingredients" }));
  await addChicken("300");
  fireEvent.press(screen.getByRole("button", { name: "Next: servings & weight" }));
  fireEvent.changeText(screen.getByLabelText("Total weight"), "0");

  fireEvent.press(await screen.findByRole("button", { name: "Save & share" }));

  expect(screen.getByText("Enter what the whole recipe weighs, in grams.")).toBeTruthy();
  expect(householdRepository.createRecipe).not.toHaveBeenCalled();
});
