import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import { useDayLog } from "@/hooks/useDayLog";
import { RecipeDetail, householdRepository } from "@/repositories/householdRepository";
import { RecipePortionScreen } from "@/screens/RecipePortionScreen";
import { emptyNutrition } from "@/services/nutritionMath";
import { Meal } from "@/types/domain";

jest.mock("@/hooks/useDayLog", () => ({ useDayLog: jest.fn() }));
jest.mock("@/auth/authClient", () => ({
  authClient: { useSession: () => ({ data: { user: { id: "portion-test-user" } } }) }
}));
jest.mock("@/repositories/householdRepository", () => ({
  householdRepository: { get: jest.fn(), recipe: jest.fn() }
}));

// 1,200 g in 4 servings, 1,800 kcal: a serving is 300 g and 450 kcal.
const adobo: RecipeDetail = {
  id: "recipe-adobo",
  name: "Chicken adobo",
  author: { userId: "mia", name: "Mia", isYou: false },
  shared: true,
  servings: "4",
  totalGrams: "1200",
  calorieTotal: "1800",
  nutrientTotals: { protein: { amount: "120", unit: "g" } as never },
  ingredientCount: 0,
  createdAt: "2026-09-01T00:00:00.000Z",
  ingredients: []
};

const createRecipePortion = jest.fn();
const updatePortion = jest.fn();
const deleteEntry = jest.fn();

function potMeal(): Meal {
  return {
    id: "meal-dinner",
    title: "dinner",
    mealType: "dinner",
    capturedWith: "pot",
    capturedAt: "2026-09-08T18:00:00.000Z",
    entries: [{
      id: "entry-pot",
      userEdited: false,
      foodItem: {
        id: "food-pot",
        name: "Chicken adobo",
        servingSize: "1 g",
        quantity: 200,
        grams: 200,
        potId: "pot-1",
        recipeId: "recipe-adobo",
        nutrition: { ...emptyNutrition(), calories: 300, proteinGrams: 20 }
      }
    }]
  } as Meal;
}

function renderPortion(params: Record<string, string>, meals: Meal[] = []) {
  jest.mocked(useDayLog).mockReturnValue({
    log: { date: "2026-09-08", meals, waterMl: 0, exercises: [] },
    isLoading: false,
    createRecipePortion,
    updatePortion,
    deleteEntry
  } as unknown as ReturnType<typeof useDayLog>);
  const navigation = { navigate: jest.fn(), goBack: jest.fn() };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <QueryClientProvider client={client}>
      <RecipePortionScreen
        navigation={navigation as never}
        route={{ key: "portion", name: "RecipePortion", params: { date: "2026-09-08", mealType: "dinner", ...params } } as never}
      />
    </QueryClientProvider>
  );
  return navigation;
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(householdRepository.get).mockResolvedValue(null);
  jest.mocked(householdRepository.recipe).mockResolvedValue(adobo);
  createRecipePortion.mockResolvedValue({ queued: false, day: {} });
  updatePortion.mockResolvedValue({});
  deleteEntry.mockResolvedValue({});
});

it("logs a recipe portion by servings and sends it in grams", async () => {
  const navigation = renderPortion({ recipeId: "recipe-adobo" });

  expect(await screen.findByText("Shared recipe · by Mia")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Add to dinner · 450 kcal" })).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText("Amount"), "1.5");
  expect(screen.getByText("One serving is 300 g. This is 450 g.")).toBeTruthy();

  fireEvent.press(screen.getByRole("button", { name: "Add to dinner · 675 kcal" }));

  await waitFor(() => expect(navigation.navigate).toHaveBeenCalledWith("MainTabs"));
  expect(createRecipePortion).toHaveBeenCalledWith(
    expect.objectContaining({ recipeId: "recipe-adobo", grams: 450, mealType: "dinner", clientId: expect.any(String) }),
    expect.objectContaining({ name: "Chicken adobo", calories: 675, proteinGrams: 45 })
  );
});

it("switches the amount between servings and grams", async () => {
  renderPortion({ recipeId: "recipe-adobo" });
  await screen.findByText("Shared recipe · by Mia");

  fireEvent.press(screen.getByRole("button", { name: "g" }));
  expect(screen.getByDisplayValue("300")).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText("Amount"), "150");
  expect(screen.getByRole("button", { name: "Add to dinner · 225 kcal" })).toBeTruthy();
});

it("edits a pot share in grams from its own snapshot and moves it to another meal", async () => {
  const navigation = renderPortion({ mealId: "meal-dinner", entryId: "entry-pot", recipeId: "recipe-adobo" }, [potMeal()]);

  expect(await screen.findByDisplayValue("200")).toBeTruthy();
  expect(screen.getByText("Shared pot")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "servings" })).toBeNull();
  fireEvent.changeText(screen.getByLabelText("Amount"), "300");
  expect(screen.getByText("450")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "Lunch" }));
  fireEvent.press(screen.getByRole("button", { name: "Save changes" }));

  await waitFor(() => expect(updatePortion).toHaveBeenCalledWith("entry-pot", { grams: 300, mealType: "lunch" }));
  expect(navigation.goBack).toHaveBeenCalled();
});

it("deletes a pot share only after a confirmation that says the grams go back", async () => {
  renderPortion({ mealId: "meal-dinner", entryId: "entry-pot" }, [potMeal()]);

  fireEvent.press(await screen.findByRole("button", { name: "Delete entry" }));
  expect(deleteEntry).not.toHaveBeenCalled();
  expect(screen.getByText("Remove Chicken adobo from your diary? The grams go back to the pot.")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "Confirm delete" }));

  await waitFor(() => expect(deleteEntry).toHaveBeenCalledWith("entry-pot"));
});

it("says so when the recipe is gone from the kitchen", async () => {
  jest.mocked(householdRepository.recipe).mockResolvedValue(null);
  renderPortion({ recipeId: "recipe-gone" });
  expect(await screen.findByText("This recipe is not in your kitchen any more.")).toBeTruthy();
});
