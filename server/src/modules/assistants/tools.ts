import { randomUUID } from "node:crypto";

import { Decimal } from "decimal.js";
import { eq } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import { z } from "zod";

import type { BiteIqDatabase } from "../../db/client.js";
import { userGoals } from "../../db/schema/index.js";
import type { NutritionProviderRegistry } from "../../providers/nutrition/types.js";
import {
  localDateSchema,
  mealTypeSchema,
  type DiaryDayDto,
  type DiaryEntryDto,
  type MealType,
} from "../diary/contracts.js";
import {
  DiaryRepositoryError,
  type DiaryRepository,
  type EntryActor,
} from "../diary/repository.js";
import type { NutrientValues } from "../foods/contracts.js";
import { portionForMeasure } from "../foods/portions.js";
import type { CanonicalFood, FoodRepository } from "../foods/repository.js";
import { searchFoods } from "../foods/routes.js";
import { calculateGoal } from "../goals/calculator.js";
import { saveGoal, withWarnings, type GoalsRepository } from "../goals/repository.js";
import { calculationInput } from "../goals/routes.js";
import { ownTargetGoalInput } from "../weight/checkIn.js";
import { addDays } from "../weight/dates.js";
import type { WeightRepository } from "../weight/repository.js";
import {
  goalSnapshot,
  type AssistantsRepository,
  type Connection,
} from "./repository.js";
import { SCOPE_LABELS, type AssistantScope } from "./scopes.js";

export interface ToolContext {
  connection: Connection;
  db: BiteIqDatabase;
  diary: DiaryRepository;
  foods: FoodRepository;
  goals: GoalsRepository;
  weight: WeightRepository;
  assistants: AssistantsRepository;
  providers: NutritionProviderRegistry;
  log: FastifyBaseLogger;
  now: () => Date;
}

/** A tool answer the assistant can read and act on, not a server failure. */
export class ToolError extends Error {}

interface Tool<Input> {
  name: string;
  title: string;
  description: string;
  scope: AssistantScope;
  /** How a refusal reads on M5, after "Refused: ". */
  refusedAction: string;
  readOnly: boolean;
  /** Left out of tools/list until the connection has the scope. */
  listedOnlyWhenGranted?: boolean;
  input: z.ZodType<Input>;
  run: (context: ToolContext, input: Input) => Promise<unknown>;
}

const dateField = localDateSchema.describe("A day in YYYY-MM-DD. Leave it out for today.");
const mealField = mealTypeSchema.describe("breakfast, lunch, dinner or snack.");

function tool<Input>(definition: Tool<Input>): Tool<Input> {
  return definition;
}

const readDiaryDay = tool({
  name: "read_diary_day",
  title: "Read a diary day",
  description:
    "Every food logged on one day, by meal, with calories and macros, the day's totals and the calorie target. Entry ids here are what edit_entry and delete_entry take.",
  scope: "diary:read",
  refusedAction: "read the diary",
  readOnly: true,
  input: z.object({ date: dateField.optional() }).strict(),
  async run(context, input) {
    const timezone = await requireTimezone(context);
    const date = input.date ?? localDateOf(context.now(), timezone);
    const day = await context.diary.getDiary(context.connection.userId, date);
    const meals = new Set(day.entries.map((entry) => entry.mealType)).size;
    await logRead(context, "read_diary_day", `Read the diary for ${formatDate(date)}`,
      day.entries.length === 0 ? "nothing logged" : `${meals} ${meals === 1 ? "meal" : "meals"}`);
    return diaryDayResult(day);
  },
});

