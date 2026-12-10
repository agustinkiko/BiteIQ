import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import { authClient } from "@/auth/authClient";
import { defaultGoal, defaultUser } from "@/config/defaults";
import { householdRepository } from "@/repositories/householdRepository";
import { profileRepository } from "@/repositories/profileRepository";
import { OnboardingScreen } from "@/screens/OnboardingScreen";
import { useInviteStore } from "@/services/inviteLink";
import { useAppStore } from "@/store/useAppStore";
import { CalculatedGoal, StoredGoal, UserProfile } from "@/types/domain";

jest.mock("@/auth/authClient", () => ({
  authClient: { useSession: jest.fn() }
}));

jest.mock("@/repositories/householdRepository", () => ({
  householdRepository: { previewInvite: jest.fn(), join: jest.fn(), create: jest.fn() }
}));

jest.mock("@/repositories/profileRepository", () => {
  class ProfileConfirmationRequiredError extends Error {
    public readonly warnings: string[];

    constructor(mockWarnings: string[]) {
      super("Review and confirm the profile safety warnings before saving.");
      this.name = "ProfileConfirmationRequiredError";
      this.warnings = mockWarnings;
    }
  }

  class GoalConfirmationRequiredError extends Error {}

  return {
    ProfileConfirmationRequiredError,
    GoalConfirmationRequiredError,
    profileRepository: {
      get: jest.fn(),
      getGoal: jest.fn(),
      update: jest.fn(),
      calculateGoal: jest.fn(),
      saveGoal: jest.fn()
    }
  };
});

const repository = profileRepository as jest.Mocked<typeof profileRepository>;
const mockUseSession = authClient.useSession as jest.MockedFunction<typeof authClient.useSession>;

const profileA: UserProfile = {
  displayName: "Alice",
  dateOfBirth: "1990-01-01",
  biologicalSex: "unspecified",
  heightCm: 175,
  countryCode: "PH",
  timezone: "Asia/Manila",
  languageCode: "en",
  measurementSystem: "metric"
};

const calculatedGoal: CalculatedGoal = {
  equation: "mifflin_st_jeor",
  equationInputs: {
    biologicalSex: "unspecified",
    weightKg: 75,
    heightCm: 175,
    age: 36,
    activityLevel: "moderately_active",
    timezone: "Asia/Manila",
    calculationDate: "2026-09-08T00:00:00.000Z"
  },
  bmrKcal: "0.000",
  activityMultiplier: "1.550",
  tdeeKcal: "0.000",
  calorieAdjustmentKcal: "-550.000",
  calorieTargetKcal: "2200.000",
  proteinTargetG: "165.000",
  carbohydrateTargetG: "220.000",
  fatTargetG: "73.333",
  isManualCalorieTarget: true,
  warnings: []
};

const storedGoalA: StoredGoal = {
  ...calculatedGoal,
  goalType: "lose",
  startingWeightKg: "75",
  currentWeightKg: "75",
  targetWeightKg: "70",
  weeklyRateKg: "-0.5",
  activityLevel: "moderately_active",
  plannedExerciseInActivity: false,
  targetMode: "percentage"
};

function renderOnboarding() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { gcTime: Infinity }
    }
  });
  const rendered = render(
    <QueryClientProvider client={client}>
      <OnboardingScreen />
    </QueryClientProvider>
  );
  return {
    ...rendered,
    client,
    rerenderOnboarding: () => rendered.rerender(
      <QueryClientProvider client={client}>
        <OnboardingScreen />
      </QueryClientProvider>
    )
  };
}

async function advanceToActivity() {
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Continue" }).props.accessibilityState?.disabled).toBe(false)
  );
  fireEvent.changeText(screen.getByDisplayValue(""), "Alice");
  fireEvent.press(screen.getByRole("button", { name: "Female" }));
  fireEvent.press(screen.getByRole("button", { name: "Continue" }));
  await screen.findByText("Your goal");
  fireEvent.press(screen.getByRole("button", { name: "Continue" }));
  await screen.findByText("A normal day for you");
}

