import { fireEvent, render, screen } from "@testing-library/react-native";

import { defaultGoal } from "@/config/defaults";
import { useDayLog } from "@/hooks/useDayLog";
import { HomeScreen } from "@/screens/HomeScreen";
import { todayKey } from "@/services/dates";
import { emptyNutrition } from "@/services/nutritionMath";
import { useAppStore } from "@/store/useAppStore";
import { DailyLog, Meal, MealType } from "@/types/domain";

jest.mock("@/hooks/useDayLog", () => ({ useDayLog: jest.fn() }));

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

function setDay(meals: Meal[]) {
  const date = todayKey();
  const log: DailyLog = { date, meals, waterMl: 0, exercises: [] };
  const calories = meals.flatMap((m) => m.entries).reduce((sum, e) => sum + e.foodItem.nutrition.calories, 0);
  jest.mocked(useDayLog).mockReturnValue({
    date,
    log,
    totals: { ...emptyNutrition(), calories },
    remaining: defaultGoal.calories - calories,
    isLoading: false,
    isError: false,
    isOffline: false
  } as unknown as ReturnType<typeof useDayLog>);
}

function renderHome() {
  const navigation = { navigate: jest.fn() };
  render(<HomeScreen navigation={navigation} />);
  return navigation;
}

beforeEach(() => {
  jest.clearAllMocks();
  useAppStore.setState({ goal: { ...defaultGoal, calories: 2100 } });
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
