import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import { useDayLog } from "@/hooks/useDayLog";
import { CookingFat, foodRepository } from "@/repositories/foodRepository";
import { FoodDetailScreen } from "@/screens/FoodDetailScreen";
import { buildDatabaseMeal } from "@/services/foodEntry";
import { useAppStore } from "@/store/useAppStore";
import { DatabaseFood } from "@/types/domain";
import { RootStackParamList } from "@/types/navigation";

jest.mock("@/hooks/useDayLog", () => ({ useDayLog: jest.fn() }));
jest.mock("@/auth/authClient", () => ({
  authClient: { useSession: () => ({ data: { user: { id: "portion-test-user" } } }) }
}));
jest.mock("@/repositories/foodRepository", () => ({
  foodRepository: { get: jest.fn(), cookingFats: jest.fn() }
}));

// 165 kcal and 31 g protein per 100 g. One cup is 140 g.
const chicken: DatabaseFood = {
  id: "canonical-chicken",
  name: "Chicken breast, cooked",
  category: "protein",
  source: "usda",
  dataQuality: "verified_authoritative",
  per100g: { calories: 165, proteinGrams: 31, carbGrams: 0, fatGrams: 3.6, sodiumMg: 74 },
  servings: [
    { id: "100g", label: "100 g", grams: 100, isDefault: true },
    { id: "cup", label: "1 cup", grams: 140 }
  ]
};

const oil: DatabaseFood = {
  id: "canonical-oil",
  name: "Oil, olive, salad or cooking",
  category: "condiment",
  source: "usda",
  dataQuality: "verified_authoritative",
  per100g: { calories: 884, proteinGrams: 0, carbGrams: 0, fatGrams: 100 },
  servings: [{ id: "tsp", label: "1 tsp", grams: 4.5, isDefault: true }]
};

const teaspoonOfOil: CookingFat = {
  key: "olive_oil_tsp",
  label: "1 tsp oil",
  detail: "1 tsp olive oil",
  food: oil,
  servingId: "tsp",
  servingLabel: "1 tsp",
  quantity: 1,
  calories: 39.78,
  grams: 4.5
};

const createEntry = jest.fn();
const updateEntry = jest.fn();
const deleteEntry = jest.fn();

function renderDetail(params: Partial<RootStackParamList["FoodDetail"]> = {}) {
  const meal = buildDatabaseMeal(chicken, "100g", 1, "breakfast", "2026-09-19");
  jest.mocked(useDayLog).mockReturnValue({
    log: { meals: [meal] }, isLoading: false, createEntry, updateEntry, deleteEntry
  } as unknown as ReturnType<typeof useDayLog>);
  const navigation = { navigate: jest.fn(), goBack: jest.fn() };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <QueryClientProvider client={client}>
      <FoodDetailScreen navigation={navigation as never} route={{
        params: {
          mode: "add", date: "2026-09-19", mealType: "dinner", foodId: chicken.id,
          ...(params.mode === "edit" ? { mealType: "breakfast", mealId: meal.id, entryId: meal.entries[0].id } : {}),
          ...params
        }
      } as never} />
    </QueryClientProvider>
  );
  return { navigation, meal };
}

beforeEach(() => {
  jest.clearAllMocks();
  useAppStore.setState({ cachedFoods: { [chicken.id]: chicken } });
  jest.mocked(foodRepository.get).mockResolvedValue(chicken);
  jest.mocked(foodRepository.cookingFats).mockResolvedValue([teaspoonOfOil]);
  createEntry.mockResolvedValue({ queued: false, day: {} });
  updateEntry.mockResolvedValue({});
  deleteEntry.mockResolvedValue({});
});

