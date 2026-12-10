import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import { defaultGoal } from "@/config/defaults";
import { useDayLog } from "@/hooks/useDayLog";
import { diaryRepository } from "@/repositories/diaryRepository";
import { Household, Pot, householdRepository } from "@/repositories/householdRepository";
import { CheckIn, weightRepository } from "@/repositories/weightRepository";
import { HomeScreen } from "@/screens/HomeScreen";
import { shiftDateKey, todayKey } from "@/services/dates";
import { emptyNutrition } from "@/services/nutritionMath";
import { useAppStore } from "@/store/useAppStore";
import { DailyLog, Meal, MealType } from "@/types/domain";

jest.mock("@/hooks/useDayLog", () => ({ useDayLog: jest.fn() }));
jest.mock("@/auth/authClient", () => ({
  authClient: { useSession: () => ({ data: { user: { id: "today-test-user" } } }) }
}));
jest.mock("@/repositories/weightRepository", () => ({
  weightRepository: { currentCheckIn: jest.fn() }
}));
jest.mock("@/repositories/householdRepository", () => ({
  ...jest.requireActual("@/repositories/householdRepository"),
  householdRepository: { get: jest.fn(), pots: jest.fn(), dismissPot: jest.fn() }
}));
jest.mock("@/repositories/diaryRepository", () => ({
  createClientId: () => "99999999-9999-4999-8999-999999999999",
  diaryRepository: { previousMeals: jest.fn() }
}));

const copyFrom = jest.fn();
const createPotShare = jest.fn();

function meal(mealType: MealType, foods: { name: string; calories: number }[]): Meal {
  return {
    id: `meal-${mealType}`,
    title: mealType,
    mealType,
    capturedWith: "search",
    capturedAt: "2026-12-02T08:00:00.000Z",
    entries: foods.map((food, index) => ({
      id: `${mealType}-${index}`,
      userEdited: false,
      foodItem: {
        id: `${mealType}-food-${index}`,
        name: food.name,
        servingSize: "1 serving",
        quantity: 1,
        nutrition: { ...emptyNutrition(), calories: food.calories }
      }
    }))
  } as Meal;
}

function setDay(meals: Meal[], state: { isOffline?: boolean; pendingCount?: number; proteinGrams?: number } = {}) {
  const date = todayKey();
  const log: DailyLog = { date, meals, waterMl: 0, exercises: [] };
  const calories = meals.flatMap((m) => m.entries).reduce((sum, e) => sum + e.foodItem.nutrition.calories, 0);
  jest.mocked(useDayLog).mockReturnValue({
    date,
    log,
    totals: { ...emptyNutrition(), calories, proteinGrams: state.proteinGrams ?? 0 },
    remaining: defaultGoal.calories - calories,
    isLoading: false,
    isError: false,
    isOffline: state.isOffline ?? false,
    pendingCount: state.pendingCount ?? 0,
    copyFrom,
    createPotShare
  } as unknown as ReturnType<typeof useDayLog>);
}

function renderHome() {
  const focusListeners: (() => void)[] = [];
  const navigation = {
    navigate: jest.fn(),
    addListener: jest.fn((event: string, listener: () => void) => {
      if (event === "focus") focusListeners.push(listener);
      return () => undefined;
    }),
    /** What React Navigation does when the person comes back to this tab. */
    focus: () => focusListeners.forEach((listener) => listener())
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <QueryClientProvider client={client}>
      <HomeScreen navigation={navigation} />
    </QueryClientProvider>
  );
  return navigation;
}

beforeEach(() => {
  jest.clearAllMocks();
  useAppStore.setState({ goal: { ...defaultGoal, calories: 2100, proteinGrams: 140, carbGrams: 210, fatGrams: 70 } });
  jest.mocked(diaryRepository.previousMeals).mockResolvedValue([]);
  jest.mocked(weightRepository.currentCheckIn).mockResolvedValue(null);
  jest.mocked(householdRepository.get).mockResolvedValue(null);
  jest.mocked(householdRepository.pots).mockResolvedValue([]);
});

