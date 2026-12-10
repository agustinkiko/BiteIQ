import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import { useDayLog } from "@/hooks/useDayLog";
import { Pot, householdRepository } from "@/repositories/householdRepository";
import { PotShareScreen } from "@/screens/PotShareScreen";

jest.mock("@/hooks/useDayLog", () => ({ useDayLog: jest.fn() }));
jest.mock("@/auth/authClient", () => ({
  authClient: { useSession: () => ({ data: { user: { id: "pot-test-user" } } }) }
}));
jest.mock("@/repositories/householdRepository", () => ({
  householdRepository: { pot: jest.fn() }
}));

// 1,200 g cooked in 4 bowls, 1,800 kcal: 150 kcal per 100 g and 300 g a bowl. Mia took 300 g.
const pot: Pot = {
  id: "pot-1",
  recipeId: "recipe-1",
  name: "Chicken adobo",
  cook: { userId: "mia", name: "Mia", isYou: false },
  cookedAt: new Date().toISOString(),
  servings: "4",
  cookedGrams: "1200",
  calorieTotal: "1800",
  nutrientTotals: { protein: { amount: "120", unit: "g" } as never },
  takenGrams: "300",
  leftGrams: "900",
  shares: [{ userId: "mia", name: "Mia", isYou: false, grams: "300" }],
  dismissed: false,
  suggestedGrams: "300",
  open: true
};

const createPotShare = jest.fn();

function renderShare() {
  const navigation = { navigate: jest.fn(), goBack: jest.fn() };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <QueryClientProvider client={client}>
      <PotShareScreen
        navigation={navigation as never}
        route={{ key: "pot", name: "PotShare", params: { potId: "pot-1", date: "2026-09-08", mealType: "dinner" } } as never}
      />
    </QueryClientProvider>
  );
  return navigation;
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(householdRepository.pot).mockResolvedValue(pot);
  jest.mocked(useDayLog).mockReturnValue({ createPotShare } as unknown as ReturnType<typeof useDayLog>);
  createPotShare.mockResolvedValue({ queued: false, day: {} });
});

it("starts from the suggested share and prices it from the cooked weight", async () => {
  renderShare();

  expect(await screen.findByDisplayValue("300")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Add to dinner · 450 kcal" })).toBeTruthy();
  expect(screen.getByText("Mia 300 g")).toBeTruthy();
  expect(screen.getByText("Left 900 g")).toBeTruthy();
  expect(screen.getByText("Mia sees “300 g taken”. Never your calories or goals.")).toBeTruthy();
});

it("converts the share between grams, bowls and percent of the pot", async () => {
  renderShare();
  fireEvent.changeText(await screen.findByLabelText("Your share"), "600");

  fireEvent.press(screen.getByRole("button", { name: "bowls" }));
  expect(screen.getByDisplayValue("2")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "% pot" }));
  expect(screen.getByDisplayValue("50")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Add to dinner · 900 kcal" })).toBeTruthy();

  fireEvent.press(screen.getByRole("button", { name: "Add to dinner · 900 kcal" }));
  await waitFor(() => expect(createPotShare).toHaveBeenCalledWith(expect.objectContaining({ potId: "pot-1", grams: 600, mealType: "dinner" })));
});

it("sends grams and the same client id on a retry, then goes back to Today", async () => {
  createPotShare.mockRejectedValueOnce(new Error("Shared pots need a connection. Reconnect to log your share."));
  const navigation = renderShare();
  fireEvent.changeText(await screen.findByLabelText("Your share"), "250");

  fireEvent.press(screen.getByRole("button", { name: "Add to dinner · 375 kcal" }));
  expect(await screen.findByText("Shared pots need a connection. Reconnect to log your share.")).toBeTruthy();
  expect(navigation.navigate).not.toHaveBeenCalled();

  fireEvent.press(screen.getByRole("button", { name: "Add to dinner · 375 kcal" }));
  await waitFor(() => expect(navigation.navigate).toHaveBeenCalledWith("MainTabs"));
  expect(createPotShare).toHaveBeenCalledTimes(2);
  const [first, second] = createPotShare.mock.calls.map(([input]) => input);
  expect(first).toMatchObject({ potId: "pot-1", grams: 250, mealType: "dinner" });
  expect(second.clientId).toBe(first.clientId);
});

it("does not send more than is left in the pot", async () => {
  renderShare();
  fireEvent.changeText(await screen.findByLabelText("Your share"), "1000");

  fireEvent.press(screen.getByRole("button", { name: "Add to dinner · 1,500 kcal" }));

  expect(await screen.findByText("Only 900 g is left in the pot.")).toBeTruthy();
  expect(createPotShare).not.toHaveBeenCalled();
});

it("copies the last share of someone else with one tap", async () => {
  renderShare();
  fireEvent.changeText(await screen.findByLabelText("Your share"), "120");
  fireEvent.press(screen.getByRole("button", { name: "Same as Mia's" }));
  expect(screen.getByDisplayValue("300")).toBeTruthy();
});
