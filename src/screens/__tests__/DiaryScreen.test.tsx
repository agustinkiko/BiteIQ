import { fireEvent, render, screen } from "@testing-library/react-native";

import { defaultGoal } from "@/config/defaults";
import { useDayLog } from "@/hooks/useDayLog";
import { DiaryScreen } from "@/screens/DiaryScreen";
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

beforeEach(() => {
  jest.clearAllMocks();
  useAppStore.setState({ goal: defaultGoal, selectedDate: date });
  jest.mocked(useDayLog).mockImplementation(() => ({
    date: useAppStore.getState().selectedDate,
    log: { date, meals: [breakfast], waterMl: 0, exercises: [] },
    totals: { ...emptyNutrition(), calories: 203 },
    remaining: defaultGoal.calories - 203,
    isLoading: false,
    isError: false,
    isOffline: false
  }) as unknown as ReturnType<typeof useDayLog>);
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