function switchFromUserAToUserB() {
  useAppStore.setState({
    hasCompletedOnboarding: true,
    serverStateUserId: "user-b",
    user: { ...defaultUser, id: "user-b", name: "Bob" },
    goal: { ...defaultGoal, calories: 2600 }
  });
  mockUseSession.mockReturnValue({
    data: { user: { id: "user-b" } },
    isPending: false
  } as ReturnType<typeof authClient.useSession>);
}

describe("OnboardingScreen server profile boundary", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseSession.mockReturnValue({
      data: { user: { id: "user-b" } },
      isPending: false
    } as ReturnType<typeof authClient.useSession>);
    repository.getGoal.mockResolvedValue(null);
    useAppStore.setState({ hasCompletedOnboarding: false, serverStateUserId: undefined });
  });

  it("shows height validation next to the field instead of silently blocking navigation", async () => {
    repository.get.mockResolvedValue(null);
    renderOnboarding();
    await waitFor(() => expect(screen.getByRole("button", { name: "Continue" }).props.accessibilityState?.disabled).toBe(false));
    fireEvent.changeText(screen.getByLabelText("Name"), "QA");
    fireEvent.changeText(screen.getByLabelText("Height"), "0");
    fireEvent.press(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByText("Number must be greater than 0")).toBeTruthy();
    expect(screen.queryByText("Your goal")).toBeNull();
  });

  it("starts the name field with the name from the sign-in account", async () => {
    mockUseSession.mockReturnValue({
      data: { user: { id: "user-b", name: "Jerico Agustin" } },
      isPending: false
    } as ReturnType<typeof authClient.useSession>);
    repository.get.mockResolvedValue(null);
    renderOnboarding();

    await waitFor(() => expect(screen.getByRole("button", { name: "Continue" }).props.accessibilityState?.disabled).toBe(false));
    expect(screen.getByLabelText("Name").props.value).toBe("Jerico Agustin");
  });

  it("lets the saved profile name win over the sign-in account name", async () => {
    mockUseSession.mockReturnValue({
      data: { user: { id: "user-b", name: "Account Name" } },
      isPending: false
    } as ReturnType<typeof authClient.useSession>);
    repository.get.mockResolvedValue({ ...profileA, displayName: "Saved Name" });
    renderOnboarding();

    await waitFor(() => expect(screen.getByLabelText("Name").props.value).toBe("Saved Name"));
  });

  it("lets the person pick the date of birth from a calendar and saves that day", async () => {
    repository.get.mockResolvedValue(null);
    repository.update.mockResolvedValue(profileA);
    repository.calculateGoal.mockResolvedValue(calculatedGoal);
    renderOnboarding();
    await waitFor(() => expect(screen.getByRole("button", { name: "Continue" }).props.accessibilityState?.disabled).toBe(false));

    expect(screen.queryByLabelText("Date of birth (YYYY-MM-DD)")).toBeNull();
    fireEvent.changeText(screen.getByLabelText("Name"), "Alex");
    fireEvent.press(screen.getByRole("button", { name: "Male" }));
    fireEvent.press(screen.getByRole("button", { name: "Born" }));
    fireEvent.press(screen.getByRole("button", { name: "Choose year" }));
    fireEvent.press(screen.getByRole("button", { name: "1985" }));
    fireEvent.press(screen.getByRole("button", { name: "20 January 1985" }));
    expect(screen.getByText("20 Jan 1985")).toBeTruthy();
    fireEvent.press(screen.getByRole("button", { name: "Continue" }));
    await screen.findByText("Your goal");
    fireEvent.press(screen.getByRole("button", { name: "Continue" }));
    await screen.findByText("A normal day for you");
    fireEvent.press(screen.getByRole("button", { name: "Calculate my target" }));

    await waitFor(() => expect(repository.update).toHaveBeenCalledTimes(1));
    expect(repository.update.mock.calls[0][0]).toMatchObject({ displayName: "Alex", dateOfBirth: "1985-01-20" });
  });

  it("reloads an existing User B profile and goal in user-scoped query caches", async () => {
    const profile = {
      userId: "server-returned-id",
      displayName: "Bob",
      dateOfBirth: "1990-01-01",
      biologicalSex: "male" as const,
      heightCm: "180",
      countryCode: "US",
      timezone: "America/Los_Angeles",
      languageCode: "en",
      measurementSystem: "imperial" as const
    };
    const goal = {
      goalType: "maintain" as const,
      startingWeightKg: "80",
      currentWeightKg: "80",
      targetWeightKg: "80",
      weeklyRateKg: "0",
      activityLevel: "moderately_active" as const,
      plannedExerciseInActivity: false,
      equation: "mifflin_st_jeor" as const,
      equationInputs: {
        biologicalSex: "male" as const,
        weightKg: 80,
        heightCm: 180,
        age: 36,
        activityLevel: "moderately_active" as const,
        timezone: "America/Los_Angeles",
        calculationDate: "2026-09-08"
      },
      bmrKcal: "1780",
      activityMultiplier: "1.55",
      tdeeKcal: "2759",
      calorieAdjustmentKcal: "0",
      calorieTargetKcal: "2759",
      proteinTargetG: "160",
      carbohydrateTargetG: "300",
      fatTargetG: "90",
      targetMode: "percentage" as const,
      isManualCalorieTarget: false
    };
    repository.get.mockResolvedValue(profile);
    repository.getGoal.mockResolvedValue(goal);

    const { client } = renderOnboarding();

    await waitFor(() => expect(useAppStore.getState().serverStateUserId).toBe("user-b"));
    expect(useAppStore.getState().hasCompletedOnboarding).toBe(true);
    expect(useAppStore.getState().user).toMatchObject({
      id: "user-b",
      name: "Bob",
      timezone: "America/Los_Angeles"
    });
    expect(client.getQueryData(["profile", "user-b"])).toEqual(profile);
    expect(client.getQueryData(["goal", "user-b"])).toEqual(goal);
    expect(client.getQueryData(["profile"])).toBeUndefined();
    expect(client.getQueryData(["goal"])).toBeUndefined();
  });

  it("blocks form advancement while the authoritative profile lookup is unresolved", async () => {
    let resolveProfile!: (value: null) => void;
    repository.get.mockImplementation(() => new Promise<null>((resolve) => { resolveProfile = resolve; }));
    renderOnboarding();

    fireEvent.changeText(screen.getByDisplayValue(""), "Returning user");

    expect(screen.getByRole("button", { name: "Continue" }).props.accessibilityState?.disabled).toBe(true);
    expect(screen.queryByText("Your goal")).toBeNull();

    await act(async () => resolveProfile(null));
    await waitFor(() => expect(screen.getByRole("button", { name: "Continue" }).props.accessibilityState?.disabled).toBe(false));
  });

  it("shows profile warnings and retries only after a second confirmation", async () => {
    const { ProfileConfirmationRequiredError } = jest.requireMock("@/repositories/profileRepository");
    repository.get.mockResolvedValue(null);
    repository.update
      .mockRejectedValueOnce(new ProfileConfirmationRequiredError(["LOW_CALORIE_TARGET"]))
      .mockResolvedValueOnce({
        displayName: "Alex",
        dateOfBirth: "1990-01-01",
        biologicalSex: "unspecified",
        heightCm: 175,
        countryCode: "PH",
        timezone: "Asia/Manila",
        languageCode: "en",
        measurementSystem: "metric"
      });
    repository.calculateGoal.mockResolvedValue({
      equation: "mifflin_st_jeor",
      equationInputs: {
        biologicalSex: "unspecified",
        weightKg: 75,
        heightCm: 175,
        age: 36,
        activityLevel: "moderately_active",
        timezone: "Asia/Manila",
        calculationDate: "2026-09-08T00:00:00.000Z"
      },
      bmrKcal: "0.000",
      activityMultiplier: "1.550",
      tdeeKcal: "0.000",
      calorieAdjustmentKcal: "-550.000",
      calorieTargetKcal: "2200.000",
      proteinTargetG: "165.000",
      carbohydrateTargetG: "220.000",
      fatTargetG: "73.333",
      isManualCalorieTarget: true,
      warnings: []
    });
    renderOnboarding();

    await waitFor(() => expect(screen.getByRole("button", { name: "Continue" }).props.accessibilityState?.disabled).toBe(false));
    fireEvent.changeText(screen.getByDisplayValue(""), "Alex");
    fireEvent.press(screen.getByRole("button", { name: "Female" }));
    fireEvent.press(screen.getByRole("button", { name: "Continue" }));
    await screen.findByText("Your goal");
    fireEvent.press(screen.getByRole("button", { name: "Continue" }));
    await screen.findByText("A normal day for you");
    fireEvent.press(screen.getByRole("button", { name: "Calculate my target" }));

    expect(await screen.findByText("Check this change")).toBeTruthy();
    expect(repository.update).toHaveBeenCalledTimes(1);

    fireEvent.press(screen.getByRole("button", { name: "I understand, update profile" }));

    await waitFor(() => expect(repository.update).toHaveBeenCalledTimes(2));
    expect(repository.update.mock.calls[1][1]).toEqual(["LOW_CALORIE_TARGET"]);
    expect(await screen.findByText("Your starting target")).toBeTruthy();
  });

  it("does not apply User A's late onboarding review after switching to User B", async () => {
    mockUseSession.mockReturnValue({
      data: { user: { id: "user-a" } },
      isPending: false
    } as ReturnType<typeof authClient.useSession>);
    repository.get.mockResolvedValue(null);
    repository.update.mockResolvedValue(profileA);
    let finishCalculation!: (value: CalculatedGoal) => void;
    repository.calculateGoal.mockImplementation(
      () => new Promise<CalculatedGoal>((resolve) => {
        finishCalculation = resolve;
      })
    );
    const { client, rerenderOnboarding } = renderOnboarding();
    await advanceToActivity();

    fireEvent.press(screen.getByRole("button", { name: "Calculate my target" }));
    await waitFor(() => expect(repository.calculateGoal).toHaveBeenCalledTimes(1));
    act(() => switchFromUserAToUserB());
    rerenderOnboarding();
    await waitFor(() => expect(client.getQueryState(["profile", "user-b"])?.status).toBe("success"));
    await act(async () => {
      finishCalculation(calculatedGoal);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(client.getQueryData(["profile", "user-a"])).toBeNull();
    expect(useAppStore.getState().serverStateUserId).toBe("user-b");
    expect(useAppStore.getState().goal.calories).toBe(2600);
    expect(screen.queryByText("Your starting target")).toBeNull();
  });

  it("does not apply User A's late onboarding save after switching to User B", async () => {
    mockUseSession.mockReturnValue({
      data: { user: { id: "user-a" } },
      isPending: false
    } as ReturnType<typeof authClient.useSession>);
    repository.get.mockResolvedValue(null);
    repository.update.mockResolvedValue(profileA);
    repository.calculateGoal.mockResolvedValue(calculatedGoal);
    let finishSave!: (value: { goal: StoredGoal }) => void;
    repository.saveGoal.mockImplementation(
      () => new Promise<{ goal: StoredGoal }>((resolve) => {
        finishSave = resolve;
      })
    );
    const { client, rerenderOnboarding } = renderOnboarding();
    await advanceToActivity();
    fireEvent.press(screen.getByRole("button", { name: "Calculate my target" }));
    await screen.findByText("Your starting target");

    fireEvent.press(screen.getByRole("button", { name: "Save my target" }));
    await waitFor(() => expect(repository.saveGoal).toHaveBeenCalledTimes(1));
    act(() => switchFromUserAToUserB());
    rerenderOnboarding();
    await waitFor(() => expect(client.getQueryState(["profile", "user-b"])?.status).toBe("success"));
    await act(async () => {
      finishSave({ goal: storedGoalA });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(client.getQueryData(["goal", "user-a"])).toBeNull();
    expect(useAppStore.getState().serverStateUserId).toBe("user-b");
    expect(useAppStore.getState().user.name).toBe("Bob");
    expect(useAppStore.getState().goal.calories).toBe(2600);
  });

  it("does not show User A's delayed onboarding error to User B", async () => {
    mockUseSession.mockReturnValue({
      data: { user: { id: "user-a" } },
      isPending: false
    } as ReturnType<typeof authClient.useSession>);
    repository.get.mockResolvedValue(null);
    let failReview!: (error: Error) => void;
    repository.update.mockImplementation(
      () => new Promise<UserProfile>((_resolve, reject) => {
        failReview = reject;
      })
    );
    const { client, rerenderOnboarding } = renderOnboarding();
    await advanceToActivity();
    fireEvent.press(screen.getByRole("button", { name: "Calculate my target" }));
    await waitFor(() => expect(repository.update).toHaveBeenCalledTimes(1));

    act(() => switchFromUserAToUserB());
    rerenderOnboarding();
    await waitFor(() => expect(client.getQueryState(["profile", "user-b"])?.status).toBe("success"));
    const { ProfileConfirmationRequiredError } = jest.requireMock("@/repositories/profileRepository");
    await act(async () => {
      failReview(new ProfileConfirmationRequiredError(["LOW_CALORIE_TARGET"]));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(screen.queryByText("Check this change")).toBeNull();
    expect(screen.queryByText("Could not save your goal.")).toBeNull();
  });

  it("does not keep User B busy while User A's onboarding review remains pending", async () => {
    mockUseSession.mockReturnValue({
      data: { user: { id: "user-a" } },
      isPending: false
    } as ReturnType<typeof authClient.useSession>);
    repository.get.mockResolvedValue(null);
    repository.update.mockImplementation(() => new Promise<UserProfile>(() => undefined));
    const { client, rerenderOnboarding } = renderOnboarding();
    await advanceToActivity();
    fireEvent.press(screen.getByRole("button", { name: "Calculate my target" }));
    await waitFor(() => expect(repository.update).toHaveBeenCalledTimes(1));

    act(() => switchFromUserAToUserB());
    rerenderOnboarding();
    await waitFor(() => expect(client.getQueryState(["profile", "user-b"])?.status).toBe("success"));

    expect(screen.getByRole("button", { name: "Continue" }).props.accessibilityState?.disabled).toBe(false);
  });
});

describe("OnboardingScreen Penpot flow", () => {
  const formulaGoal: CalculatedGoal = { ...calculatedGoal, isManualCalorieTarget: false, bmrKcal: "1710.000", tdeeKcal: "2351.250", calorieTargetKcal: "1801.250", calorieAdjustmentKcal: "-550.000", warnings: [] };
  const steepGoal: CalculatedGoal = { ...formulaGoal, calorieAdjustmentKcal: "-1100.000", calorieTargetKcal: "1150.000", warnings: ["LOW_CALORIE_TARGET"] };

  beforeEach(() => {
    jest.clearAllMocks();
    mockUseSession.mockReturnValue({ data: { user: { id: "user-b" } }, isPending: false } as ReturnType<typeof authClient.useSession>);
    useAppStore.setState({ hasCompletedOnboarding: false, serverStateUserId: undefined });
    repository.get.mockResolvedValue(null);
    repository.getGoal.mockResolvedValue(null);
    repository.update.mockResolvedValue({ ...profileA, biologicalSex: "female" });
    repository.saveGoal.mockResolvedValue({ goal: storedGoalA } as Awaited<ReturnType<typeof repository.saveGoal>>);
  });

  async function fillAboutYou() {
    renderOnboarding();
    await waitFor(() => expect(screen.getByRole("button", { name: "Continue" }).props.accessibilityState?.disabled).toBe(false));
    fireEvent.changeText(screen.getByLabelText("Name"), "Jo");
    fireEvent.press(screen.getByRole("button", { name: "Female" }));
    fireEvent.press(screen.getByRole("button", { name: "Continue" }));
    await screen.findByText("Your goal");
  }

  it("says how long the goal takes at the chosen pace", async () => {
    await fillAboutYou();
    fireEvent.changeText(screen.getByLabelText("Now"), "82");
    fireEvent.changeText(screen.getByLabelText("Goal"), "74");

    expect(screen.getByText("About 16 weeks")).toBeTruthy();
    fireEvent.press(screen.getByRole("button", { name: "1 kg a week" }));
    expect(screen.getByText("About 8 weeks")).toBeTruthy();
  });

  it("offers the next slower pace when the chosen pace makes the target too low", async () => {
    repository.calculateGoal.mockImplementation(async (goal) => (goal.weeklyRateKg === -1 ? steepGoal : formulaGoal));
    await fillAboutYou();
    fireEvent.press(screen.getByRole("button", { name: "1 kg a week" }));
    fireEvent.press(screen.getByRole("button", { name: "Continue" }));
    await screen.findByText("A normal day for you");
    fireEvent.press(screen.getByRole("button", { name: "Calculate my target" }));

    expect(await screen.findByText("That pace is steep")).toBeTruthy();
    expect(screen.getByText(/1 kg a week would put your target at 1,150 kcal/)).toBeTruthy();
    expect(screen.getByText("1,801 kcal")).toBeTruthy();
    fireEvent.press(screen.getByRole("button", { name: "Use 0.75 kg a week" }));

    expect(await screen.findByText("Lose about 0.75 kg a week")).toBeTruthy();
    fireEvent.press(screen.getByRole("button", { name: "Save my target" }));
    await waitFor(() => expect(repository.saveGoal).toHaveBeenCalledTimes(1));
    const [goal, calculation, confirmed] = repository.saveGoal.mock.calls[0];
    expect(goal.weeklyRateKg).toBe(-0.75);
    expect(calculation.calorieTargetKcal).toBe("1801.250");
    expect(confirmed).toEqual([]);
  });

  it("lets the person keep a steep pace, which confirms the warning when saving", async () => {
    repository.calculateGoal.mockImplementation(async (goal) => (goal.weeklyRateKg === -1 ? steepGoal : formulaGoal));
    await fillAboutYou();
    fireEvent.press(screen.getByRole("button", { name: "1 kg a week" }));
    fireEvent.press(screen.getByRole("button", { name: "Continue" }));
    await screen.findByText("A normal day for you");
    fireEvent.press(screen.getByRole("button", { name: "Calculate my target" }));
    fireEvent.press(await screen.findByRole("button", { name: "Keep 1 kg a week" }));
    fireEvent.press(screen.getByRole("button", { name: "Save my target" }));

    await waitFor(() => expect(repository.saveGoal).toHaveBeenCalledTimes(1));
    expect(repository.saveGoal.mock.calls[0][2]).toEqual(["LOW_CALORIE_TARGET"]);
  });

  it("sends the everyday activity and the workout answer picked on the activity step", async () => {
    repository.calculateGoal.mockResolvedValue(formulaGoal);
    await fillAboutYou();
    fireEvent.press(screen.getByRole("button", { name: "Continue" }));
    await screen.findByText("A normal day for you");
    fireEvent.press(screen.getByRole("radio", { name: "On my feet all day" }));
    fireEvent.press(screen.getByRole("button", { name: "Already counted" }));
    fireEvent.press(screen.getByRole("button", { name: "Calculate my target" }));

    await waitFor(() => expect(repository.calculateGoal).toHaveBeenCalledTimes(1));
    expect(repository.calculateGoal.mock.calls[0][0]).toMatchObject({ activityLevel: "moderately_active", plannedExerciseInActivity: true });
    expect(await screen.findByText("Your starting target")).toBeTruthy();
    expect(screen.getByText("Daily burn")).toBeTruthy();
  });

  it("needs a sex for the formula, unless the person sets their own calories", async () => {
    repository.calculateGoal.mockResolvedValue({ ...calculatedGoal, calorieTargetKcal: "1900.000" });
    renderOnboarding();
    await waitFor(() => expect(screen.getByRole("button", { name: "Continue" }).props.accessibilityState?.disabled).toBe(false));
    fireEvent.changeText(screen.getByLabelText("Name"), "Sam");
    fireEvent.press(screen.getByRole("button", { name: "Continue" }));
    await screen.findByText("Your goal");
    fireEvent.press(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByText("Pick the closer fit, or set your own calories on the next step.")).toBeTruthy();

    fireEvent.press(screen.getByRole("button", { name: "Set calories and macros myself" }));
    fireEvent.changeText(screen.getByLabelText("Calories per day"), "1900");
    fireEvent.press(screen.getByRole("button", { name: "Continue" }));
    await screen.findByText("A normal day for you");
    fireEvent.press(screen.getByRole("button", { name: "Calculate my target" }));

    await waitFor(() => expect(repository.calculateGoal).toHaveBeenCalledTimes(1));
    expect(repository.calculateGoal.mock.calls[0][0].manualCalorieTargetKcal).toBe(1900);
    expect(await screen.findByText("The number you set")).toBeTruthy();
  });

  async function saveTarget() {
    repository.calculateGoal.mockResolvedValue(formulaGoal);
    await fillAboutYou();
    fireEvent.press(screen.getByRole("button", { name: "Continue" }));
    await screen.findByText("A normal day for you");
    fireEvent.press(screen.getByRole("button", { name: "Calculate my target" }));
    fireEvent.press(await screen.findByRole("button", { name: "Save my target" }));
    await screen.findByText("Who do you cook with?");
  }

  it("asks who the person cooks with as step 5 of 5 before finishing", async () => {
    useInviteStore.setState({ token: undefined });
    await saveTarget();

    expect(screen.getByText("Step 5 of 5 · Household")).toBeTruthy();
    expect(screen.queryByText(/Join .*'s kitchen/)).toBeNull();
    expect(screen.getByRole("radio", { name: "Just me for now" }).props.accessibilityState).toMatchObject({ checked: true });
    expect(useAppStore.getState().hasCompletedOnboarding).toBe(false);

    fireEvent.press(screen.getByRole("button", { name: "Start tracking" }));
    await waitFor(() => expect(useAppStore.getState().hasCompletedOnboarding).toBe(true));
    expect(householdRepository.create).not.toHaveBeenCalled();
    expect(householdRepository.join).not.toHaveBeenCalled();
  });

  it("starts a kitchen when the person picks it", async () => {
    useInviteStore.setState({ token: undefined });
    jest.mocked(householdRepository.create).mockResolvedValue({} as Awaited<ReturnType<typeof householdRepository.create>>);
    await saveTarget();

    fireEvent.press(screen.getByRole("radio", { name: "Start a new kitchen" }));
    fireEvent.press(screen.getByRole("button", { name: "Start kitchen & start" }));

    await waitFor(() => expect(useAppStore.getState().hasCompletedOnboarding).toBe(true));
    expect(householdRepository.create).toHaveBeenCalledTimes(1);
  });

  it("offers the inviter's kitchen first when the person came with an invite, and joins it", async () => {
    const token = "a".repeat(43);
    useInviteStore.setState({ token });
    jest.mocked(householdRepository.previewInvite).mockResolvedValue({ kitchenName: "Our kitchen", inviterName: "Mia", memberCount: 2, recipeCount: 3, expiresAt: "2026-09-15T00:00:00.000Z" } as Awaited<ReturnType<typeof householdRepository.previewInvite>>);
    jest.mocked(householdRepository.join).mockResolvedValue({} as Awaited<ReturnType<typeof householdRepository.join>>);
    await saveTarget();

    const join = await screen.findByRole("radio", { name: "Join Mia's kitchen" });
    expect(join.props.accessibilityState).toMatchObject({ checked: true });
    expect(screen.getByText("Our kitchen · 3 shared recipes")).toBeTruthy();
    expect(screen.getByText("Your diary stays yours")).toBeTruthy();
    fireEvent.press(screen.getByRole("button", { name: "Join kitchen & start" }));

    await waitFor(() => expect(useAppStore.getState().hasCompletedOnboarding).toBe(true));
    expect(householdRepository.join).toHaveBeenCalledWith(token);
    expect(useInviteStore.getState().token).toBeUndefined();
  });

  it("keeps the person on step 5 with the reason when joining fails", async () => {
    const token = "b".repeat(43);
    useInviteStore.setState({ token });
    jest.mocked(householdRepository.previewInvite).mockResolvedValue({ kitchenName: "Our kitchen", inviterName: "Mia", memberCount: 2, recipeCount: 1, expiresAt: "2026-09-15T00:00:00.000Z" } as Awaited<ReturnType<typeof householdRepository.previewInvite>>);
    jest.mocked(householdRepository.join).mockRejectedValue(new Error("This invite has already been used."));
    await saveTarget();

    fireEvent.press(await screen.findByRole("button", { name: "Join kitchen & start" }));

    expect(await screen.findByText(/This invite has already been used\./)).toBeTruthy();
    expect(useAppStore.getState().hasCompletedOnboarding).toBe(false);
  });
});