it("always reads today's log", () => {
  setDay([]);
  renderHome();
  expect(useDayLog).toHaveBeenCalledWith(todayKey());
});

it("shows the empty state and opens food search from Log food", () => {
  setDay([]);
  const navigation = renderHome();
  expect(screen.getByText("Nothing logged yet")).toBeTruthy();
  expect(screen.queryByText("Breakfast")).toBeNull();
  fireEvent.press(screen.getByText("Log food"));
  expect(navigation.navigate).toHaveBeenCalledWith("FoodSearch", expect.objectContaining({ date: todayKey() }));
});

it("shows each logged meal with its calories and food names", () => {
  setDay([
    meal("breakfast", [{ name: "Oats", calories: 300 }, { name: "Banana", calories: 105.4 }]),
    meal("dinner", [{ name: "Chicken adobo", calories: 1200 }])
  ]);
  const navigation = renderHome();
  expect(screen.queryByText("Nothing logged yet")).toBeNull();
  expect(screen.getByText("Oats, Banana")).toBeTruthy();
  expect(screen.getByText("405 kcal")).toBeTruthy();
  expect(screen.getByText("Chicken adobo")).toBeTruthy();
  expect(screen.getByText("1,200 kcal")).toBeTruthy();
  expect(screen.getAllByText("Not logged yet")).toHaveLength(2);

  fireEvent.press(screen.getByLabelText("Dinner, add food"));
  expect(navigation.navigate).toHaveBeenCalledWith("FoodSearch", { mealType: "dinner", date: todayKey() });
});

it("marks a meal that has an entry an assistant made", () => {
  setDay([
    { ...meal("lunch", [{ name: "Chicken thigh", calories: 248 }]), byAssistant: "Claude" },
    meal("dinner", [{ name: "Chicken adobo", calories: 1200 }])
  ]);
  renderHome();
  expect(screen.getAllByLabelText("By assistant, Claude")).toHaveLength(1);
});

it("shows eaten, target and the three macros inside the hero card", () => {
  setDay([meal("breakfast", [{ name: "Oats", calories: 860 }])], { proteinGrams: 62.4 });
  renderHome();
  expect(screen.getByText("860 eaten · target 2,100")).toBeTruthy();
  expect(screen.getByText("Protein 62/140 g")).toBeTruthy();
  expect(screen.getByText("Carbs 0/210 g")).toBeTruthy();
  expect(screen.getByText("Fat 0/70 g")).toBeTruthy();
});

it("offers quick add and the usual-foods tip on an empty day", () => {
  setDay([]);
  const navigation = renderHome();
  expect(screen.getByText("After a few days")).toBeTruthy();
  fireEvent.press(screen.getByText("Quick add calories"));
  expect(navigation.navigate).toHaveBeenCalledWith("QuickAdd", expect.objectContaining({ date: todayKey() }));
});

it("counts the entries that wait for a connection and marks their meal", () => {
  const waiting = { ...meal("dinner", [{ name: "Chili", calories: 390 }]), pendingSync: true };
  setDay([meal("breakfast", [{ name: "Oats", calories: 300 }]), waiting], { pendingCount: 1 });
  renderHome();
  expect(screen.getByText("You're offline")).toBeTruthy();
  expect(screen.getByText("1 entry will sync when you're back")).toBeTruthy();
  expect(screen.getAllByText("Not synced")).toHaveLength(1);
});

it("says two entries, not two entry", () => {
  setDay([], { pendingCount: 2 });
  renderHome();
  expect(screen.getByText("2 entries will sync when you're back")).toBeTruthy();
});

it("shows no offline banner on a synced, online day", () => {
  setDay([meal("breakfast", [{ name: "Oats", calories: 300 }])]);
  renderHome();
  expect(screen.queryByText("You're offline")).toBeNull();
  expect(screen.queryByText("Not synced")).toBeNull();
});

