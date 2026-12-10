import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import { useDayLog } from "@/hooks/useDayLog";
import { QuickAddScreen } from "@/screens/QuickAddScreen";
import { emptyNutrition } from "@/services/nutritionMath";
import { Meal } from "@/types/domain";
import { RootStackParamList } from "@/types/navigation";

jest.mock("@/hooks/useDayLog", () => ({ useDayLog: jest.fn() }));

const logged: Meal = {
  id: "entry-quick",
  title: "Street food",
  mealType: "snack",
  capturedWith: "quick",
  capturedAt: "2026-09-19T04:00:00.000Z",
  entries: [
    {
      id: "entry-quick",
      userEdited: false,
      foodItem: {
        id: "entry-quick",
        name: "Street food",
        servingSize: "Estimate",
        quantity: 1,
        nutrition: { ...emptyNutrition(), calories: 400, proteinGrams: 12, provenance: ["manual_entry"] },
        confidence: 1,
        provenance: ["manual_entry"]
      }
    }
  ]
};

const createQuickAdd = jest.fn();
const updateQuickAdd = jest.fn();
const deleteEntry = jest.fn();

function renderQuickAdd(params: Partial<RootStackParamList["QuickAdd"]> = {}, meals: Meal[] = []) {
  jest.mocked(useDayLog).mockReturnValue({
    log: { meals }, isLoading: false, createQuickAdd, updateQuickAdd, deleteEntry
  } as unknown as ReturnType<typeof useDayLog>);
  const navigation = { navigate: jest.fn(), goBack: jest.fn() };
  render(
    <QuickAddScreen
      navigation={navigation as never}
      route={{ key: "quick-add", name: "QuickAdd", params: { date: "2026-09-19", mealType: "dinner", ...params } } as never}
    />
  );
  return navigation;
}

beforeEach(() => {
  jest.clearAllMocks();
  createQuickAdd.mockResolvedValue({ queued: false, day: {} });
  updateQuickAdd.mockResolvedValue({});
  deleteEntry.mockResolvedValue({});
});

it("saves calories alone, with no name and no macros", async () => {
  const navigation = renderQuickAdd();
  expect(useDayLog).toHaveBeenCalledWith("2026-09-19");

  fireEvent.changeText(screen.getByLabelText("Calories"), "350");
  fireEvent.press(screen.getByRole("button", { name: "Add to dinner" }));

  await waitFor(() => expect(navigation.navigate).toHaveBeenCalledWith("MainTabs"));
  expect(createQuickAdd).toHaveBeenCalledTimes(1);
  expect(createQuickAdd).toHaveBeenCalledWith({ calories: 350, mealType: "dinner" });
});

it("starts the name from a search that found nothing and sends the macros that were filled in", async () => {
  renderQuickAdd({ name: "kwek kwek" });
  expect(screen.getByLabelText("What was it? (optional)").props.value).toBe("kwek kwek");

  fireEvent.changeText(screen.getByLabelText("Calories"), "180,5");
  fireEvent.changeText(screen.getByLabelText("Protein"), "6");
  fireEvent.changeText(screen.getByLabelText("Fat"), "0");
  fireEvent.press(screen.getByRole("button", { name: "Add to dinner" }));

  await waitFor(() => expect(createQuickAdd).toHaveBeenCalledTimes(1));
  expect(createQuickAdd).toHaveBeenCalledWith({
    name: "kwek kwek", calories: 180.5, proteinGrams: 6, fatGrams: 0, mealType: "dinner"
  });
});

it.each([
  ["", "Enter the calories, as a number above zero."],
  ["0", "Enter the calories, as a number above zero."],
  ["lots", "Enter the calories, as a number above zero."],
  ["20001", "Calories can be 20,000 at most."]
])("does not send calories of %p", async (calories, message) => {
  renderQuickAdd();
  fireEvent.changeText(screen.getByLabelText("Calories"), calories);
  fireEvent.press(screen.getByRole("button", { name: "Add to dinner" }));
  expect((await screen.findByRole("alert")).props.children).toBe(message);
  expect(createQuickAdd).not.toHaveBeenCalled();
});

it("does not send a macro that is not a number", async () => {
  renderQuickAdd();
  fireEvent.changeText(screen.getByLabelText("Calories"), "300");
  fireEvent.changeText(screen.getByLabelText("Carbs"), "some");
  fireEvent.press(screen.getByRole("button", { name: "Add to dinner" }));
  expect((await screen.findByRole("alert")).props.children).toBe(
    "Protein, carbs and fat must each be a number from 0 to 2,000 g."
  );
  expect(createQuickAdd).not.toHaveBeenCalled();
});

it("keeps the form open with the error when the save fails", async () => {
  createQuickAdd.mockRejectedValue(new Error("The server did not answer."));
  const navigation = renderQuickAdd();
  fireEvent.changeText(screen.getByLabelText("Calories"), "300");
  fireEvent.press(screen.getByRole("button", { name: "Add to dinner" }));
  expect((await screen.findByRole("alert")).props.children).toBe("The server did not answer.");
  expect(navigation.navigate).not.toHaveBeenCalled();
});

it("edits a logged quick add: the form starts from it and saves to the same entry", async () => {
  const navigation = renderQuickAdd({ mealType: "snack", mealId: "entry-quick", entryId: "entry-quick" }, [logged]);

  await waitFor(() => expect(screen.getByLabelText("Calories").props.value).toBe("400"));
  expect(screen.getByLabelText("What was it? (optional)").props.value).toBe("Street food");
  expect(screen.getByLabelText("Protein").props.value).toBe("12");
  expect(screen.getByLabelText("Carbs").props.value).toBe("");

  fireEvent.changeText(screen.getByLabelText("Calories"), "450");
  fireEvent.press(screen.getByRole("button", { name: "Dinner" }));
  fireEvent.press(screen.getByRole("button", { name: "Save changes" }));

  await waitFor(() => expect(navigation.goBack).toHaveBeenCalledTimes(1));
  expect(updateQuickAdd).toHaveBeenCalledWith("entry-quick", {
    name: "Street food", calories: 450, proteinGrams: 12, mealType: "dinner"
  });
  expect(createQuickAdd).not.toHaveBeenCalled();
});

it("deletes a logged quick add only after a confirmation", async () => {
  const navigation = renderQuickAdd({ mealType: "snack", mealId: "entry-quick", entryId: "entry-quick" }, [logged]);
  fireEvent.press(screen.getByRole("button", { name: "Delete entry" }));
  expect(deleteEntry).not.toHaveBeenCalled();
  fireEvent.press(screen.getByRole("button", { name: "Confirm delete" }));
  await waitFor(() => expect(navigation.goBack).toHaveBeenCalledTimes(1));
  expect(deleteEntry).toHaveBeenCalledWith("entry-quick");
});

it("says so when the entry to edit is gone", () => {
  renderQuickAdd({ mealId: "entry-gone", entryId: "entry-gone" }, [logged]);
  expect(screen.getByText("This entry is no longer in the diary.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
});
