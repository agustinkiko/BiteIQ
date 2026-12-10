import { ApiError, ErrorCode } from "../../errors.js";
import { calculateGoal } from "../goals/calculator.js";
import type { CalculatedGoal, GoalInput } from "../goals/contracts.js";
import type { GoalsRepository } from "../goals/repository.js";
import { calculationInput, storedGoalAsInput } from "../goals/routes.js";
import type { AnswerCheckInInput, CheckInDto } from "./contracts.js";
import { addDays, localDateAt, mondayOf } from "./dates.js";
import type { GoalChange, WeightRepository } from "./repository.js";
import {
  BURN_WINDOW_DAYS,
  estimateBurn,
  latestTrend,
  suggestTarget,
  trendSeries,
} from "./trend.js";

type Goal = NonNullable<Awaited<ReturnType<GoalsRepository["getGoal"]>>>;
type Profile = NonNullable<Awaited<ReturnType<GoalsRepository["getProfile"]>>>;
type Repositories = { goals: GoalsRepository; weight: WeightRepository };
type CheckInContext = { checkIn: CheckInDto; goal: Goal; profile: Profile; now: Date };

/** This week's check-in, or null before the person has a profile and a goal. */
export async function loadCheckIn(
  repositories: Repositories,
  userId: string,
  now: Date,
): Promise<CheckInContext | null> {
  const profile = await repositories.goals.getProfile(userId);
  const goal = await repositories.goals.getGoal(userId);
  if (!profile || !goal) return null;

  const today = localDateAt(now, profile.timezone);
  const weekStart = mondayOf(today);
  const windowStart = addDays(today, -(BURN_WINDOW_DAYS - 1));
  const weights = await repositories.weight.weightsUpTo(userId, today);
  const intake = await repositories.weight.intake(userId, { from: windowStart, to: addDays(today, -1) });
  const answer = await repositories.weight.checkInAnswer(userId, weekStart);
  const currentTargetKcal = Number(goal.calorieTargetKcal);
  const goalWeeklyRateKg = Number(goal.weeklyRateKg ?? 0);
  const estimate = estimateBurn({
    today,
    intake,
    weighIns: weights,
    formulaBurnKcal: formulaBurn(profile, goal, now),
  });
  const points = trendSeries(weights);
  const proteinTarget = Number(goal.proteinTargetG);
  const lastWeek = addDays(today, -7);

  return {
    goal,
    profile,
    now,
    checkIn: {
      weekStart,
      today,
      adaptive: goal.adaptiveTarget,
      due: goal.adaptiveTarget && answer === null,
      answer,
      currentTargetKcal,
      goalType: goal.goalType === "lose" || goal.goalType === "gain" ? goal.goalType : "maintain",
      goalWeeklyRateKg,
      trend: latestTrend(points),
      points: points.filter((point) => point.localDate >= windowStart),
      estimate,
      suggestedTargetKcal: estimate.status === "ready"
        ? suggestTarget({ burnKcal: estimate.burnKcal, goalWeeklyRateKg, currentTargetKcal })
        : null,
      protein: {
        daysHit: intake.filter(
          (day) => day.localDate >= lastWeek && proteinTarget > 0 && day.proteinG >= proteinTarget,
        ).length,
        days: 7,
      },
    },
  };
}

/**
 * Records Accept or Keep for this week. Accept saves the suggested target
 * the way the Goals screen saves a typed one: a manual calorie target with
 * the macro split kept as percentages, so grams follow the new calories.
 */
export async function answerCheckIn(
  repositories: Repositories,
  context: CheckInContext,
  input: AnswerCheckInInput,
) {
  const { checkIn, goal, profile, now } = context;
  if (input.weekStart !== checkIn.weekStart) {
    throw new ApiError(409, ErrorCode.CHECK_IN_CHANGED, "This check-in is from another week. Open it again.");
  }
  if (checkIn.answer) return checkIn.answer;

  const trendWeightKg = checkIn.trend?.trendKg ?? null;
  const burnEstimateKcal = checkIn.estimate.status === "ready" ? checkIn.estimate.burnKcal : null;
  const record = {
    weekStart: checkIn.weekStart,
    previousTargetKcal: checkIn.currentTargetKcal,
    suggestedTargetKcal: checkIn.suggestedTargetKcal,
    burnEstimateKcal,
    trendWeightKg,
  };
  if (input.choice === "keep") {
    return repositories.weight.answerCheckIn(
      goal.userId,
      { ...record, choice: "keep", newTargetKcal: checkIn.currentTargetKcal },
      null,
    );
  }

  if (checkIn.suggestedTargetKcal === null || Math.abs(checkIn.suggestedTargetKcal - input.targetKcal) > 0.5) {
    throw new ApiError(409, ErrorCode.CHECK_IN_CHANGED, "The suggestion changed. Look at it again before you accept.");
  }
  const change = acceptedGoal(goal, profile, checkIn.suggestedTargetKcal, now);
  return repositories.weight.answerCheckIn(
    goal.userId,
    { ...record, choice: "accept", newTargetKcal: checkIn.suggestedTargetKcal },
    change,
  );
}

/**
 * The goal with the person's own calorie target, macros kept as the split the
 * Goals screen shows. The Goals screen, an accepted check-in and an assistant
 * all save a typed target this way.
 */
export function ownTargetGoalInput(goal: Goal, targetKcal: number): GoalInput {
  return {
    ...storedGoalAsInput(goal),
    targetMode: "percentage",
    macros: macroPercentages(goal),
    manualCalorieTargetKcal: targetKcal,
  };
}

function acceptedGoal(goal: Goal, profile: Profile, targetKcal: number, now: Date): GoalChange {
  const input = ownTargetGoalInput(goal, targetKcal);
  const calculated: CalculatedGoal = calculateGoal(calculationInput(profile, input, now));
  const unconfirmed = calculated.warnings.filter((warning) => !goal.warnings.includes(warning));
  if (unconfirmed.length > 0) {
    throw new ApiError(400, ErrorCode.INVALID_INPUT, "Change this target on the Goals screen, where you can review the warning.");
  }
  return { input, calculated, dateOfBirth: profile.dateOfBirth };
}

/** The split the Goals screen shows: stored percentages, or grams turned into percentages of the target. */
function macroPercentages(goal: Goal): GoalInput["macros"] {
  const audit = goal.equationInputs as { macros?: GoalInput["macros"] };
  if (goal.targetMode === "percentage" && audit.macros) return audit.macros;
  const calories = Number(goal.calorieTargetKcal);
  const protein = Math.round((Number(goal.proteinTargetG) * 4 * 100) / calories);
  const fat = Math.round((Number(goal.fatTargetG) * 9 * 100) / calories);
  return { protein, fat, carbohydrate: 100 - protein - fat };
}

/** Today's formula burn for the latest weight. Null when the formula has no answer (no biological sex). */
function formulaBurn(profile: Profile, goal: Goal, now: Date): number | null {
  try {
    const tdee = Number(calculateGoal(calculationInput(profile, storedGoalAsInput(goal), now)).tdeeKcal);
    return tdee > 0 ? tdee : null;
  } catch {
    return null;
  }
}