it("repeats yesterday's dinner into an empty dinner with one tap", async () => {
  const yesterday = shiftDateKey(todayKey(), -1);
  jest.mocked(diaryRepository.previousMeals).mockResolvedValue([
    { mealType: "dinner", localDate: yesterday, entryCount: 2, calorieTotal: "640.000000", names: ["Rice", "Adobo"] },
    { mealType: "breakfast", localDate: yesterday, entryCount: 1, calorieTotal: "300.000000", names: ["Oats"] }
  ]);
  copyFrom.mockResolvedValue(2);
  setDay([meal("breakfast", [{ name: "Oats", calories: 300 }])]);
  const navigation = renderHome();

  // Breakfast is already logged, so only the empty dinner offers a repeat.
  fireEvent.press(await screen.findByText("Repeat yesterday's"));

  expect(await screen.findByText("Added 2 foods to dinner.")).toBeTruthy();
  expect(diaryRepository.previousMeals).toHaveBeenCalledWith(todayKey(), expect.any(AbortSignal));
  expect(copyFrom).toHaveBeenCalledTimes(1);
  expect(copyFrom).toHaveBeenCalledWith({
    clientId: "99999999-9999-4999-8999-999999999999",
    fromDate: yesterday,
    mealType: "dinner"
  });
  expect(navigation.navigate).not.toHaveBeenCalled();
});

it("names the weekday for an older meal and shows why a repeat failed", async () => {
  const threeDaysAgo = shiftDateKey(todayKey(), -3);
  const weekday = new Date(`${threeDaysAgo}T12:00:00`).toLocaleDateString("en-US", { weekday: "long" });
  jest.mocked(diaryRepository.previousMeals).mockResolvedValue([
    { mealType: "lunch", localDate: threeDaysAgo, entryCount: 1, calorieTotal: "500.000000", names: ["Sinigang"] }
  ]);
  copyFrom.mockRejectedValue(new Error("Reconnect to copy food from another day."));
  setDay([meal("breakfast", [{ name: "Oats", calories: 300 }])]);
  renderHome();

  fireEvent.press(await screen.findByText(`Repeat ${weekday}'s`));

  expect(await screen.findByText("Reconnect to copy food from another day.")).toBeTruthy();
});

it("asks again for the previous meals when the person comes back to Today", async () => {
  const yesterday = shiftDateKey(todayKey(), -1);
  setDay([meal("breakfast", [{ name: "Oats", calories: 300 }])]);
  const navigation = renderHome();
  await waitFor(() => expect(diaryRepository.previousMeals).toHaveBeenCalledTimes(1));
  expect(screen.queryByText("Repeat yesterday's")).toBeNull();

  // Yesterday's dinner is logged on the Diary tab while Today stays mounted.
  jest.mocked(diaryRepository.previousMeals).mockResolvedValue([
    { mealType: "dinner", localDate: yesterday, entryCount: 1, calorieTotal: "371.000000", names: ["Chicken"] }
  ]);
  act(() => navigation.focus());

  expect(await screen.findByText("Repeat yesterday's")).toBeTruthy();
});