it("adds 150 g to the meal once, then returns to the tabs", async () => {
  let finish!: (value: unknown) => void;
  createEntry.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
  const { navigation } = renderDetail();
  await screen.findByText("USDA FoodData Central · verified");

  fireEvent.changeText(screen.getByLabelText("Amount"), "150");

  // 150 g of a 165 kcal, 31 g protein per 100 g food.
  expect(screen.getByText("Protein 46.5 g")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "Add to dinner · 248 kcal" }));
  expect(createEntry).toHaveBeenCalledWith(
    expect.objectContaining({ foodId: chicken.id, servingId: "100g", quantity: 1.5, mealType: "dinner" }),
    expect.objectContaining({ name: "Chicken breast, cooked", detail: "150 g", calories: 247.5 })
  );
  expect(navigation.navigate).not.toHaveBeenCalled();
  fireEvent.press(screen.getByRole("button", { name: "Saving…" }));
  expect(createEntry).toHaveBeenCalledTimes(1);

  await act(async () => finish({ queued: false, day: {} }));
  expect(navigation.navigate).toHaveBeenCalledWith("MainTabs");
});

it("starts from the usual portion when one is passed in", async () => {
  renderDetail({ servingId: "100g", quantity: 1.5 });

  await waitFor(() => expect(screen.getByLabelText("Amount").props.value).toBe("150"));
  expect(screen.getByRole("button", { name: "Add to dinner · 248 kcal" })).toBeTruthy();
});

it("keeps the same amount of food when the unit changes", async () => {
  renderDetail();
  await waitFor(() => expect(screen.getByLabelText("Amount").props.value).toBe("100"));

  // 2 cups at 140 g each.
  fireEvent.press(screen.getByRole("button", { name: "cup" }));
  fireEvent.changeText(screen.getByLabelText("Amount"), "2");
  expect(screen.getByRole("button", { name: "Add to dinner · 462 kcal" })).toBeTruthy();

  fireEvent.press(screen.getByRole("button", { name: "g" }));
  expect(screen.getByLabelText("Amount").props.value).toBe("280");
  expect(screen.getByRole("button", { name: "Add to dinner · 462 kcal" })).toBeTruthy();

  fireEvent.press(screen.getByRole("button", { name: /^Add to dinner/ }));
  await waitFor(() => expect(createEntry).toHaveBeenCalledTimes(1));
  expect(createEntry.mock.calls[0][0]).toMatchObject({ servingId: "100g", quantity: 2.8 });
});

it("counts grams in the 100 g serving when a food has two weight servings", async () => {
  const twoWeights: DatabaseFood = {
    ...chicken,
    servings: [
      { id: "150g", label: "150 g", grams: 150, isDefault: true },
      { id: "100g", label: "100 g", grams: 100 }
    ]
  };
  useAppStore.setState({ cachedFoods: { [chicken.id]: twoWeights } });
  jest.mocked(foodRepository.get).mockResolvedValue(twoWeights);
  renderDetail();
  // The default serving is 150 g, so the amount starts there.
  await waitFor(() => expect(screen.getByLabelText("Amount").props.value).toBe("150"));
  expect(screen.getAllByRole("button", { name: "g" })).toHaveLength(1);

  fireEvent.changeText(screen.getByLabelText("Amount"), "200");
  fireEvent.press(screen.getByRole("button", { name: /^Add to dinner/ }));

  await waitFor(() => expect(createEntry).toHaveBeenCalledTimes(1));
  expect(createEntry.mock.calls[0][0]).toMatchObject({ servingId: "100g", quantity: 2 });
  expect(createEntry.mock.calls[0][1]).toMatchObject({ detail: "200 g" });
});

it("logs the cooking fat as its own entry and counts it in the button", async () => {
  const { navigation } = renderDetail();

  fireEvent.press(await screen.findByRole("button", { name: "1 tsp oil" }));

  expect(screen.getByText("+ 40 kcal from 1 tsp olive oil")).toBeTruthy();
  // 165 kcal of chicken plus 40 kcal of oil.
  fireEvent.press(screen.getByRole("button", { name: "Add to dinner · 205 kcal" }));
  await waitFor(() => expect(navigation.navigate).toHaveBeenCalledWith("MainTabs"));
  expect(createEntry).toHaveBeenCalledTimes(2);
  expect(createEntry.mock.calls[0][0]).toMatchObject({ foodId: chicken.id, servingId: "100g", quantity: 1, mealType: "dinner" });
  expect(createEntry.mock.calls[1][0]).toMatchObject({ foodId: oil.id, servingId: "tsp", quantity: 1, mealType: "dinner" });
  expect(createEntry.mock.calls[1][1]).toMatchObject({ name: "Oil, olive, salad or cooking", detail: "1 tsp olive oil", calories: 39.78 });
});

