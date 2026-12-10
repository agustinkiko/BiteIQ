import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import { apiRequest } from "@/api/client";
import { defaultGoal, defaultUser } from "@/config/defaults";
import { CheckIn } from "@/repositories/weightRepository";
import { CheckInScreen } from "@/screens/CheckInScreen";
import { useAppStore } from "@/store/useAppStore";
import { StoredGoal } from "@/types/domain";

jest.mock("@/auth/authClient", () => ({
  authClient: { useSession: () => ({ data: { user: { id: "check-in-user" } } }) }
}));
jest.mock("@/api/client", () => ({ apiRequest: jest.fn() }));

const api = jest.mocked(apiRequest);

/** Jo on B5: losing a little slower than 0.5 kg a week, real burn about 2,310 kcal. */
const readyCheckIn: CheckIn = {
  weekStart: "2026-12-07",
  today: "2026-12-10",
  adaptive: true,
  due: true,
  answer: null,
  currentTargetKcal: 2100,
  goalType: "lose",
  goalWeeklyRateKg: -0.5,
  trend: { localDate: "2026-12-10", trendKg: 78.6, changeKg7d: -0.4 },
  points: [
    { localDate: "2026-12-03", weightKg: 79.2, trendKg: 79 },
    { localDate: "2026-12-10", weightKg: 78.4, trendKg: 78.6 }
  ],
  estimate: {
    status: "ready",
    burnKcal: 2310,
    measuredBurnKcal: 2100,
    formulaBurnKcal: 2520,
    averageIntakeKcal: 2080,
    loggedDays: 21,
    trendChangeKg: -0.9,
    weeklyRateKg: -0.35,
    fromDate: "2026-11-19",
    toDate: "2026-12-10"
  },
  suggestedTargetKcal: 2025,
  protein: { daysHit: 5, days: 7 }
};

const savedGoal = {
  goalType: "lose",
  calorieTargetKcal: "2025.000",
  proteinTargetG: "151.875",
  carbohydrateTargetG: "202.500",
  fatTargetG: "67.500",
  weeklyRateKg: "-0.500",
  isManualCalorieTarget: true,
  adaptiveTarget: true
} as StoredGoal;

function serve(checkIn: CheckIn | null, measurementSystem = "metric") {
  api.mockImplementation(async (path: string, options?: RequestInit) => {
    if (path === "/check-ins/current" && options?.method === "POST") {
      const body = JSON.parse(String(options.body));
      const goal = body.choice === "accept" ? savedGoal : { ...savedGoal, calorieTargetKcal: "2100.000" };
      return { answer: { choice: body.choice, previousTargetKcal: 2100, newTargetKcal: body.targetKcal ?? 2100, answeredAt: "2026-12-10T04:00:00.000Z" }, goal } as never;
    }
    if (path === "/check-ins/current") return { checkIn } as never;
    if (path === "/me") return { profile: { measurementSystem } } as never;
    throw new Error(`Unexpected request ${path}`);
  });
}

function renderCheckIn() {
  const navigation = { goBack: jest.fn(), navigate: jest.fn() };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
  render(
    <QueryClientProvider client={client}>
      <CheckInScreen navigation={navigation as never} route={{} as never} />
    </QueryClientProvider>
  );
  return { navigation, client };
}

function posts() {
  return api.mock.calls
    .filter(([path, options]) => path === "/check-ins/current" && options?.method === "POST")
    .map(([, options]) => JSON.parse(String(options?.body)));
}

describe("CheckInScreen (B5)", () => {
  beforeEach(() => {
    api.mockReset();
    useAppStore.setState({
      hasCompletedOnboarding: true,
      serverStateUserId: "check-in-user",
      user: { ...defaultUser, id: "check-in-user" },
      goal: { ...defaultGoal, calories: 2100 }
    });
  });

  it("shows the trend, the real burn and one suggestion with the reason", async () => {
    serve(readyCheckIn);
    renderCheckIn();

    expect(await screen.findByText("78.6 kg")).toBeTruthy();
    expect(screen.getByText("Week of Dec 7")).toBeTruthy();
    expect(screen.getByText("−0.4 kg this week")).toBeTruthy();
    expect(screen.getByText("2,310")).toBeTruthy();
    expect(screen.getByText("2,080")).toBeTruthy();
    expect(screen.getByText("5 / 7")).toBeTruthy();
    expect(screen.getByText("2,025 kcal / day")).toBeTruthy();
    expect(screen.getByText("−75")).toBeTruthy();
    expect(
      screen.getByText(
        "You're losing a little slower than your 0.5 kg/week goal. Based on 21 days of logs and your weight trend, your real burn is about 2,310 kcal."
      )
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Keep 2,100" })).toBeTruthy();
  });

  it("sends the suggestion it showed on Accept and uses the saved target right away", async () => {
    serve(readyCheckIn);
    renderCheckIn();

    fireEvent.press(await screen.findByRole("button", { name: "Accept" }));

    await waitFor(() => expect(posts()).toEqual([{ choice: "accept", weekStart: "2026-12-07", targetKcal: 2025 }]));
    await waitFor(() => expect(useAppStore.getState().goal.calories).toBe(2025));
  });

  it("records Keep without a target", async () => {
    serve(readyCheckIn);
    renderCheckIn();

    fireEvent.press(await screen.findByRole("button", { name: "Keep 2,100" }));

    await waitFor(() => expect(posts()).toEqual([{ choice: "keep", weekStart: "2026-12-07" }]));
    expect(useAppStore.getState().goal.calories).toBe(2100);
  });

  it("says in plain words what is missing, and offers to log a weight", async () => {
    serve({
      ...readyCheckIn,
      trend: { localDate: "2026-12-04", trendKg: 79, changeKg7d: null },
      estimate: {
        status: "not_enough_data",
        missing: [
          { kind: "weigh_ins", count: 1, onOrAfter: "2026-12-14" },
          { kind: "logged_days", count: 3 }
        ],
        averageIntakeKcal: 2050,
        loggedDays: 7,
        weighIns: 1
      },
      suggestedTargetKcal: null
    });
    const { navigation } = renderCheckIn();

    expect(await screen.findByText("Not enough data yet")).toBeTruthy();
    expect(screen.getByText("Log your weight again on or after Mon, Dec 14.")).toBeTruthy();
    expect(screen.getByText("Log your food on 3 more days.")).toBeTruthy();
    expect(screen.getByText("—")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
    fireEvent.press(screen.getByRole("button", { name: "Log weight" }));
    expect(navigation.navigate).toHaveBeenCalledWith("WeighIn");
  });

  it("shows the week's answer instead of the buttons once answered", async () => {
    serve({ ...readyCheckIn, due: false, answer: { choice: "accept", previousTargetKcal: 2100, newTargetKcal: 2025, answeredAt: "2026-12-07T01:00:00.000Z" } });
    renderCheckIn();

    expect(await screen.findByText("You changed your target from 2,100 kcal. Next check-in Mon, Dec 14.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
  });

  it("shows weights in pounds for an imperial profile", async () => {
    serve(readyCheckIn, "imperial");
    renderCheckIn();

    // 78.6 kg ÷ 0.45359237 = 173.3 lb; 0.4 kg = 0.9 lb.
    expect(await screen.findByText("173.3 lb")).toBeTruthy();
    expect(screen.getByText("−0.9 lb this week")).toBeTruthy();
    expect(screen.getByText(/than your 1.1 lb\/week goal/)).toBeTruthy();
  });
});
