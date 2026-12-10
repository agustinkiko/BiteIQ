import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react-native";

import { apiRequest } from "@/api/client";
import { CheckIn } from "@/repositories/weightRepository";
import { ProgressScreen } from "@/screens/ProgressScreen";
import { shiftDateKey, todayKey } from "@/services/dates";

jest.mock("@/auth/authClient", () => ({
  authClient: { useSession: () => ({ data: { user: { id: "progress-user" } } }) }
}));
jest.mock("@/api/client", () => ({ apiRequest: jest.fn() }));

const api = jest.mocked(apiRequest);

// The screen shows the last 30 days, so the weigh-ins are a week ago and today.
const today = todayKey();
const weekAgo = shiftDateKey(today, -7);

const checkIn: CheckIn = {
  weekStart: "2026-12-07",
  today: "2026-12-10",
  adaptive: true,
  due: true,
  answer: null,
  currentTargetKcal: 2100,
  goalType: "lose",
  goalWeeklyRateKg: -0.5,
  trend: { localDate: "2026-12-10", trendKg: 78.6, changeKg7d: -0.4 },
  points: [],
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

function serve(measurementSystem = "metric", estimate: CheckIn["estimate"] = checkIn.estimate) {
  api.mockImplementation(async (path: string) => {
    if (path === "/me") return { profile: { measurementSystem } } as never;
    if (path.startsWith("/weight/trend")) {
      return {
        points: [
          { localDate: weekAgo, weightKg: 79.2, trendKg: 79 },
          { localDate: today, weightKg: 78.4, trendKg: 78.6 }
        ],
        latest: { localDate: today, trendKg: 78.6, changeKg7d: -0.4 }
      } as never;
    }
    if (path.startsWith("/weigh-ins")) {
      return {
        weighIns: [
          { id: "w-1", clientId: "c-1", localDate: weekAgo, weightKg: 79.2, createdAt: "", updatedAt: "" },
          { id: "w-2", clientId: "c-2", localDate: today, weightKg: 78.4, createdAt: "", updatedAt: "" }
        ]
      } as never;
    }
    if (path === "/check-ins/current") return { checkIn: { ...checkIn, estimate } } as never;
    throw new Error(`Unexpected request ${path}`);
  });
}

function renderProgress() {
  const navigation = { navigate: jest.fn(), addListener: jest.fn(() => () => undefined) };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  render(
    <QueryClientProvider client={client}>
      <ProgressScreen navigation={navigation} />
    </QueryClientProvider>
  );
  return navigation;
}

describe("ProgressScreen", () => {
  beforeEach(() => api.mockReset());

  it("shows the trend weight, the chart and the real burn", async () => {
    serve();
    renderProgress();

    expect(await screen.findByText("78.6 kg")).toBeTruthy();
    expect(screen.getByText("−0.4 kg this week")).toBeTruthy();
    expect(screen.getByLabelText("Weight chart: 2 weigh-ins, trend 78.6 kg")).toBeTruthy();
    expect(await screen.findByText("2,310 kcal/day")).toBeTruthy();
    expect(screen.getByText("This week's check-in is ready")).toBeTruthy();
  });

  it("lists recent weigh-ins newest first and opens one to edit", async () => {
    serve();
    const navigation = renderProgress();

    const rows = await screen.findAllByRole("button", { name: /^Edit weigh-in/ });
    expect(rows.map((row) => row.props.accessibilityLabel)).toEqual([
      expect.stringMatching(/^Edit weigh-in \w{3}, \w{3} \d+, 78\.4 kg$/),
      expect.stringMatching(/^Edit weigh-in \w{3}, \w{3} \d+, 79\.2 kg$/)
    ]);
    fireEvent.press(rows[0]!);
    expect(navigation.navigate).toHaveBeenCalledWith("WeighIn", { id: "w-2", localDate: today, weightKg: 78.4 });
  });

  it("opens Log weight and the weekly check-in", async () => {
    serve();
    const navigation = renderProgress();

    fireEvent.press(await screen.findByRole("button", { name: "Log weight" }));
    fireEvent.press(await screen.findByRole("button", { name: "Weekly check-in" }));

    expect(navigation.navigate).toHaveBeenCalledWith("WeighIn");
    expect(navigation.navigate).toHaveBeenCalledWith("CheckIn");
  });

  it("shows pounds for an imperial profile and what the burn estimate still needs", async () => {
    serve("imperial", { status: "not_enough_data", missing: [{ kind: "weigh_ins", count: 2, onOrAfter: null }], averageIntakeKcal: null, loggedDays: 12, weighIns: 0 });
    renderProgress();

    expect(await screen.findByText("173.3 lb")).toBeTruthy();
    expect(await screen.findByText("Log your weight 2 times, at least 10 days apart.")).toBeTruthy();
  });
});