it("adds no fat when None is chosen again", async () => {
  renderDetail();
  fireEvent.press(await screen.findByRole("button", { name: "1 tsp oil" }));
  fireEvent.press(screen.getByRole("button", { name: "None" }));

  expect(screen.queryByText(/kcal from/)).toBeNull();
  fireEvent.press(screen.getByRole("button", { name: "Add to dinner · 165 kcal" }));
  await waitFor(() => expect(createEntry).toHaveBeenCalledTimes(1));
});

it("retries only safely when the fat fails after the food is saved", async () => {
  createEntry
    .mockResolvedValueOnce({ queued: false, day: {} })
    .mockRejectedValueOnce(new Error("The server did not answer."));
  const { navigation } = renderDetail();
  fireEvent.press(await screen.findByRole("button", { name: "1 tsp oil" }));

  fireEvent.press(screen.getByRole("button", { name: /^Add to dinner/ }));
  expect((await screen.findByRole("alert")).props.children).toBe(
    "Chicken breast, cooked is in your diary. The 1 tsp olive oil was not added. Try again."
  );
  expect(navigation.navigate).not.toHaveBeenCalled();

  fireEvent.press(screen.getByRole("button", { name: /^Add to dinner/ }));
  await waitFor(() => expect(navigation.navigate).toHaveBeenCalledWith("MainTabs"));
  // The retry repeats both ids, so the server adds neither entry twice.
  const ids = createEntry.mock.calls.map(([selection]) => selection.clientId);
  expect(ids).toEqual([ids[0], ids[1], ids[0], ids[1]]);
  expect(ids[0]).not.toBe(ids[1]);
});

it("keeps a failed add open with the error and allows a retry", async () => {
  createEntry.mockRejectedValueOnce(new Error("Food provider is unavailable."));
  const { navigation } = renderDetail();
  fireEvent.press(await screen.findByRole("button", { name: /^Add to dinner/ }));
  expect((await screen.findByRole("alert")).props.children).toBe("Food provider is unavailable.");
  expect(navigation.navigate).not.toHaveBeenCalled();
  fireEvent.press(screen.getByRole("button", { name: /^Add to dinner/ }));
  await waitFor(() => expect(navigation.navigate).toHaveBeenCalledWith("MainTabs"));
});

it("returns to the tabs when the food is saved offline", async () => {
  createEntry.mockResolvedValue({ queued: true });
  const { navigation } = renderDetail();
  fireEvent.press(await screen.findByRole("button", { name: /^Add to dinner/ }));
  await waitFor(() => expect(navigation.navigate).toHaveBeenCalledWith("MainTabs"));
  expect(createEntry).toHaveBeenCalledTimes(1);
});

it("rejects a zero amount without sending it", async () => {
  renderDetail();
  await screen.findByText("USDA FoodData Central · verified");
  fireEvent.changeText(screen.getByLabelText("Amount"), "0");
  fireEvent.press(screen.getByRole("button", { name: /^Add to dinner/ }));
  expect((await screen.findByRole("alert")).props.children).toBe("Enter an amount greater than zero.");
  expect(createEntry).not.toHaveBeenCalled();
});

it("shows a value the source does not give as Not reported", async () => {
  renderDetail();
  await screen.findByText("USDA FoodData Central · verified");
  expect(screen.getByText("74 mg")).toBeTruthy();
  // Fiber, sugars, saturated fat, cholesterol and potassium are missing from this food.
  expect(screen.getAllByText("Not reported")).toHaveLength(5);
});

it("loads a food that is not on this device, and says so when that fails", async () => {
  useAppStore.setState({ cachedFoods: {} });
  jest.mocked(foodRepository.get).mockRejectedValue(new Error("database host 10.0.0.8 timed out"));
  renderDetail();

  expect(await screen.findByText("That food did not load. Go back and search again.")).toBeTruthy();
  expect(foodRepository.get).toHaveBeenCalledWith(chicken.id, expect.any(AbortSignal));
  expect(screen.queryByText(/10\.0\.0\.8/)).toBeNull();
});

