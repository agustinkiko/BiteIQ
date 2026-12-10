import { addDays, daysBetween } from "./dates.js";

export type WeighInValue = { localDate: string; weightKg: number };
export type DailyIntake = { localDate: string; calories: number };

/** One day on the trend line. `weightKg` is the scale reading, null on a day with no weigh-in. */
export type TrendPoint = {
  localDate: string;
  weightKg: number | null;
  trendKg: number;
};

export type MissingData =
  | { kind: "logged_days"; count: number }
  /** `onOrAfter` is set when one more weigh-in, on or after that date, is enough. */
  | { kind: "weigh_ins"; count: number; onOrAfter: string | null };

export type BurnEstimate =
  | {
      status: "ready";
      burnKcal: number;
      measuredBurnKcal: number;
      formulaBurnKcal: number | null;
      averageIntakeKcal: number;
      loggedDays: number;
      trendChangeKg: number;
      /** The trend's pace over the window, in kg a week. Negative is a loss. */
      weeklyRateKg: number;
      fromDate: string;
      toDate: string;
    }
  | {
      status: "not_enough_data";
      missing: MissingData[];
      averageIntakeKcal: number | null;
      loggedDays: number;
      weighIns: number;
    };

/** Days of history the burn estimate reads: the last 4 weeks, today included. */
export const BURN_WINDOW_DAYS = 28;
export const MIN_LOGGED_DAYS = 10;
export const MIN_WEIGH_IN_SPAN_DAYS = 10;
export const KCAL_PER_KG = 7700;
/** A suggestion never goes below this, the usual floor for an unsupervised diet. */
export const MIN_SUGGESTED_TARGET_KCAL = 1200;
/** The most one check-in moves the target, up or down. */
export const MAX_WEEKLY_TARGET_STEP_KCAL = 150;

// Trend weight is an exponentially weighted moving average of the daily scale
// weight: trend[d] = trend[d-1] + 0.1 × (scale[d] − trend[d-1]), starting at the
// first weigh-in. A day of water weight 1 kg over the line moves the trend only
// 0.1 kg, while a real change shows within about two weeks. A day with no
// weigh-in uses a straight line between the weigh-ins around it, so a gap reads
// as steady change rather than "no change".
const TREND_SMOOTHING = 0.1;

/** The trend for every day from the first weigh-in to the last, in kg to 3 decimals. */
export function trendSeries(weighIns: WeighInValue[]): TrendPoint[] {
  return exactTrend(weighIns).map((point) => ({ ...point, trendKg: roundKg(point.trendKg) }));
}

function exactTrend(weighIns: WeighInValue[]): TrendPoint[] {
  const sorted = [...weighIns].sort((a, b) => a.localDate.localeCompare(b.localDate));
  const first = sorted[0];
  if (!first) return [];

  const points: TrendPoint[] = [
    { localDate: first.localDate, weightKg: first.weightKg, trendKg: first.weightKg },
  ];
  let trend = first.weightKg;
  for (let index = 1; index < sorted.length; index += 1) {
    const previous = sorted[index - 1]!;
    const next = sorted[index]!;
    const gap = daysBetween(previous.localDate, next.localDate);
    for (let step = 1; step <= gap; step += 1) {
      const scale = previous.weightKg + ((next.weightKg - previous.weightKg) * step) / gap;
      trend += TREND_SMOOTHING * (scale - trend);
      points.push({
        localDate: addDays(previous.localDate, step),
        weightKg: step === gap ? next.weightKg : null,
        trendKg: trend,
      });
    }
  }
  return points;
}

/**
 * Real daily burn from logged food and the weight trend:
 * burn = average daily intake − trend change (kg) × 7,700 kcal ÷ days.
 *
 * It reads the last 28 days. Intake counts only days with food logged, and not
 * today, which is not over yet. It needs at least 10 logged days and at least
 * 2 weigh-ins 10 or more days apart in the window.
 *
 * One odd week must not swing the target far, so the measured burn is first
 * held within 30% of the formula burn (and 1,200 to 5,000 kcal), then averaged
 * half and half with the formula burn. With no formula burn (no biological sex
 * on the profile) only the 1,200 to 5,000 kcal limit applies.
 */