const dailyTotals = tool({
  name: "daily_totals",
  title: "Daily totals",
  description:
    "Calories and macros per day for a date range of up to 92 days, the average over logged days, and weekly averages (weeks start on Monday). Use it for trends.",
  scope: "diary:read",
  refusedAction: "read trends",
  readOnly: true,
  input: z.object({
    from: localDateSchema.describe("First day, YYYY-MM-DD."),
    to: localDateSchema.describe("Last day, YYYY-MM-DD.").optional(),
  }).strict(),
  async run(context, input) {
    const timezone = await requireTimezone(context);
    const to = input.to ?? localDateOf(context.now(), timezone);
    const span = daysBetween(input.from, to);
    if (span < 0) throw new ToolError("`from` must be on or before `to`.");
    if (span >= 92) throw new ToolError("Ask for 92 days or fewer.");
    const rows = (await context.diary.dailyTotals(context.connection.userId, input.from, to))
      .filter((row) => row.entryCount > 0);
    const days = rows.map((row) => ({
      date: row.localDate,
      calories: round1(row.calorieTotal),
      ...macros(row.nutrientTotals),
      entries: row.entryCount,
    }));
    const weeks = new Map<string, number[]>();
    for (const day of days) {
      const week = mondayOf(day.date);
      weeks.set(week, [...(weeks.get(week) ?? []), day.calories]);
    }
    const goal = await context.goals.getGoal(context.connection.userId);
    await logRead(context, "daily_totals", "Read daily totals",
      `${span + 1} days · ${formatDate(input.from)} to ${formatDate(to)}`);
    return {
      from: input.from,
      to,
      calorie_target: goal ? round1(goal.calorieTargetKcal) : null,
      days_logged: days.length,
      average_calories: days.length ? round1(average(days.map((day) => day.calories))) : null,
      weekly: [...weeks].map(([weekStart, calories]) => ({
        week_start: weekStart,
        days_logged: calories.length,
        average_calories: round1(average(calories)),
      })),
      days,
    };
  },
});

const searchFoodsTool = tool({
  name: "search_foods",
  title: "Search foods",
  description:
    "Find foods in the OpenBowl food database. Returns food ids for log_food, calories per 100 g (or 100 ml), and the serving sizes in grams.",
  scope: "meals:write",
  refusedAction: "search foods",
  readOnly: true,
  input: z.object({
    query: z.string().trim().min(1).max(200).describe("What to look for, for example \"chicken thigh\"."),
    limit: z.number().int().min(1).max(10).optional().describe("At most this many foods. Default 5."),
  }).strict(),
  async run(context, input) {
    const found = await searchFoods(
      { repository: context.foods, providers: context.providers, log: context.log },
      context.connection.userId,
      input.query,
      input.limit ?? 5,
    );
    return {
      foods: found.foods.map(foodResult),
      ...(found.warnings.length ? { warning: "The nutrition database is unavailable, so only foods already in OpenBowl are listed." } : {}),
    };
  },
});

const logFood = tool({
  name: "log_food",
  title: "Log a food",
  description:
    "Add a food from search_foods to a meal, by weight in grams. The entry is marked as made by this assistant, and the person can undo it.",
  scope: "meals:write",
  refusedAction: "add meals",
  readOnly: false,
  input: z.object({
    food_id: z.string().uuid().describe("An id from search_foods."),
    grams: z.number().positive().max(5000).describe("How much was eaten, in grams."),
    meal: mealField,
    date: dateField.optional(),
    time: timeField().optional(),
    request_id: z.string().uuid().optional().describe("Send the same id again on a retry, so the food is not added twice."),
  }).strict(),
  async run(context, input) {
    const food = await context.foods.getFoodById(input.food_id);
    if (!food) throw new ToolError("That food was not found. Search again.");
    const portion = portionForMeasure(food, { amount: String(input.grams), unit: "g" });
    if (!portion) {
      throw new ToolError(
        food.basisUnit === "ml"
          ? "This food is measured in millilitres, not grams. Pick another food."
          : "This food cannot be weighed in grams. Pick another food.",
      );
    }
    const consumedAt = await consumedAtFor(context, input.date, input.time);
    const calories = round0(portion.calories);
    const day = await diaryCall(() =>
      context.diary.createEntry(
        context.connection.userId,
        {
          clientId: input.request_id ?? randomUUID(),
          foodId: food.id,
          servingId: portion.servingId,
          quantity: portion.quantity,
          mealType: input.meal,
          consumedAt,
        },
        actor(context, "log_food", `Added ${input.meal} · ${formatKcal(calories)}`,
          `${food.name.toLowerCase()}, ${round1(input.grams)} g`),
      ),
    );
    return { logged: true, calories, day: diaryDayResult(day) };
  },
});

