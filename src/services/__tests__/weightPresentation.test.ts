import { CheckIn } from "@/repositories/weightRepository";
import { checkInExplanation, formatWeightChange } from "@/services/weightPresentation";

function checkIn(goalType: CheckIn["goalType"], goalWeeklyRateKg: number, weeklyRateKg: number): CheckIn {
  return {
    weekStart: "2026-12-07",
    today: "2026-12-10",
    adaptive: true,
    due: true,
    answer: null,
    currentTargetKcal: 2100,
    goalType,
    goalWeeklyRateKg,
    trend: null,
    points: [],
    estimate: {
      status: "ready",
      burnKcal: 2310,
      measuredBurnKcal: 2310,
      formulaBurnKcal: null,
      averageIntakeKcal: 2080,
      loggedDays: 21,
      trendChangeKg: 0,
      weeklyRateKg,
      fromDate: "2026-11-19",
      toDate: "2026-12-10"
    },
    suggestedTargetKcal: 2025,
    protein: { daysHit: 5, days: 7 }
  };
}

const basis = "Based on 21 days of logs and your weight trend, your real burn is about 2,310 kcal.";

describe("check-in explanation", () => {
  it.each([
    ["lose", -0.5, -0.45, "You're on pace with your 0.5 kg/week goal."],
    ["lose", -0.5, -0.35, "You're losing a little slower than your 0.5 kg/week goal."],
    ["lose", -0.5, -0.9, "You're losing faster than your 0.5 kg/week goal."],
    ["lose", -0.5, 0.2, "Your trend is going up about 0.2 kg/week. Your goal is losing 0.5 kg/week."],
    ["gain", 0.25, 0.1, "You're gaining a little slower than your 0.25 kg/week goal."],
    ["maintain", 0, 0.05, "Your weight is steady, as you planned."],
    ["maintain", 0, -0.3, "You're losing about 0.3 kg/week. Your goal is to maintain."]
  ] as const)("%s at %s kg a week, trend %s", (goalType, goal, actual, pace) => {
    expect(checkInExplanation(checkIn(goalType, goal, actual), "kg")).toBe(`${pace} ${basis}`);
  });
});

describe("weight change", () => {
  it("uses a real minus sign and the person's unit", () => {
    expect(formatWeightChange(-0.4, "kg")).toBe("−0.4 kg");
    expect(formatWeightChange(0.4, "lb")).toBe("+0.9 lb");
    expect(formatWeightChange(0, "kg")).toBe("0.0 kg");
  });
});
