import { DiaryDay } from "@/repositories/diaryRepository";
import { mapDiaryDayToLog } from "@/hooks/useServerDayLog";

const entry: DiaryDay["entries"][number] = {
  id: "e1",
  clientId: "c1",
  userId: "u1",
  mealType: "lunch",
  foodNameSnapshot: "Protein bar",
  brandSnapshot: null,
  sourceSnapshot: {
    provider: null, externalId: null, datasetType: null, providerUpdatedAt: null,
    importedAt: null, verificationState: null, attribution: null, licenseCategory: null
  },
  quantity: "1.0000",
  calorieSnapshot: "210.000000",
  nutrientSnapshot: {},
  consumedAt: "2026-11-24T04:41:00.000Z",
  createdAt: "2026-11-24T04:41:00.000Z",
  updatedAt: "2026-11-24T04:41:00.000Z",
  kind: "quick_add",
  foodId: null,
  servingSnapshot: null,
  consumedGrams: null,
  consumedMilliliters: null
};

function day(entries: DiaryDay["entries"]): DiaryDay {
  return { localDate: "2026-11-24", entries, summary: { calorieTotal: "210", nutrientTotals: {}, goalSnapshot: {} } };
}

it("keeps the name of the assistant that made an entry", () => {
  const log = mapDiaryDayToLog(day([{ ...entry, assistant: { connectionId: "a1", name: "Claude" } }]), "2026-11-24");
  expect(log.meals[0]?.byAssistant).toBe("Claude");
});

it("leaves entries the person made, and days cached before assistants, unmarked", () => {
  const log = mapDiaryDayToLog(day([{ ...entry, assistant: null }, { ...entry, id: "e2" }]), "2026-11-24");
  expect(log.meals.map((meal) => meal.byAssistant)).toEqual([undefined, undefined]);
});