const quickAdd = tool({
  name: "quick_add",
  title: "Quick add calories",
  description:
    "Add a calorie number to a meal when no food in the database fits. It shows as an estimate in the diary, marked as made by this assistant.",
  scope: "meals:write",
  refusedAction: "add meals",
  readOnly: false,
  input: z.object({
    calories: z.number().positive().max(20000).describe("Calories, kcal."),
    meal: mealField,
    name: z.string().trim().min(1).max(80).optional().describe("A short name, for example \"Protein bar\"."),
    protein_g: z.number().min(0).max(2000).optional(),
    carbs_g: z.number().min(0).max(2000).optional(),
    fat_g: z.number().min(0).max(2000).optional(),
    date: dateField.optional(),
    time: timeField().optional(),
    request_id: z.string().uuid().optional().describe("Send the same id again on a retry, so it is not added twice."),
  }).strict(),
  async run(context, input) {
    const consumedAt = await consumedAtFor(context, input.date, input.time);
    const day = await diaryCall(() =>
      context.diary.createQuickAdd(
        context.connection.userId,
        {
          clientId: input.request_id ?? randomUUID(),
          calories: input.calories,
          mealType: input.meal,
          consumedAt,
          ...(input.name ? { name: input.name } : {}),
          ...(input.protein_g === undefined ? {} : { proteinGrams: input.protein_g }),
          ...(input.carbs_g === undefined ? {} : { carbohydrateGrams: input.carbs_g }),
          ...(input.fat_g === undefined ? {} : { fatGrams: input.fat_g }),
        },
        actor(context, "quick_add", `Added ${input.meal} · ${formatKcal(round0(input.calories))}`,
          `quick add${input.name ? `: ${input.name.toLowerCase()}` : ""}`),
      ),
    );
    return { logged: true, day: diaryDayResult(day) };
  },
});

const editEntry = tool({
  name: "edit_entry",
  title: "Edit an entry",
  description:
    "Change a logged entry: the grams or meal of a food, recipe portion or pot share, or the calories and name of a quick add. A pot share can only grow by what is left in the pot. Get entry ids from read_diary_day.",
  scope: "meals:write",
  refusedAction: "edit meals",
  readOnly: false,
  input: z.object({
    entry_id: z.string().uuid(),
    grams: z.number().positive().max(5000).optional().describe("New weight, for a food, recipe portion or pot share."),
    meal: mealField.optional(),
    calories: z.number().positive().max(20000).optional().describe("New calories, for a quick add."),
    name: z.string().trim().min(1).max(80).optional().describe("New name, for a quick add."),
  }).strict(),
  async run(context, input) {
    const userId = context.connection.userId;
    const found = await context.diary.findEntry(userId, input.entry_id);
    if (!found) throw new ToolError("That entry was not found.");
    const entry = found.entry;
    const meal = input.meal ?? entry.mealType;
    const before = round0(entry.calorieSnapshot);

    if (entry.kind === "quick_add") {
      if (input.grams !== undefined) throw new ToolError("A quick add has no weight. Change its calories.");
      const nutrients = entry.nutrientSnapshot;
      const calories = input.calories ?? Number(entry.calorieSnapshot);
      const name = input.name ?? entry.foodNameSnapshot;
      const day = await diaryCall(() =>
        context.diary.updateQuickAdd(
          userId,
          entry.id,
          {
            name,
            calories,
            mealType: meal,
            consumedAt: entry.consumedAt,
            ...optionalGrams("proteinGrams", nutrients.protein?.amount),
            ...optionalGrams("carbohydrateGrams", nutrients.carbohydrate?.amount),
            ...optionalGrams("fatGrams", nutrients.fat?.amount),
          },
          actor(context, "edit_entry", `Changed ${name.toLowerCase()} to ${formatKcal(round0(calories))}`,
            `${meal}, ${signedKcal(round0(calories) - before)}`),
        ),
      );
      if (!day) throw new ToolError("That entry was not found.");
      return { changed: true, day: diaryDayResult(day) };
    }

    if (input.calories !== undefined || input.name !== undefined) {
      throw new ToolError("Only a quick add has its own calories and name. Change the grams instead.");
    }

    if (entry.kind === "recipe" || entry.kind === "pot") {
      const grams = input.grams ?? Number(entry.consumedGrams);
      const what = input.grams === undefined
        ? `Moved ${entry.foodNameSnapshot.toLowerCase()} to ${meal}`
        : `Changed ${entry.foodNameSnapshot.toLowerCase()} to ${round1(grams)} g`;
      let changedCalories = before;
      const day = await diaryCall(() =>
        context.diary.updatePortion(
          userId,
          entry.id,
          { grams, mealType: meal, consumedAt: entry.consumedAt },
          {
            connectionId: context.connection.id,
            record: async (transaction, change) => {
              changedCalories = round0(change.after?.calorieSnapshot ?? "0");
              await actor(context, "edit_entry", what, `${meal}, ${signedKcal(changedCalories - before)}`)
                .record(transaction, change);
            },
          },
        ),
      );
      if (!day) throw new ToolError("That entry was not found.");
      return { changed: true, calories: changedCalories, day: diaryDayResult(day) };
    }
    if (!entry.foodId) throw new ToolError("This food is no longer in the database. Delete the entry and log it again.");
    const food = await context.foods.getFoodById(entry.foodId);
    if (!food) throw new ToolError("This food is no longer in the database. Delete the entry and log it again.");
    const portion = input.grams === undefined
      ? { servingId: entry.servingSnapshot.id, quantity: entry.quantity }
      : portionForMeasure(food, { amount: String(input.grams), unit: "g" });
    if (!portion) throw new ToolError("This food cannot be weighed in grams.");
    let changedCalories = before;
    const day = await diaryCall(() =>
      context.diary.updateEntry(
        userId,
        entry.id,
        {
          foodId: food.id,
          servingId: portion.servingId,
          quantity: portion.quantity,
          mealType: meal,
          consumedAt: entry.consumedAt,
        },
        {
          connectionId: context.connection.id,
          record: async (transaction, change) => {
            changedCalories = round0(change.after?.calorieSnapshot ?? "0");
            const what = input.grams === undefined
              ? `Moved ${food.name.toLowerCase()} to ${meal}`
              : `Changed ${food.name.toLowerCase()} to ${round1(input.grams)} g`;
            await context.assistants.recordActivity(transaction, {
              userId,
              connectionId: context.connection.id,
              tool: "edit_entry",
              outcome: "changed",
              summary: what,
              detail: `${meal}, ${signedKcal(changedCalories - before)}`,
              change: { kind: "entry", entryId: entry.id, before: change.before, after: change.after },
            });
          },
        },
      ),
    );
    if (!day) throw new ToolError("That entry was not found.");
    return { changed: true, calories: changedCalories, day: diaryDayResult(day) };
  },
});