export function estimateBurn(input: {
  today: string;
  intake: DailyIntake[];
  weighIns: WeighInValue[];
  formulaBurnKcal: number | null;
}): BurnEstimate {
  const windowStart = addDays(input.today, -(BURN_WINDOW_DAYS - 1));
  const yesterday = addDays(input.today, -1);
  const loggedDays = input.intake.filter(
    (day) => day.calories > 0 && day.localDate >= windowStart && day.localDate <= yesterday,
  );
  const averageIntakeKcal = loggedDays.length
    ? Math.round(loggedDays.reduce((sum, day) => sum + day.calories, 0) / loggedDays.length)
    : null;
  const history = input.weighIns.filter((weighIn) => weighIn.localDate <= input.today);
  const inWindow = history
    .filter((weighIn) => weighIn.localDate >= windowStart)
    .sort((a, b) => a.localDate.localeCompare(b.localDate));
  const firstInWindow = inWindow[0];
  const lastInWindow = inWindow[inWindow.length - 1];
  const spanDays = firstInWindow && lastInWindow
    ? daysBetween(firstInWindow.localDate, lastInWindow.localDate)
    : 0;

  const missing: MissingData[] = [];
  if (!firstInWindow) {
    missing.push({ kind: "weigh_ins", count: 2, onOrAfter: null });
  } else if (spanDays < MIN_WEIGH_IN_SPAN_DAYS) {
    missing.push({
      kind: "weigh_ins",
      count: 1,
      onOrAfter: addDays(firstInWindow.localDate, MIN_WEIGH_IN_SPAN_DAYS),
    });
  }
  if (loggedDays.length < MIN_LOGGED_DAYS) {
    missing.push({ kind: "logged_days", count: MIN_LOGGED_DAYS - loggedDays.length });
  }
  if (missing.length > 0 || !firstInWindow || !lastInWindow || averageIntakeKcal === null) {
    return {
      status: "not_enough_data",
      missing,
      averageIntakeKcal,
      loggedDays: loggedDays.length,
      weighIns: inWindow.length,
    };
  }

  const trend = exactTrend(history);
  const trendOn = (date: string) => trend.find((point) => point.localDate === date)!.trendKg;
  const trendChangeKg = trendOn(lastInWindow.localDate) - trendOn(firstInWindow.localDate);
  const measured = averageIntakeKcal - (trendChangeKg * KCAL_PER_KG) / spanDays;
  const formula = input.formulaBurnKcal !== null && input.formulaBurnKcal > 0
    ? input.formulaBurnKcal
    : null;
  const lower = Math.max(1200, formula === null ? 0 : formula * 0.7);
  const upper = Math.min(5000, formula === null ? Infinity : formula * 1.3);
  const held = clamp(measured, lower, upper);
  const burn = formula === null ? held : (held + formula) / 2;

  return {
    status: "ready",
    burnKcal: Math.round(burn),
    measuredBurnKcal: Math.round(measured),
    formulaBurnKcal: formula === null ? null : Math.round(formula),
    averageIntakeKcal,
    loggedDays: loggedDays.length,
    trendChangeKg: roundKg(trendChangeKg),
    weeklyRateKg: roundKg((trendChangeKg / spanDays) * 7),
    fromDate: firstInWindow.localDate,
    toDate: lastInWindow.localDate,
  };
}

/**
 * The target that keeps the person's goal and pace on the new burn:
 * burn + pace (kg a week) × 7,700 ÷ 7. It moves at most 150 kcal from the
 * current target in one check-in, never goes under 1,200 kcal, and is rounded
 * to 5 kcal. Under 25 kcal of difference keeps the current target.
 */
export function suggestTarget(input: {
  burnKcal: number;
  goalWeeklyRateKg: number;
  currentTargetKcal: number;
}): number {
  const ideal = input.burnKcal + (input.goalWeeklyRateKg * KCAL_PER_KG) / 7;
  const difference = ideal - input.currentTargetKcal;
  if (Math.abs(difference) < 25) return input.currentTargetKcal;
  const step = clamp(difference, -MAX_WEEKLY_TARGET_STEP_KCAL, MAX_WEEKLY_TARGET_STEP_KCAL);
  return Math.max(
    MIN_SUGGESTED_TARGET_KCAL,
    Math.round((input.currentTargetKcal + step) / 5) * 5,
  );
}

/** Trend now, and how far it moved over the last 7 days. */
export function latestTrend(points: TrendPoint[]): { localDate: string; trendKg: number; changeKg7d: number | null } | null {
  const last = points[points.length - 1];
  if (!last) return null;
  const weekAgo = addDays(last.localDate, -7);
  const start = points.find((point) => point.localDate >= weekAgo)!;
  return {
    localDate: last.localDate,
    trendKg: last.trendKg,
    changeKg7d: start === last ? null : roundKg(last.trendKg - start.trendKg),
  };
}

function clamp(value: number, lower: number, upper: number): number {
  return Math.min(upper, Math.max(lower, value));
}

function roundKg(value: number): number {
  return Math.round(value * 1000) / 1000;
}
