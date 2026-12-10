import { describe, expect, it } from "vitest";

import { addDays, mondayOf } from "../../src/modules/weight/dates.js";
import {
  estimateBurn,
  latestTrend,
  suggestTarget,
  trendSeries,
  type DailyIntake,
} from "../../src/modules/weight/trend.js";

const today = "2026-12-10";

function intakeDays(count: number, calories: number, endDaysAgo = 1): DailyIntake[] {
  return Array.from({ length: count }, (_, index) => ({
    localDate: addDays(today, -(endDaysAgo + index)),
    calories,
  }));
}

describe("trend weight", () => {
  it("moves 10% of the way to each day's scale weight", () => {
    const points = trendSeries([
      { localDate: "2026-12-01", weightKg: 80 },
      { localDate: "2026-12-02", weightKg: 81 },
    ]);

    expect(points).toEqual([
      { localDate: "2026-12-01", weightKg: 80, trendKg: 80 },
      { localDate: "2026-12-02", weightKg: 81, trendKg: 80.1 },
    ]);
  });

  it("fills a gap with a straight line between the weigh-ins around it", () => {
    const points = trendSeries([
      { localDate: "2026-12-01", weightKg: 80 },
      { localDate: "2026-12-03", weightKg: 79 },
    ]);

    // Dec 2 reads 79.5 on the line: 80 + 0.1 × (79.5 − 80) = 79.95.
    // Dec 3: 79.95 + 0.1 × (79 − 79.95) = 79.855.
    expect(points).toEqual([
      { localDate: "2026-12-01", weightKg: 80, trendKg: 80 },
      { localDate: "2026-12-02", weightKg: null, trendKg: 79.95 },
      { localDate: "2026-12-03", weightKg: 79, trendKg: 79.855 },
    ]);
  });

  it("lets a one-day water swing move the trend only a tenth as far", () => {
    const steady = Array.from({ length: 10 }, (_, index) => ({ localDate: addDays("2026-12-01", index), weightKg: 80 }));
    const points = trendSeries([...steady, { localDate: "2026-12-11", weightKg: 81.5 }]);

    expect(points.at(-1)?.trendKg).toBe(80.15);
  });

  it("reports the trend's change over the last 7 days", () => {
    const daily = Array.from({ length: 15 }, (_, index) => ({ localDate: addDays("2026-12-01", index), weightKg: 80 - index * 0.1 }));
    const points = trendSeries(daily);
    const latest = latestTrend(points);

    const weekAgo = points.find((point) => point.localDate === "2026-12-08")!;
    expect(latest).toEqual({
      localDate: "2026-12-15",
      trendKg: points.at(-1)!.trendKg,
      changeKg7d: Math.round((points.at(-1)!.trendKg - weekAgo.trendKg) * 1000) / 1000,
    });
    expect(latestTrend(trendSeries([{ localDate: "2026-12-01", weightKg: 80 }]))?.changeKg7d).toBeNull();
  });
});