const deleteEntry = tool({
  name: "delete_entry",
  title: "Delete an entry",
  description: "Remove a logged entry. Deleting a pot share gives its grams back to the pot. The person can undo it in OpenBowl.",
  scope: "meals:write",
  refusedAction: "delete meals",
  readOnly: false,
  input: z.object({ entry_id: z.string().uuid() }).strict(),
  async run(context, input) {
    const found = await context.diary.findEntry(context.connection.userId, input.entry_id);
    if (!found) throw new ToolError("That entry was not found.");
    const { entry } = found;
    const day = await diaryCall(() =>
      context.diary.deleteEntry(
        context.connection.userId,
        entry.id,
        actor(context, "delete_entry", `Deleted ${entry.foodNameSnapshot.toLowerCase()} from ${entry.mealType}`,
          signedKcal(-round0(entry.calorieSnapshot))),
      ),
    );
    if (!day) throw new ToolError("That entry was not found.");
    return { deleted: true, day: diaryDayResult(day) };
  },
});

const readGoals = tool({
  name: "read_goals",
  title: "Read goals",
  description: "The daily calorie target, macro targets in grams, goal type and weekly pace.",
  scope: "diary:read",
  refusedAction: "read goals",
  readOnly: true,
  input: z.object({}).strict(),
  async run(context) {
    const goal = await context.goals.getGoal(context.connection.userId);
    await logRead(context, "read_goals", "Read your goals",
      goal ? `${formatKcal(round0(goal.calorieTargetKcal))} target` : "no goal set");
    if (!goal) return { goal: null };
    return {
      goal: {
        calorie_target: round1(goal.calorieTargetKcal),
        protein_g: round1(goal.proteinTargetG),
        carbs_g: round1(goal.carbohydrateTargetG),
        fat_g: round1(goal.fatTargetG),
        goal_type: goal.goalType,
        weekly_rate_kg: goal.weeklyRateKg === null ? null : round1(goal.weeklyRateKg),
        own_number: goal.isManualCalorieTarget,
      },
    };
  },
});

