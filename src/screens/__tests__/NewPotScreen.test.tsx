import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import { Household, RecipeDetail, householdRepository } from "@/repositories/householdRepository";
import { NewPotScreen } from "@/screens/NewPotScreen";

jest.mock("@/auth/authClient", () => ({
  authClient: { useSession: () => ({ data: { user: { id: "jo" } } }) }
}));
jest.mock("@/repositories/householdRepository", () => ({
  householdRepository: { get: jest.fn(), recipe: jest.fn(), createPot: jest.fn(), recipes: jest.fn(), pots: jest.fn() }
}));

const adobo: RecipeDetail = {
  id: "recipe-adobo",
  name: "Chicken adobo",
  author: { userId: "jo", name: "Jo", isYou: true },
  shared: true,
  servings: "4",
  totalGrams: "1000",
  calorieTotal: "1800",
  nutrientTotals: {},
  ingredientCount: 1,
  createdAt: "2026-09-01T00:00:00.000Z",
  ingredients: [{ id: "i1", foodId: "f1", name: "Chicken thigh", brand: null, servingName: "100 g", quantity: "8", consumedGrams: "800", consumedMilliliters: null, calories: "1800" }]
};

function kitchenWith(names: string[]): Household {
  return {
    id: "kitchen-1",
    name: "Our kitchen",
    role: "owner",
    members: [
      { userId: "jo", name: "Jo", role: "owner", joinedAt: "2026-09-01T00:00:00.000Z", isYou: true },
      ...names.map((name) => ({ userId: name, name, role: "member" as const, joinedAt: "2026-09-02T00:00:00.000Z", isYou: false }))
    ],
    recipeCount: 1,
    openPotCount: 0
  };
}

function renderPot() {
  const navigation = { navigate: jest.fn(), goBack: jest.fn(), replace: jest.fn() };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <QueryClientProvider client={client}>
      <NewPotScreen navigation={navigation as never} route={{ key: "pot", name: "NewPot", params: { recipeId: "recipe-adobo" } } as never} />
    </QueryClientProvider>
  );
  return navigation;
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(householdRepository.recipe).mockResolvedValue(adobo);
  jest.mocked(householdRepository.createPot).mockResolvedValue({ id: "pot-new" } as never);
});

it("prices the pot per 100 g cooked and tells the other cook", async () => {
  jest.mocked(householdRepository.get).mockResolvedValue(kitchenWith(["Mia"]));
  const navigation = renderPot();

  fireEvent.changeText(await screen.findByLabelText("Cooked weight in grams"), "1200");
  expect(screen.getByText("150")).toBeTruthy();
  expect(screen.getByText("kcal per 100 g cooked")).toBeTruthy();
  fireEvent.press(await screen.findByRole("button", { name: "Save pot & tell Mia" }));

  await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("PotShare", { potId: "pot-new" }));
  expect(householdRepository.createPot).toHaveBeenCalledWith({ clientId: expect.any(String), recipeId: "recipe-adobo", cookedGrams: 1200 });
});

it("reads Save pot when the cook is alone in the kitchen", async () => {
  jest.mocked(householdRepository.get).mockResolvedValue(kitchenWith([]));
  renderPot();
  fireEvent.changeText(await screen.findByLabelText("Cooked weight in grams"), "1000");
  expect(await screen.findByRole("button", { name: "Save pot" })).toBeTruthy();
});

it("needs a cooked weight before it saves", async () => {
  jest.mocked(householdRepository.get).mockResolvedValue(kitchenWith(["Mia"]));
  renderPot();
  await screen.findByLabelText("Cooked weight in grams");
  expect((await screen.findByRole("button", { name: "Save pot & tell Mia" })).props.accessibilityState).toMatchObject({ disabled: true });
  expect(householdRepository.createPot).not.toHaveBeenCalled();
});

it("says a pot needs a connection when offline", async () => {
  jest.mocked(householdRepository.get).mockResolvedValue(kitchenWith(["Mia"]));
  jest.mocked(householdRepository.createPot).mockRejectedValue(new TypeError("Failed to fetch"));
  renderPot();
  fireEvent.changeText(await screen.findByLabelText("Cooked weight in grams"), "1200");
  fireEvent.press(await screen.findByRole("button", { name: "Save pot & tell Mia" }));
  expect(await screen.findByText("Shared pots need a connection. Reconnect, then save the pot.")).toBeTruthy();
});