describe("weekly check-in card", () => {
  const checkIn: CheckIn = {
    weekStart: "2026-12-07",
    today: "2026-12-07",
    adaptive: true,
    due: true,
    answer: null,
    currentTargetKcal: 2100,
    goalType: "lose",
    goalWeeklyRateKg: -0.5,
    trend: null,
    points: [],
    estimate: { status: "not_enough_data", missing: [{ kind: "weigh_ins", count: 1, onOrAfter: "2026-12-14" }], averageIntakeKcal: 2000, loggedDays: 12, weighIns: 1 },
    suggestedTargetKcal: null,
    protein: { daysHit: 3, days: 7 }
  };

  it("shows on Monday's week while the check-in waits, and opens it", async () => {
    jest.mocked(weightRepository.currentCheckIn).mockResolvedValue({
      ...checkIn,
      estimate: { status: "ready", burnKcal: 2575, measuredBurnKcal: 2600, formulaBurnKcal: 2550, averageIntakeKcal: 2050, loggedDays: 14, trendChangeKg: -0.4, weeklyRateKg: -0.2, fromDate: "2026-11-24", toDate: "2026-12-07" },
      suggestedTargetKcal: 2025
    });
    setDay([]);
    const navigation = renderHome();

    fireEvent.press(await screen.findByRole("button", { name: "Weekly check-in. Suggested target: 2,025 kcal a day" }));

    expect(navigation.navigate).toHaveBeenCalledWith("CheckIn");
  });

  it("says what is missing when there is not enough data yet", async () => {
    jest.mocked(weightRepository.currentCheckIn).mockResolvedValue(checkIn);
    setDay([]);
    renderHome();

    expect(await screen.findByText("Log your weight again on or after Mon, Dec 14.")).toBeTruthy();
  });

  it("stays hidden once the week is answered or Adaptive is off", async () => {
    jest.mocked(weightRepository.currentCheckIn).mockResolvedValue({ ...checkIn, due: false });
    setDay([]);
    renderHome();

    await waitFor(() => expect(weightRepository.currentCheckIn).toHaveBeenCalled());
    await act(async () => undefined);
    expect(screen.queryByText("Weekly check-in")).toBeNull();
  });
});

const kitchen: Household = {
  id: "kitchen-1",
  name: "Our kitchen",
  role: "member",
  members: [
    { userId: "mia", name: "Mia", role: "owner", joinedAt: "2026-09-01T00:00:00.000Z", isYou: false },
    { userId: "today-test-user", name: "Jo", role: "member", joinedAt: "2026-09-02T00:00:00.000Z", isYou: true }
  ],
  recipeCount: 1,
  openPotCount: 1
};

// 1,200 g cooked at 1,800 kcal: 150 kcal per 100 g. Sam took 300 g, 900 g left.
function adoboPot(overrides: Partial<Pot> = {}): Pot {
  return {
    id: "pot-1",
    recipeId: "recipe-1",
    name: "Chicken adobo",
    cook: { userId: "mia", name: "Mia", isYou: false },
    cookedAt: new Date().toISOString(),
    servings: "4",
    cookedGrams: "1200",
    calorieTotal: "1800",
    nutrientTotals: {},
    takenGrams: "300",
    leftGrams: "900",
    shares: [{ userId: "sam", name: "Sam", isYou: false, grams: "300" }],
    dismissed: false,
    suggestedGrams: "300",
    open: true,
    ...overrides
  };
}