const setCalorieTarget = tool({
  name: "set_calorie_target",
  title: "Change the calorie target",
  description:
    "Set the person's own daily calorie target, the way typing it on the Goals screen does. Macro targets keep their current percentage split. The Adaptive switch is left as it is. A target that would add a new warning is refused; the person must set it in the app.",
  scope: "goals:write",
  refusedAction: "change goal",
  readOnly: false,
  input: z.object({
    calories: z.number().int().min(800).max(10000).describe("The new daily target, kcal."),
  }).strict(),
  async run(context, input) {
    const userId = context.connection.userId;
    const profile = await context.goals.getProfile(userId);
    if (!profile) throw new ToolError("The person has not finished setting up OpenBowl.");
    return context.db.transaction(async (transaction) => {
      const [stored] = await transaction
        .select()
        .from(userGoals)
        .where(eq(userGoals.userId, userId))
        .limit(1)
        .for("update");
      if (!stored) throw new ToolError("The person has no goal yet. They set one in the app.");
      const goalInput = ownTargetGoalInput(withWarnings(stored), input.calories);
      let calculated;
      try {
        calculated = calculateGoal(calculationInput(profile, goalInput, context.now()));
      } catch (error) {
        throw new ToolError(error instanceof Error ? error.message : "That target cannot be used.");
      }
      const known = withWarnings(stored).warnings;
      if (calculated.warnings.some((warning) => !known.includes(warning))) {
        throw new ToolError(
          "That target is below the safe minimum. The person must set it themselves in OpenBowl, under Goals.",
        );
      }
      const saved = await saveGoal(transaction, userId, goalInput, calculated, profile.dateOfBirth);
      const was = round0(stored.calorieTargetKcal);
      await context.assistants.recordActivity(transaction, {
        userId,
        connectionId: context.connection.id,
        tool: "set_calorie_target",
        outcome: "changed",
        summary: `Changed calorie target to ${formatKcal(input.calories)}`,
        detail: `was ${formatKcal(was)}`,
        change: { kind: "goal", before: goalSnapshot(stored), after: goalSnapshot(saved) },
      });
      return {
        changed: true,
        calorie_target: round1(saved.calorieTargetKcal),
        protein_g: round1(saved.proteinTargetG),
        carbs_g: round1(saved.carbohydrateTargetG),
        fat_g: round1(saved.fatTargetG),
        previous_calorie_target: was,
      };
    });
  },
});

const readWeight = tool({
  name: "read_weight",
  title: "Read weight",
  description:
    "Weigh-ins in a date range of up to 366 days (default: the last 30 days), in kg, and the latest trend weight with its change over 7 days. The trend smooths day-to-day swings; use it for progress. display_unit says whether the person reads kg or lb.",
  scope: "weight:read",
  refusedAction: "read weight",
  readOnly: true,
  listedOnlyWhenGranted: true,
  input: z.object({
    from: localDateSchema.describe("First day, YYYY-MM-DD. Default: 29 days before `to`.").optional(),
    to: localDateSchema.describe("Last day, YYYY-MM-DD. Default: today.").optional(),
  }).strict(),
  async run(context, input) {
    const userId = context.connection.userId;
    const profile = await context.goals.getProfile(userId);
    if (!profile) throw new ToolError("The person has not finished setting up OpenBowl.");
    const to = input.to ?? localDateOf(context.now(), profile.timezone);
    const from = input.from ?? addDays(to, -29);
    const span = daysBetween(from, to);
    if (span < 0) throw new ToolError("`from` must be on or before `to`.");
    if (span >= 366) throw new ToolError("Ask for 366 days or fewer.");
    const [weighIns, latest] = await Promise.all([
      context.weight.listWeighIns(userId, { from, to }),
      context.weight.latestTrend(userId),
    ]);
    await logRead(context, "read_weight", `Read weight, ${formatDate(from)} to ${formatDate(to)}`,
      weighIns.length === 0 ? "no weigh-ins" : `${weighIns.length} ${weighIns.length === 1 ? "weigh-in" : "weigh-ins"}`);
    return {
      from,
      to,
      display_unit: profile.measurementSystem === "imperial" ? "lb" : "kg",
      weigh_ins: weighIns.map((weighIn) => ({ date: weighIn.localDate, weight_kg: round1(weighIn.weightKg) })),
      latest_trend: latest
        ? {
            date: latest.localDate,
            trend_kg: round1(latest.trendKg),
            change_kg_7d: latest.changeKg7d === null ? null : round1(latest.changeKg7d),
          }
        : null,
    };
  },
});

