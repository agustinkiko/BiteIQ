import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import { defaultGoal } from "@/config/defaults";
import { useDayLog } from "@/hooks/useDayLog";
import { DiaryScreen } from "@/screens/DiaryScreen";
import { shiftDateKey, todayKey } from "@/services/dates";
import { emptyNutrition } from "@/services/nutritionMath";
import { useAppStore } from "@/store/useAppStore";
import { Meal } from "@/types/domain";

jest.mock("@/hooks/useDayLog", () => ({ useDayLog: jest.fn() }));

const date = "2026-09-19";

const breakfast: Meal = {
  id: "meal-1",
  title: "Breakfast",
  mealType: "breakfast",
  capturedWith: "search",
  capturedAt: `${date}T08:00:00.000Z`,
  entries: [
    {
      id: "entry-1",
      userEdited: false,
      foodItem: {
        id: "food-1",
        name: "Greek yogurt, 2%",
        servingSize: "100 g",
        quantity: 2,
        sourceFoodId: "usda-1",
        nutrition: { ...emptyNutrition(), calories: 146 },
        confidence: 1,
        provenance: ["nutrition_database"]
      }
    },
    {
      id: "entry-2",
      userEdited: false,
      foodItem: {
        id: "food-2",
        name: "Blueberries",
        servingSize: "100 g",
        quantity: 1,
        nutrition: { ...emptyNutrition(), calories: 57 },
        confidence: 1,
        provenance: ["nutrition_database"]
      }
    }
  ]
};

function renderDiary() {
  const navigation = { navigate: jest.fn() };
  render(<DiaryScreen navigation={navigation} />);
  return navigation;
}

// One per day the screen reads: the day on show, and today as the place a past day copies to.
const copyToShownDay = jest.fn();
const copyToToday = jest.fn();

function setMeals(meals: Meal[]) {
  jest.mocked(useDayLog).mockImplementation((requested?: string) => ({
    date: requested ?? useAppStore.getState().selectedDate,
    log: { date, meals, waterMl: 0, exercises: [] },
    totals: { ...emptyNutrition(), calories: 203 },
    remaining: defaultGoal.calories - 203,
    isLoading: false,
    isError: false,
    isOffline: false,
    copyFrom: requested ? copyToToday : copyToShownDay
  }) as unknown as ReturnType<typeof useDayLog>);
}

beforeEach(() => {
  jest.clearAllMocks();
  useAppStore.setState({ goal: defaultGoal, selectedDate: date });
  setMeals([breakfast]);
});

it("marks an entry an assistant made", () => {
  setMeals([{ ...breakfast, byAssistant: "Claude" }, { ...breakfast, id: "meal-2", entries: [{ ...breakfast.entries[0]!, id: "entry-3" }] }]);
  renderDiary();
  expect(screen.getAllByLabelText("By assistant, Claude")).toHaveLength(2);
  expect(screen.getAllByText("By assistant")).toHaveLength(2);
  expect(screen.getAllByRole("button", { name: /Greek yogurt, 2%.*by assistant Claude/ })).toHaveLength(1);
});

it("shows the month and eaten, target and left", () => {
  renderDiary();
  expect(screen.getByText("September")).toBeTruthy();
  expect(screen.getByRole("header", { name: "Diary" })).toBeTruthy();
  expect(screen.getByText("eaten")).toBeTruthy();
  expect(screen.getByText("203")).toBeTruthy();
  expect(screen.getByText(defaultGoal.calories.toLocaleString())).toBeTruthy();
  expect(screen.getByText((defaultGoal.calories - 203).toLocaleString())).toBeTruthy();
});

it("changes the day from the week strip", () => {
  renderDiary();
  fireEvent.press(screen.getByRole("button", { name: /^Mon Sep 14 2026/ }));
  expect(useAppStore.getState().selectedDate).toBe("2026-09-14");
  fireEvent.press(screen.getByRole("button", { name: "Next week" }));
  expect(useAppStore.getState().selectedDate).toBe("2026-09-21");
});

it("opens food search for the meal from its +", () => {
  const navigation = renderDiary();
  fireEvent.press(screen.getByRole("button", { name: "Add food to Lunch" }));
  expect(navigation.navigate).toHaveBeenCalledWith("FoodSearch", { mealType: "lunch", date });
});

it("lists each entry with its amount and kcal, and opens it for editing", () => {
  const navigation = renderDiary();
  expect(screen.getByText("203 kcal")).toBeTruthy();
  expect(screen.getByText("200 g")).toBeTruthy();
  expect(screen.getByText("146")).toBeTruthy();
  expect(screen.getByText("100 g")).toBeTruthy();
  expect(screen.getByText("57")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "Greek yogurt, 2%, 200 g, 146 kcal" }));
  expect(navigation.navigate).toHaveBeenCalledWith("FoodDetail", {
    mode: "edit", date, mealType: "breakfast", mealId: "meal-1", entryId: "entry-1", foodId: "usda-1"
  });
});

it("keeps the offline notice", () => {
  jest.mocked(useDayLog).mockReturnValue({
    date, log: { date, meals: [], waterMl: 0, exercises: [] }, totals: emptyNutrition(),
    remaining: defaultGoal.calories, isLoading: false, isError: false, isOffline: true
  } as unknown as ReturnType<typeof useDayLog>);
  renderDiary();
  expect(screen.getByText("OpenBowl is offline. Your saved days are still available.")).toBeTruthy();
});