describe("shared pots on Today", () => {
  beforeEach(() => {
    jest.mocked(householdRepository.get).mockResolvedValue(kitchen);
  });

  it("shows a pot someone else cooked, with what is left and who took what", async () => {
    jest.mocked(householdRepository.pots).mockResolvedValue([adoboPot()]);
    setDay([]);
    renderHome();

    expect(await screen.findByText("Mia cooked Chicken adobo")).toBeTruthy();
    expect(screen.getByText("150 kcal / 100 g · 900 g left in the pot")).toBeTruthy();
    expect(screen.getByText("Taken so far: Sam 300 g")).toBeTruthy();
    expect(screen.getByLabelText("Add my 300 g")).toBeTruthy();
  });

  it("hides pots the person cooked, took from, skipped, or that are closed", async () => {
    jest.mocked(householdRepository.pots).mockResolvedValue([
      adoboPot({ id: "mine", name: "My soup", cook: { userId: "today-test-user", name: "Jo", isYou: true } }),
      adoboPot({ id: "taken", name: "Taken stew", shares: [{ userId: "today-test-user", name: "Jo", isYou: true, grams: "200" }] }),
      adoboPot({ id: "skipped", name: "Skipped curry", dismissed: true }),
      adoboPot({ id: "closed", name: "Empty rice", open: false }),
      adoboPot({ id: "waiting", name: "Sinigang" })
    ]);
    setDay([]);
    renderHome();

    expect(await screen.findByText("Mia cooked Sinigang")).toBeTruthy();
    expect(screen.queryByText(/My soup|Taken stew|Skipped curry|Empty rice/)).toBeNull();
  });

  it("adds the suggested share in one tap and says where it went", async () => {
    jest.mocked(householdRepository.pots).mockResolvedValue([adoboPot()]);
    createPotShare.mockResolvedValue({ queued: false, day: {} });
    setDay([]);
    renderHome();

    fireEvent.press(await screen.findByLabelText("Add my 300 g"));

    await waitFor(() => expect(createPotShare).toHaveBeenCalledWith(expect.objectContaining({ potId: "pot-1", grams: 300 })));
    expect(await screen.findByText(/Added 300 g of Chicken adobo to /)).toBeTruthy();
  });

  it("says honestly that a share needs a connection, and keeps the card", async () => {
    jest.mocked(householdRepository.pots).mockResolvedValue([adoboPot()]);
    createPotShare.mockRejectedValue(new Error("Shared pots need a connection. Reconnect to log your share."));
    setDay([]);
    renderHome();

    fireEvent.press(await screen.findByLabelText("Add my 300 g"));

    expect(await screen.findByText("Shared pots need a connection. Reconnect to log your share.")).toBeTruthy();
    expect(screen.getByText("Mia cooked Chicken adobo")).toBeTruthy();
  });

  it("skips a pot with Not tonight", async () => {
    jest.mocked(householdRepository.pots).mockResolvedValueOnce([adoboPot()]).mockResolvedValue([adoboPot({ dismissed: true })]);
    jest.mocked(householdRepository.dismissPot).mockResolvedValue(undefined as never);
    setDay([]);
    renderHome();

    fireEvent.press(await screen.findByLabelText("Not tonight"));

    await waitFor(() => expect(householdRepository.dismissPot).toHaveBeenCalledWith("pot-1"));
    await waitFor(() => expect(screen.queryByText("Mia cooked Chicken adobo")).toBeNull());
  });

  it("says shared pots wait for a connection when offline in a kitchen", async () => {
    setDay([], { isOffline: true });
    renderHome();
    expect(await screen.findByText("Shared pots update when you reconnect.")).toBeTruthy();
  });

  it("shows no kitchen parts for a person who cooks alone", async () => {
    jest.mocked(householdRepository.get).mockResolvedValue(null);
    setDay([], { isOffline: true });
    renderHome();
    await waitFor(() => expect(householdRepository.get).toHaveBeenCalled());
    expect(screen.queryByText("Shared pots update when you reconnect.")).toBeNull();
    expect(householdRepository.pots).not.toHaveBeenCalled();
  });

  it("shows a waiting pot and a due weekly check-in together", async () => {
    jest.mocked(householdRepository.pots).mockResolvedValue([adoboPot()]);
    jest.mocked(weightRepository.currentCheckIn).mockResolvedValue({
      weekStart: "2026-12-07",
      today: "2026-12-07",
      adaptive: true,
      due: true,
      answer: null,
      currentTargetKcal: 2100,
      goalType: "lose",
      goalWeeklyRateKg: -0.5,
      trend: null,
      points: [],
      estimate: { status: "not_enough_data", missing: [{ kind: "weigh_ins", count: 1, onOrAfter: "2026-12-14" }], averageIntakeKcal: 2000, loggedDays: 12, weighIns: 1 },
      suggestedTargetKcal: null,
      protein: { daysHit: 3, days: 7 }
    });
    setDay([]);
    renderHome();

    expect(await screen.findByText("Mia cooked Chicken adobo")).toBeTruthy();
    expect(await screen.findByText("Weekly check-in")).toBeTruthy();
  });
});