export const TOOLS: Tool<never>[] = [
  readDiaryDay,
  dailyTotals,
  searchFoodsTool,
  logFood,
  quickAdd,
  editEntry,
  deleteEntry,
  readGoals,
  setCalorieTarget,
  readWeight,
] as unknown as Tool<never>[];

/** The tools this connection sees. A refused tool stays listed so M5 can offer Allow. */
export function toolListing(scopes: readonly AssistantScope[]) {
  return TOOLS.filter(
    (definition) => !definition.listedOnlyWhenGranted || scopes.includes(definition.scope),
  ).map((definition) => {
    const inputSchema: Record<string, unknown> = { ...z.toJSONSchema(definition.input, { io: "input" }) };
    delete inputSchema.$schema;
    return {
      name: definition.name,
      title: definition.title,
      description: `${definition.description} Needs access to ${SCOPE_LABELS[definition.scope]}.`,
      inputSchema,
      annotations: {
        title: definition.title,
        readOnlyHint: definition.readOnly,
        destructiveHint: definition.name === "delete_entry" || definition.name === "set_calorie_target",
        idempotentHint: definition.readOnly,
        openWorldHint: false,
      },
    };
  });
}

export type ToolOutcome =
  | { ok: true; result: unknown }
  | { ok: false; message: string };

/** Runs one tool call, with the scope check and the activity record for a refusal. */
export async function callTool(
  context: ToolContext,
  definition: Tool<never>,
  rawArguments: unknown,
): Promise<ToolOutcome> {
  const scopes = await context.assistants.effectiveScopes(context.connection);
  if (!scopes.includes(definition.scope)) {
    await context.assistants.recordActivityNow({
      userId: context.connection.userId,
      connectionId: context.connection.id,
      tool: definition.name,
      outcome: "refused",
      summary: `Refused: ${definition.refusedAction}`,
      detail: "that access is off",
      missingScope: definition.scope,
    });
    return {
      ok: false,
      message: `This assistant has no access to ${SCOPE_LABELS[definition.scope]}. You can allow it in OpenBowl: Me, Assistants, See what assistants did.`,
    };
  }

  const parsed = (definition.input as z.ZodType<unknown>).safeParse(rawArguments ?? {});
  if (!parsed.success) {
    return {
      ok: false,
      message: parsed.error.issues
        .map((issue) => `${issue.path.join(".") || "arguments"}: ${issue.message}`)
        .join("; "),
    };
  }
  try {
    return { ok: true, result: await definition.run(context, parsed.data as never) };
  } catch (error) {
    if (error instanceof ToolError) return { ok: false, message: error.message };
    throw error;
  }
}

function actor(context: ToolContext, toolName: string, summary: string, detail: string): EntryActor {
  return {
    connectionId: context.connection.id,
    record: (transaction, change) =>
      context.assistants.recordActivity(transaction, {
        userId: context.connection.userId,
        connectionId: context.connection.id,
        tool: toolName,
        outcome: "changed",
        summary,
        detail,
        change: {
          kind: "entry",
          entryId: (change.after ?? change.before)!.id,
          before: change.before,
          after: change.after,
        },
      }),
  };
}

async function logRead(context: ToolContext, toolName: string, summary: string, detail: string) {
  await context.assistants.recordActivityNow({
    userId: context.connection.userId,
    connectionId: context.connection.id,
    tool: toolName,
    outcome: "read",
    summary,
    detail,
  });
}

async function diaryCall<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof DiaryRepositoryError) throw new ToolError(error.message);
    throw error;
  }
}

async function requireTimezone(context: ToolContext): Promise<string> {
  const profile = await context.goals.getProfile(context.connection.userId);
  if (!profile) throw new ToolError("The person has not finished setting up OpenBowl.");
  return profile.timezone;
}

/** Now for today with no time, else the given time (noon by default) on that day. */
async function consumedAtFor(
  context: ToolContext,
  date: string | undefined,
  time: string | undefined,
): Promise<string> {
  const timezone = await requireTimezone(context);
  const now = context.now();
  const today = localDateOf(now, timezone);
  if ((date === undefined || date === today) && time === undefined) return now.toISOString();
  return zonedInstant(date ?? today, time ?? "12:00", timezone).toISOString();
}