it("opens the nutrition breakdown from the day total", () => {
  const navigation = renderDiary();
  fireEvent.press(screen.getByRole("button", { name: "Nutrition breakdown" }));
  expect(navigation.navigate).toHaveBeenCalledWith("Nutrition", { date });
});

it("copies a past day onto today after a confirmation", async () => {
  copyToToday.mockResolvedValue(3);
  renderDiary();

  fireEvent.press(screen.getByRole("button", { name: "Copy a day" }));
  expect(screen.getByText("Copy this day to today?")).toBeTruthy();
  expect(copyToToday).not.toHaveBeenCalled();
  fireEvent.press(screen.getByRole("button", { name: "Copy to today" }));

  expect(await screen.findByText("Added 3 foods to today.")).toBeTruthy();
  expect(copyToToday).toHaveBeenCalledTimes(1);
  expect(copyToToday).toHaveBeenCalledWith({ clientId: expect.any(String), fromDate: date });
  expect(copyToShownDay).not.toHaveBeenCalled();
  expect(screen.queryByText("Copy this day to today?")).toBeNull();
});

it("copies the day before onto today when today is on show", async () => {
  useAppStore.setState({ selectedDate: todayKey() });
  copyToShownDay.mockResolvedValue(0);
  renderDiary();

  fireEvent.press(screen.getByRole("button", { name: "Copy a day" }));
  fireEvent.press(screen.getByRole("button", { name: "Copy the day before" }));

  expect(await screen.findByText("That day has no food to copy.")).toBeTruthy();
  expect(copyToShownDay).toHaveBeenCalledWith({ clientId: expect.any(String), fromDate: shiftDateKey(todayKey(), -1) });
  expect(copyToToday).not.toHaveBeenCalled();
});

it("copies nothing on Cancel, and retries a failed copy with the same id", async () => {
  copyToToday.mockRejectedValueOnce(new Error("Reconnect to copy food from another day.")).mockResolvedValueOnce(1);
  renderDiary();

  fireEvent.press(screen.getByRole("button", { name: "Copy a day" }));
  fireEvent.press(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByText("Copy this day to today?")).toBeNull();
  expect(copyToToday).not.toHaveBeenCalled();

  fireEvent.press(screen.getByRole("button", { name: "Copy a day" }));
  fireEvent.press(screen.getByRole("button", { name: "Copy to today" }));
  expect(await screen.findByText("Reconnect to copy food from another day.")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "Copy to today" }));
  expect(await screen.findByText("Added 1 food to today.")).toBeTruthy();

  const ids = copyToToday.mock.calls.map(([source]) => source.clientId);
  expect(ids).toHaveLength(2);
  expect(ids[1]).toBe(ids[0]);
});

it("marks a quick add as an estimate and opens it in the quick add editor", () => {
  const quick: Meal = {
    id: "entry-quick",
    title: "Street food",
    mealType: "snack",
    capturedWith: "quick",
    capturedAt: `${date}T04:00:00.000Z`,
    entries: [{
      id: "entry-quick",
      userEdited: false,
      foodItem: {
        id: "entry-quick", name: "Street food", servingSize: "Estimate", quantity: 1,
        nutrition: { ...emptyNutrition(), calories: 400 }, confidence: 1, provenance: ["manual_entry"]
      }
    }]
  };
  setMeals([breakfast, quick]);
  const navigation = renderDiary();

  expect(screen.getByText("Estimate")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "Street food, Estimate, 400 kcal" }));
  expect(navigation.navigate).toHaveBeenCalledWith("QuickAdd", {
    date, mealType: "snack", mealId: "entry-quick", entryId: "entry-quick"
  });
});

it("shows an entry that waits for a connection as not synced and does not open it", async () => {
  const waiting: Meal = {
    ...breakfast,
    id: "pending:1",
    mealType: "dinner",
    pendingSync: true,
    entries: [{ ...breakfast.entries[0], id: "pending:1" }]
  };
  setMeals([waiting]);
  const navigation = renderDiary();

  expect(screen.getByText("Not synced")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "Greek yogurt, 2%, 200 g, 146 kcal, not synced" }));
  await waitFor(() => expect(navigation.navigate).not.toHaveBeenCalled());
});

it("marks a pot share and opens it in the portion editor", () => {
  const pot: Meal = {
    id: "entry-pot",
    title: "Chicken adobo",
    mealType: "dinner",
    capturedWith: "pot",
    capturedAt: `${date}T11:00:00.000Z`,
    entries: [{
      id: "entry-pot",
      userEdited: false,
      foodItem: {
        id: "entry-pot", name: "Chicken adobo", servingSize: "1 g", quantity: 200, grams: 200, potId: "pot-1",
        nutrition: { ...emptyNutrition(), calories: 300 }, confidence: 1, provenance: ["nutrition_database"]
      }
    }]
  };
  setMeals([breakfast, pot]);
  const navigation = renderDiary();

  expect(screen.getByText("Shared pot")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: /^Chicken adobo, .*300 kcal$/ }));
  expect(navigation.navigate).toHaveBeenCalledWith("RecipePortion", {
    date, mealType: "dinner", mealId: "entry-pot", entryId: "entry-pot"
  });
});
