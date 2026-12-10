import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import { authClient } from "@/auth/authClient";
import { defaultGoal, defaultUser } from "@/config/defaults";
import { accountRepository } from "@/repositories/accountRepository";
import { householdRepository } from "@/repositories/householdRepository";
import { profileRepository } from "@/repositories/profileRepository";
import { MoreScreen } from "@/screens/MoreScreen";
import { saveJsonFile } from "@/services/download";
import { useAppStore } from "@/store/useAppStore";
import { useOfflineStore } from "@/store/useOfflineStore";

jest.mock("@/auth/authClient", () => ({ authClient: { signOut: jest.fn(), useSession: () => ({ data: { user: { id: "more-screen-user" } } }) } }));
jest.mock("@/repositories/householdRepository", () => ({ ...jest.requireActual("@/repositories/householdRepository"), householdRepository: { get: jest.fn() } }));
jest.mock("@/repositories/profileRepository", () => ({ profileRepository: { get: jest.fn() } }));
jest.mock("@/repositories/accountRepository", () => ({
  ...jest.requireActual("@/repositories/accountRepository"),
  accountRepository: { foodSources: jest.fn(), exportData: jest.fn() }
}));
jest.mock("@/services/download", () => ({ canSaveFiles: true, saveJsonFile: jest.fn() }));

const userId = "more-screen-user";
const date = "2026-09-19";

const navigate = jest.fn();
const usda = { id: "usda", name: "USDA FoodData Central", attribution: "USDA", testData: false };

function renderMore() {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false } } });
  client.setQueryData(["diary", userId, date], { private: true });
  render(<QueryClientProvider client={client}><MoreScreen navigation={{ navigate }} /></QueryClientProvider>);
  return client;
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(profileRepository.get).mockResolvedValue(null);
  jest.mocked(accountRepository.foodSources).mockResolvedValue([usda]);
  jest.mocked(householdRepository.get).mockResolvedValue(null);
  useAppStore.setState({
    hasCompletedOnboarding: true,
    serverStateUserId: userId,
    user: { ...defaultUser, id: userId, name: "Alice" },
    goal: { ...defaultGoal, calories: 1730.83, proteinGrams: 129.812, carbGrams: 173.083, fatGrams: 57.694 },
    logs: { [date]: { date, meals: [], waterMl: 500, exercises: [] } }
  });
  useOfflineStore.setState({
    cachedDays: { [userId]: { [date]: {
      localDate: date, entries: [], summary: { calorieTotal: "0", nutrientTotals: {}, goalSnapshot: {} }
    } } },
    createsByUser: {}
  });
});

it.each(["network", "response"] as const)("shows a %s sign-out failure and preserves the session until a successful retry", async (failure) => {
  if (failure === "network") {
    jest.mocked(authClient.signOut).mockRejectedValueOnce(new TypeError("Failed to fetch"));
  } else {
    jest.mocked(authClient.signOut).mockResolvedValueOnce({ error: { message: "Unavailable", status: 503 } } as never);
  }
  const client = renderMore();
  fireEvent.press(screen.getByRole("button", { name: "Sign out" }));
  expect((await screen.findByRole("alert")).props.children).toBe("Could not sign out. Check your connection and try again.");
  expect(useAppStore.getState().serverStateUserId).toBe(userId);
  expect(useAppStore.getState().hasCompletedOnboarding).toBe(true);
  expect(useAppStore.getState().logs[date].waterMl).toBe(500);
  expect(client.getQueryData(["diary", userId, date])).toEqual({ private: true });
  expect(useOfflineStore.getState().cachedDays[userId]?.[date]).toBeDefined();

  jest.mocked(authClient.signOut).mockResolvedValueOnce({ data: {}, error: null } as never);
  fireEvent.press(screen.getByRole("button", { name: "Sign out" }));
  await waitFor(() => expect(useAppStore.getState().serverStateUserId).toBeUndefined());
  expect(authClient.signOut).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(client.getQueryData(["diary", userId, date])).toBeUndefined();
  expect(useOfflineStore.getState().cachedDays[userId]).toBeUndefined();
  expect(useAppStore.getState().logs).toEqual({});
});

it("sums up the goal as calories and weekly pace", () => {
  useAppStore.setState({ goal: { ...useAppStore.getState().goal, weeklyRateKg: -0.5 } });
  renderMore();
  expect(screen.getByText("Me")).toBeTruthy();
  expect(screen.getByText("1,731 kcal · lose 0.5 kg/wk")).toBeTruthy();
  expect(screen.getByText("Daily nutrients, macro split, and 7-day calories")).toBeTruthy();
  expect(screen.getByText("No ads. No data selling.")).toBeTruthy();
  expect(useAppStore.getState().goal.proteinGrams).toBe(129.812);
});