function timeField() {
  return z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/u, "Use HH:MM, 24-hour.")
    .describe("Local time eaten, HH:MM. Default: now for today, 12:00 for another day.");
}

export function localDateOf(instant: Date, timeZone: string): string {
  const parts = localParts(instant, timeZone);
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/** The instant when the wall clock in `timeZone` shows `date` at `time`. */
export function zonedInstant(date: string, time: string, timeZone: string): Date {
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  const wanted = Date.UTC(year!, month! - 1, day!, hour!, minute!);
  let guess = wanted;
  for (let step = 0; step < 3; step += 1) {
    const parts = localParts(new Date(guess), timeZone);
    const shown = Date.UTC(
      Number(parts.year),
      Number(parts.month) - 1,
      Number(parts.day),
      Number(parts.hour) % 24,
      Number(parts.minute),
    );
    guess += wanted - shown;
  }
  return new Date(guess);
}

function localParts(instant: Date, timeZone: string): Record<string, string> {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(instant);
  return Object.fromEntries(parts.map((part) => [part.type, part.value]));
}

function diaryDayResult(day: DiaryDayDto) {
  const meals: Partial<Record<MealType, ReturnType<typeof entryResult>[]>> = {};
  for (const entry of day.entries) {
    (meals[entry.mealType] ??= []).push(entryResult(entry));
  }
  const target = day.summary.goalSnapshot.calorieTargetKcal;
  return {
    date: day.localDate,
    calorie_target: typeof target === "string" || typeof target === "number" ? round1(target) : null,
    totals: { calories: round1(day.summary.calorieTotal), ...macros(day.summary.nutrientTotals) },
    meals,
  };
}

function entryResult(entry: DiaryEntryDto) {
  return {
    entry_id: entry.id,
    name: entry.foodNameSnapshot,
    ...(entry.brandSnapshot ? { brand: entry.brandSnapshot } : {}),
    kind: entry.kind,
    amount: entryAmount(entry),
    calories: round1(entry.calorieSnapshot),
    ...macros(entry.nutrientSnapshot),
    ...(entry.assistant ? { added_by: entry.assistant.name } : {}),
  };
}

function entryAmount(entry: DiaryEntryDto): string {
  switch (entry.kind) {
    case "quick_add":
      return "estimate";
    case "recipe":
    case "pot":
      return `${round1(entry.consumedGrams)} g`;
    case "food":
      return entry.consumedGrams
        ? `${round1(entry.consumedGrams)} g`
        : `${new Decimal(entry.quantity).toString()} × ${entry.servingSnapshot.name}`;
  }
}

function foodResult(food: CanonicalFood) {
  const per100 = food.calories && food.basisQuantity
    ? round1(new Decimal(food.calories).div(food.basisQuantity).mul(100).toString())
    : null;
  return {
    food_id: food.id,
    name: food.name,
    ...(food.brand ? { brand: food.brand } : {}),
    unit: food.basisUnit ?? "g",
    calories_per_100: per100,
    servings: food.servings
      .filter((serving) => serving.gramWeight !== null)
      .map((serving) => ({ name: serving.name, grams: round1(serving.gramWeight!) })),
    verified: food.verified,
  };
}

function macros(nutrients: NutrientValues) {
  const grams = (name: string) =>
    nutrients[name] ? round1(nutrients[name].amount) : null;
  return { protein_g: grams("protein"), carbs_g: grams("carbohydrate"), fat_g: grams("fat") };
}

function optionalGrams(key: "proteinGrams" | "carbohydrateGrams" | "fatGrams", amount: string | undefined) {
  return amount === undefined ? {} : { [key]: Number(amount) };
}

function round1(value: string | number): number {
  return Math.round(Number(value) * 10) / 10;
}

function round0(value: string | number): number {
  return Math.round(Number(value));
}

function formatKcal(value: number): string {
  return `${value.toLocaleString("en-US")} kcal`;
}

function signedKcal(value: number): string {
  return `${value >= 0 ? "+" : "−"}${Math.abs(value).toLocaleString("en-US")} kcal`;
}

function formatDate(date: string): string {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

function mondayOf(date: string): string {
  const day = new Date(`${date}T00:00:00Z`);
  const offset = (day.getUTCDay() + 6) % 7;
  day.setUTCDate(day.getUTCDate() - offset);
  return day.toISOString().slice(0, 10);
}

function average(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}
