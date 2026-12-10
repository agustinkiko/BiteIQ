import { CheckIn, MissingData } from "@/repositories/weightRepository";
import { fromDateKey } from "@/services/dates";
import { kilogramsFromPounds, poundsFromKilograms } from "@/services/goalPresentation";

export type WeightUnit = "kg" | "lb";

export function weightUnit(measurementSystem: string | undefined): WeightUnit {
  return measurementSystem === "imperial" ? "lb" : "kg";
}

/** A weight in the person's unit, to one decimal. */
export function toUnit(kilograms: number, unit: WeightUnit): number {
  return round1(unit === "lb" ? poundsFromKilograms(kilograms) : kilograms);
}

export function toKilograms(value: number, unit: WeightUnit): number {
  return unit === "lb" ? kilogramsFromPounds(value) : value;
}

/** "78.6 kg" */
export function formatWeight(kilograms: number, unit: WeightUnit): string {
  return `${toUnit(kilograms, unit).toFixed(1)} ${unit}`;
}

/** "−0.4 kg", "+0.2 lb", "0.0 kg". */
export function formatWeightChange(kilograms: number, unit: WeightUnit): string {
  const value = toUnit(kilograms, unit);
  const sign = value > 0 ? "+" : value < 0 ? "−" : "";
  return `${sign}${Math.abs(value).toFixed(1)} ${unit}`;
}

export function formatKcal(value: number): string {
  return Math.round(value).toLocaleString("en-US");
}

/** "Mon, Dec 14" */
export function formatDay(key: string): string {
  return fromDateKey(key).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}

/** "Dec 7" */
export function formatMonthDay(key: string): string {
  return fromDateKey(key).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/** What the burn estimate still needs, one plain sentence per gap. */
export function missingDataLines(missing: MissingData[]): string[] {
  return missing.map((gap) => {
    if (gap.kind === "logged_days") {
      return `Log your food on ${gap.count} more ${gap.count === 1 ? "day" : "days"}.`;
    }
    if (gap.onOrAfter) return `Log your weight again on or after ${formatDay(gap.onOrAfter)}.`;
    return "Log your weight 2 times, at least 10 days apart.";
  });
}

/**
 * "You're losing a little slower than your 0.5 kg/week goal. Based on 21 days
 * of logs and your weight trend, your real burn is about 2,310 kcal."
 */
export function checkInExplanation(checkIn: CheckIn, unit: WeightUnit): string | undefined {
  const { estimate } = checkIn;
  if (estimate.status !== "ready") return undefined;
  const basis = `Based on ${estimate.loggedDays} days of logs and your weight trend, your real burn is about ${formatKcal(estimate.burnKcal)} kcal.`;
  return `${paceSentence(checkIn.goalType, checkIn.goalWeeklyRateKg, estimate.weeklyRateKg, unit)} ${basis}`;
}

function paceSentence(goalType: CheckIn["goalType"], goalRateKg: number, actualRateKg: number, unit: WeightUnit): string {
  const actual = formatRate(actualRateKg, unit);
  if (goalType === "maintain") {
    if (Math.abs(actualRateKg) < 0.1) return "Your weight is steady, as you planned.";
    return `You're ${actualRateKg < 0 ? "losing" : "gaining"} about ${actual}. Your goal is to maintain.`;
  }
  const goal = formatRate(goalRateKg, unit);
  const verb = goalType === "lose" ? "losing" : "gaining";
  const wrongWay = goalType === "lose" ? actualRateKg > 0.05 : actualRateKg < -0.05;
  if (wrongWay) return `Your trend is going ${actualRateKg > 0 ? "up" : "down"} about ${actual}. Your goal is ${verb} ${goal}.`;
  // Positive when the trend moves the goal's way faster than planned.
  const ahead = goalType === "lose" ? goalRateKg - actualRateKg : actualRateKg - goalRateKg;
  if (Math.abs(ahead) < 0.1) return `You're on pace with your ${goal} goal.`;
  const amount = Math.abs(ahead) < 0.25 ? "a little " : "";
  return `You're ${verb} ${amount}${ahead > 0 ? "faster" : "slower"} than your ${goal} goal.`;
}

/** "0.25 kg/week": paces come in quarter kilograms, so two decimals. */
function formatRate(kilogramsPerWeek: number, unit: WeightUnit): string {
  const value = Math.abs(unit === "lb" ? poundsFromKilograms(kilogramsPerWeek) : kilogramsPerWeek);
  return `${Math.round(value * 100) / 100} ${unit}/week`;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}