it("shows the pace in pounds and the units for an imperial profile", async () => {
  jest.mocked(profileRepository.get).mockResolvedValue({ measurementSystem: "imperial" } as never);
  useAppStore.setState({ goal: { ...useAppStore.getState().goal, weeklyRateKg: 0.25 } });
  renderMore();
  expect(await screen.findByText("Imperial")).toBeTruthy();
  expect(screen.getByText("1,731 kcal · gain 0.6 lb/wk")).toBeTruthy();
});

it("shows calories alone when no pace is stored", () => {
  useAppStore.setState({ goal: { ...useAppStore.getState().goal, weeklyRateKg: undefined } });
  renderMore();
  expect(screen.getByText("1,731 kcal")).toBeTruthy();
});

it("lists the rows in the board's order", async () => {
  jest.mocked(profileRepository.get).mockResolvedValue({ measurementSystem: "metric" } as never);
  renderMore();
  await screen.findByText("Metric");
  const titles = screen.getAllByText(/^(Household|Goals|Nutrition|Food sources|Units|Export my data|Delete account)$/);
  expect(titles.map((node) => node.props.children)).toEqual(["Household", "Goals", "Nutrition", "Food sources", "Units", "Export my data", "Delete account"]);
});

it("shows the food database this server searches and opens its screen", async () => {
  renderMore();
  expect(await screen.findByText("USDA + your recipes")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: /Food sources/ }));
  expect(navigate).toHaveBeenCalledWith("FoodSources");
});

it.each([
  [[], "No food database · your recipes"],
  [[{ id: "development", name: "Development nutrition fixtures", attribution: "x", testData: true }], "Test foods + your recipes"]
])("names the sources plainly: %j", async (sources, text) => {
  jest.mocked(accountRepository.foodSources).mockResolvedValue(sources);
  renderMore();
  expect(await screen.findByText(text)).toBeTruthy();
});

it("downloads the export file named by its date and says it is saved", async () => {
  const file = { format: "openbowl-export" as const, formatVersion: 1, exportedAt: "2026-12-10T08:00:00.000Z", sections: { account: {} } };
  jest.mocked(accountRepository.exportData).mockResolvedValue(file);
  renderMore();
  expect(screen.getByText("One JSON file, anytime")).toBeTruthy();

  fireEvent.press(screen.getByRole("button", { name: /Export my data/ }));

  expect(await screen.findByText("File ready. Check your downloads.")).toBeTruthy();
  expect(saveJsonFile).toHaveBeenCalledWith("openbowl-export-2026-12-10.json", file);
});

it("says so when the export fails", async () => {
  jest.mocked(accountRepository.exportData).mockRejectedValue(new TypeError("Failed to fetch"));
  renderMore();
  fireEvent.press(screen.getByRole("button", { name: /Export my data/ }));
  expect((await screen.findByRole("alert")).props.children).toBe("Could not export your data. Check your connection and try again.");
  expect(saveJsonFile).not.toHaveBeenCalled();
});

it("opens the delete confirmation from its row", () => {
  renderMore();
  expect(screen.getByText("Removes everything, right away")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: /Delete account/ }));
  expect(navigate).toHaveBeenCalledWith("DeleteAccount");
});

it("shows the kitchen on the Household row and opens it", async () => {
  jest.mocked(householdRepository.get).mockResolvedValue({
    id: "kitchen-1",
    name: "Our kitchen",
    role: "owner",
    members: [
      { userId, name: "Alice", role: "owner", joinedAt: "2026-09-01T00:00:00.000Z", isYou: true },
      { userId: "mia", name: "Mia", role: "member", joinedAt: "2026-09-02T00:00:00.000Z", isYou: false }
    ],
    recipeCount: 2,
    openPotCount: 0
  });
  const navigation = { navigate: jest.fn() };
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  render(<QueryClientProvider client={client}><MoreScreen navigation={navigation} /></QueryClientProvider>);

  expect(screen.getByText("Share recipes and pots")).toBeTruthy();
  expect(await screen.findByText("Our kitchen · 2 people")).toBeTruthy();
  expect(await screen.findByText("USDA + shared recipes")).toBeTruthy();
  fireEvent.press(screen.getByText("Household"));
  expect(navigation.navigate).toHaveBeenCalledWith("Household");
});