it("edits the amount and meal of a logged entry, with no cooking fat question", async () => {
  const { navigation, meal } = renderDetail({ mode: "edit" });
  await waitFor(() => expect(screen.getByLabelText("Amount").props.value).toBe("100"));
  expect(screen.queryByText("Cooked with?")).toBeNull();

  fireEvent.changeText(screen.getByLabelText("Amount"), "250");
  fireEvent.press(screen.getByRole("button", { name: "Dinner" }));
  fireEvent.press(screen.getByRole("button", { name: "Save changes" }));

  await waitFor(() => expect(navigation.goBack).toHaveBeenCalledTimes(1));
  expect(updateEntry).toHaveBeenCalledWith(meal.entries[0].id, {
    foodId: chicken.id, servingId: "100g", quantity: 2.5, mealType: "dinner"
  });
});

it("asks before it deletes, and returns only when the delete succeeds", async () => {
  const { navigation, meal } = renderDetail({ mode: "edit" });
  fireEvent.press(screen.getByRole("button", { name: "Delete entry" }));
  expect(deleteEntry).not.toHaveBeenCalled();
  fireEvent.press(screen.getByRole("button", { name: "Keep entry" }));
  expect(deleteEntry).not.toHaveBeenCalled();
  fireEvent.press(screen.getByRole("button", { name: "Delete entry" }));
  fireEvent.press(screen.getByRole("button", { name: "Confirm delete" }));
  await waitFor(() => expect(navigation.goBack).toHaveBeenCalledTimes(1));
  expect(deleteEntry).toHaveBeenCalledWith(meal.entries[0].id);
});

it("shows a failed edit without closing the entry", async () => {
  updateEntry.mockRejectedValue(new Error("Reconnect to edit or delete this entry."));
  const { navigation } = renderDetail({ mode: "edit" });
  fireEvent.press(screen.getByRole("button", { name: "Save changes" }));
  expect((await screen.findByRole("alert")).props.children).toBe("Reconnect to edit or delete this entry.");
  expect(navigation.goBack).not.toHaveBeenCalled();
});

it("records a scanned barcode on the entry and credits Open Food Facts", async () => {
  const drink: DatabaseFood = {
    ...chicken,
    id: "off-oat-drink",
    name: "Oat drink, barista",
    source: "openfoodfacts",
    dataQuality: "community",
    nutritionBasisUnit: "ml",
    per100g: { calories: 59, proteinGrams: 1, carbGrams: 6.6, fatGrams: 3 },
    servings: [{ id: "100ml", label: "100 ml", grams: 100, unit: "ml", isDefault: true }, { id: "glass", label: "1 glass", grams: 250 }]
  };
  useAppStore.setState({ cachedFoods: { [drink.id]: drink } });
  jest.mocked(foodRepository.get).mockResolvedValue(drink);
  renderDetail({ foodId: drink.id, capture: "barcode", mealType: "snack" });

  expect(await screen.findByText("Open data from Open Food Facts (ODbL)")).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText("Amount"), "250");
  // 250 ml at 59 kcal per 100 ml.
  fireEvent.press(screen.getByRole("button", { name: "Add to snacks · 148 kcal" }));

  await waitFor(() => expect(createEntry).toHaveBeenCalledTimes(1));
  expect(createEntry.mock.calls[0][0]).toMatchObject({ foodId: drink.id, servingId: "100ml", quantity: 2.5, captureMethod: "barcode" });
});

it("sends no capture method for a food found by search", async () => {
  renderDetail();
  await screen.findByText("USDA FoodData Central · verified");

  fireEvent.press(screen.getByRole("button", { name: "Add to dinner · 165 kcal" }));

  await waitFor(() => expect(createEntry).toHaveBeenCalledTimes(1));
  expect(createEntry.mock.calls[0][0]).not.toHaveProperty("captureMethod");
  expect(screen.queryByText("Open data from Open Food Facts (ODbL)")).toBeNull();
});