describe("burn estimate", () => {
  it("says what is missing in countable steps until there is enough data", () => {
    const estimate = estimateBurn({
      today,
      intake: intakeDays(9, 2000),
      weighIns: [{ localDate: "2026-12-05", weightKg: 80 }],
      formulaBurnKcal: 2400,
    });

    expect(estimate).toEqual({
      status: "not_enough_data",
      missing: [
        { kind: "weigh_ins", count: 1, onOrAfter: "2026-12-15" },
        { kind: "logged_days", count: 1 },
      ],
      averageIntakeKcal: 2000,
      loggedDays: 9,
      weighIns: 1,
    });
  });

  it("asks for two weigh-ins when there are none in the last 4 weeks", () => {
    const estimate = estimateBurn({
      today,
      intake: intakeDays(20, 2000),
      weighIns: [{ localDate: "2026-11-01", weightKg: 80 }],
      formulaBurnKcal: 2400,
    });

    expect(estimate).toMatchObject({
      status: "not_enough_data",
      missing: [{ kind: "weigh_ins", count: 2, onOrAfter: null }],
    });
  });

  it("ignores today's partial intake and days with nothing logged", () => {
    const estimate = estimateBurn({
      today,
      intake: [...intakeDays(9, 2000), { localDate: today, calories: 500 }, { localDate: addDays(today, -15), calories: 0 }],
      weighIns: [],
      formulaBurnKcal: null,
    });

    expect(estimate).toMatchObject({ status: "not_enough_data", loggedDays: 9, averageIntakeKcal: 2000 });
  });

  it("is intake minus the trend change at 7,700 kcal per kg, over the days between weigh-ins", () => {
    // A steady loss of 0.1 kg a day, weighed every day for 20 days.
    const weighIns = Array.from({ length: 21 }, (_, index) => ({ localDate: addDays(today, index - 20), weightKg: 80 - index * 0.1 }));

    const estimate = estimateBurn({ today, intake: intakeDays(20, 2000), weighIns, formulaBurnKcal: null });

    // On a line falling s = 0.1 kg a day, the trend trails by 0.9 × (1 − 0.9^n) kg after n days.
    // After 20 days: 78 + 0.9 × (1 − 0.9^20) = 78.7906, a change of −1.2094 kg.
    // Burn = 2,000 + 1.2094 × 7,700 ÷ 20 = 2,465.6 kcal.
    expect(estimate).toMatchObject({
      status: "ready",
      burnKcal: 2466,
      measuredBurnKcal: 2466,
      formulaBurnKcal: null,
      averageIntakeKcal: 2000,
      loggedDays: 20,
      trendChangeKg: -1.209,
      weeklyRateKg: -0.423,
      fromDate: addDays(today, -20),
      toDate: today,
    });
  });

  it("averages the measured burn half and half with the formula burn", () => {
    const estimate = estimateBurn({
      today,
      intake: intakeDays(14, 2000),
      weighIns: [{ localDate: addDays(today, -14), weightKg: 80 }, { localDate: today, weightKg: 80 }],
      formulaBurnKcal: 2400,
    });

    // Steady weight: measured burn = intake = 2,000. (2,000 + 2,400) ÷ 2 = 2,200.
    expect(estimate).toMatchObject({ status: "ready", measuredBurnKcal: 2000, burnKcal: 2200 });
  });

  it("holds an odd measured burn within 30% of the formula before averaging", () => {
    const estimate = estimateBurn({
      today,
      intake: intakeDays(14, 1000),
      weighIns: [{ localDate: addDays(today, -14), weightKg: 80 }, { localDate: today, weightKg: 80 }],
      formulaBurnKcal: 2500,
    });

    // Measured 1,000 is held at 70% of 2,500 = 1,750. (1,750 + 2,500) ÷ 2 = 2,125.
    expect(estimate).toMatchObject({ status: "ready", measuredBurnKcal: 1000, burnKcal: 2125 });
  });
});

describe("suggested target", () => {
  it("keeps the goal's pace on the new burn, moving at most 150 kcal a week", () => {
    // 0.5 kg a week = 550 kcal a day under the burn.
    expect(suggestTarget({ burnKcal: 2575, goalWeeklyRateKg: -0.5, currentTargetKcal: 2100 })).toBe(2025);
    expect(suggestTarget({ burnKcal: 2310, goalWeeklyRateKg: -0.5, currentTargetKcal: 2100 })).toBe(1950);
    expect(suggestTarget({ burnKcal: 2600, goalWeeklyRateKg: 0, currentTargetKcal: 2100 })).toBe(2250);
  });

  it("keeps the current target when the difference is under 25 kcal", () => {
    expect(suggestTarget({ burnKcal: 2120, goalWeeklyRateKg: 0, currentTargetKcal: 2100 })).toBe(2100);
  });

  it("never suggests under 1,200 kcal", () => {
    expect(suggestTarget({ burnKcal: 1450, goalWeeklyRateKg: -0.5, currentTargetKcal: 1250 })).toBe(1200);
  });
});

describe("check-in week", () => {
  it("starts on the Monday on or before the day", () => {
    expect(mondayOf("2026-12-07")).toBe("2026-12-07");
    expect(mondayOf("2026-12-10")).toBe("2026-12-07");
    expect(mondayOf("2026-12-13")).toBe("2026-12-07");
    expect(mondayOf("2026-12-14")).toBe("2026-12-14");
  });
});
