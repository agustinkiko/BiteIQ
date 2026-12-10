import {
  and,
  asc,
  desc,
  eq,
  gte,
  lte,
  ne,
  sql,
  type ExtractTablesWithRelations,
} from "drizzle-orm";
import type { NodePgTransaction } from "drizzle-orm/node-postgres";
import { z } from "zod";

import type { BiteIqDatabase } from "../../db/client.js";
import * as schema from "../../db/schema/index.js";
import {
  dailyNutritionSummaries,
  userGoals,
  weeklyCheckIns,
  weighIns,
} from "../../db/schema/index.js";
import { saveGoal } from "../goals/repository.js";
import type { CalculatedGoal, GoalInput } from "../goals/contracts.js";
import type {
  CheckInAnswerDto,
  CreateWeighInInput,
  DateRange,
  LatestTrendDto,
  UpdateWeighInInput,
  WeighInDto,
} from "./contracts.js";
import { latestTrend, trendSeries, type TrendPoint } from "./trend.js";

const ownerIdSchema = z.string().uuid();
type WeightTransaction = NodePgTransaction<
  typeof schema,
  ExtractTablesWithRelations<typeof schema>
>;
type WeighInRow = typeof weighIns.$inferSelect;

export class WeightRepositoryError extends Error {
  public constructor(public readonly code: "DATE_TAKEN") {
    super("You already logged a weight for that day.");
    this.name = "WeightRepositoryError";
  }
}

/** A day of logged food: calories and grams of protein. */
export type IntakeDay = { localDate: string; calories: number; proteinG: number };

export type CheckInRecord = {
  weekStart: string;
  choice: "accept" | "keep";
  previousTargetKcal: number;
  newTargetKcal: number;
  suggestedTargetKcal: number | null;
  burnEstimateKcal: number | null;
  trendWeightKg: number | null;
};

/** The goal to save with an accepted check-in, built the way PUT /api/goals builds one. */
export type GoalChange = {
  input: GoalInput;
  calculated: CalculatedGoal;
  dateOfBirth: string;
};

export function createWeightRepository(db: BiteIqDatabase) {
  return {
    /** Weigh-ins from `from` to `to`, both included, oldest first. */
    async listWeighIns(userId: string, range: DateRange): Promise<WeighInDto[]> {
      const ownerId = ownerIdSchema.parse(userId);
      const rows = await db
        .select()
        .from(weighIns)
        .where(
          and(
            eq(weighIns.userId, ownerId),
            gte(weighIns.localDate, range.from),
            lte(weighIns.localDate, range.to),
          ),
        )
        .orderBy(asc(weighIns.localDate));
      return rows.map(toDto);
    },

    /** The trend line from `from` to `to`. Weigh-ins before `from` still shape it. */
    async trend(userId: string, range: DateRange): Promise<{ points: TrendPoint[]; latest: LatestTrendDto | null }> {
      const points = trendSeries(await weightsUpTo(db, ownerIdSchema.parse(userId), range.to));
      return {
        points: points.filter((point) => point.localDate >= range.from),
        latest: latestTrend(points),
      };
    },

    /** Today's trend weight and its change over 7 days, or null before the first weigh-in. */
    async latestTrend(userId: string): Promise<LatestTrendDto | null> {
      return latestTrend(trendSeries(await weightsUpTo(db, ownerIdSchema.parse(userId))));
    },

    /**
     * Logs a weight for a day. A second weight that day replaces the first.
     * A retry with the same `clientId` returns the saved weigh-in unchanged.
     */
    async createWeighIn(userId: string, input: CreateWeighInInput): Promise<WeighInDto> {
      const ownerId = ownerIdSchema.parse(userId);
      return db.transaction(async (transaction) => {
        const [existing] = await transaction
          .select()
          .from(weighIns)
          .where(and(eq(weighIns.userId, ownerId), eq(weighIns.clientId, input.clientId)))
          .limit(1);
        if (existing) return toDto(existing);

        const now = new Date();
        const [saved] = await transaction
          .insert(weighIns)
          .values({
            userId: ownerId,
            clientId: input.clientId,
            localDate: input.localDate,
            weightKg: input.weightKg.toFixed(3),
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: [weighIns.userId, weighIns.localDate],
            set: { weightKg: input.weightKg.toFixed(3), updatedAt: now },
          })
          .returning();
        await syncGoalWeight(transaction, ownerId);
        return toDto(saved!);
      });
    },

    async updateWeighIn(userId: string, id: string, input: UpdateWeighInInput): Promise<WeighInDto | null> {
      const ownerId = ownerIdSchema.parse(userId);
      return db.transaction(async (transaction) => {
        if (input.localDate !== undefined) {
          const [taken] = await transaction
            .select({ id: weighIns.id })
            .from(weighIns)
            .where(
              and(
                eq(weighIns.userId, ownerId),
                eq(weighIns.localDate, input.localDate),
                ne(weighIns.id, id),
              ),
            )
            .limit(1);
          if (taken) throw new WeightRepositoryError("DATE_TAKEN");
        }
        const [saved] = await transaction
          .update(weighIns)
          .set({
            ...(input.localDate === undefined ? {} : { localDate: input.localDate }),
            ...(input.weightKg === undefined ? {} : { weightKg: input.weightKg.toFixed(3) }),
            updatedAt: new Date(),
          })
          .where(and(eq(weighIns.id, id), eq(weighIns.userId, ownerId)))
          .returning();
        if (!saved) return null;
        await syncGoalWeight(transaction, ownerId);
        return toDto(saved);
      });
    },

    async deleteWeighIn(userId: string, id: string): Promise<boolean> {
      const ownerId = ownerIdSchema.parse(userId);
      return db.transaction(async (transaction) => {
        const deleted = await transaction
          .delete(weighIns)
          .where(and(eq(weighIns.id, id), eq(weighIns.userId, ownerId)))
          .returning({ id: weighIns.id });
        if (deleted.length === 0) return false;
        await syncGoalWeight(transaction, ownerId);
        return true;
      });
    },

    /** All weigh-ins up to `to`, for the trend and the burn estimate. */
    async weightsUpTo(userId: string, to: string) {
      return weightsUpTo(db, ownerIdSchema.parse(userId), to);
    },

    /** Days with food logged from `from` to `to`. A day with nothing logged is left out. */
    async intake(userId: string, range: DateRange): Promise<IntakeDay[]> {
      const ownerId = ownerIdSchema.parse(userId);
      const rows = await db
        .select({
          localDate: dailyNutritionSummaries.localDate,
          calories: dailyNutritionSummaries.calorieTotal,
          proteinG: sql<string | null>`${dailyNutritionSummaries.nutrientTotals} -> 'protein' ->> 'amount'`,
        })
        .from(dailyNutritionSummaries)
        .where(
          and(
            eq(dailyNutritionSummaries.userId, ownerId),
            gte(dailyNutritionSummaries.localDate, range.from),
            lte(dailyNutritionSummaries.localDate, range.to),
            sql`${dailyNutritionSummaries.calorieTotal} > 0`,
          ),
        )
        .orderBy(asc(dailyNutritionSummaries.localDate));
      return rows.map((row) => ({
        localDate: row.localDate,
        calories: Number(row.calories),
        proteinG: Number(row.proteinG ?? 0),
      }));
    },

    async checkInAnswer(userId: string, weekStart: string): Promise<CheckInAnswerDto | null> {
      const ownerId = ownerIdSchema.parse(userId);
      const [row] = await db
        .select()
        .from(weeklyCheckIns)
        .where(and(eq(weeklyCheckIns.userId, ownerId), eq(weeklyCheckIns.weekStart, weekStart)))
        .limit(1);
      return row ? toAnswer(row) : null;
    },

    /**
     * Records the answer to a week's check-in and, for an accepted one, saves
     * the new goal in the same transaction. A week already answered keeps its
     * first answer and the goal is not touched again.
     */
    async answerCheckIn(userId: string, record: CheckInRecord, goal: GoalChange | null): Promise<CheckInAnswerDto> {
      const ownerId = ownerIdSchema.parse(userId);
      return db.transaction(async (transaction) => {
        const [inserted] = await transaction
          .insert(weeklyCheckIns)
          .values({
            userId: ownerId,
            weekStart: record.weekStart,
            choice: record.choice,
            previousTargetKcal: record.previousTargetKcal.toFixed(3),
            newTargetKcal: record.newTargetKcal.toFixed(3),
            suggestedTargetKcal: record.suggestedTargetKcal?.toFixed(3) ?? null,
            burnEstimateKcal: record.burnEstimateKcal?.toFixed(3) ?? null,
            trendWeightKg: record.trendWeightKg?.toFixed(3) ?? null,
          })
          .onConflictDoNothing({ target: [weeklyCheckIns.userId, weeklyCheckIns.weekStart] })
          .returning();
        if (!inserted) {
          const [existing] = await transaction
            .select()
            .from(weeklyCheckIns)
            .where(and(eq(weeklyCheckIns.userId, ownerId), eq(weeklyCheckIns.weekStart, record.weekStart)))
            .limit(1);
          return toAnswer(existing!);
        }
        if (goal) {
          await saveGoal(transaction, ownerId, goal.input, goal.calculated, goal.dateOfBirth);
        }
        return toAnswer(inserted);
      });
    },
  };
}

export type WeightRepository = ReturnType<typeof createWeightRepository>;

async function weightsUpTo(db: BiteIqDatabase, ownerId: string, to?: string) {
  const rows = await db
    .select({ localDate: weighIns.localDate, weightKg: weighIns.weightKg })
    .from(weighIns)
    .where(and(eq(weighIns.userId, ownerId), to === undefined ? undefined : lte(weighIns.localDate, to)))
    .orderBy(asc(weighIns.localDate));
  return rows.map((row) => ({ localDate: row.localDate, weightKg: Number(row.weightKg) }));
}

/** Goals keep `currentWeightKg` equal to the latest weigh-in. With no weigh-ins left it stays as it was. */
async function syncGoalWeight(transaction: WeightTransaction, ownerId: string): Promise<void> {
  const [latest] = await transaction
    .select({ weightKg: weighIns.weightKg })
    .from(weighIns)
    .where(eq(weighIns.userId, ownerId))
    .orderBy(desc(weighIns.localDate))
    .limit(1);
  if (!latest) return;
  await transaction
    .update(userGoals)
    .set({ currentWeightKg: latest.weightKg })
    .where(eq(userGoals.userId, ownerId));
}

function toDto(row: WeighInRow): WeighInDto {
  return {
    id: row.id,
    clientId: row.clientId,
    localDate: row.localDate,
    weightKg: Number(row.weightKg),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toAnswer(row: typeof weeklyCheckIns.$inferSelect): CheckInAnswerDto {
  return {
    choice: row.choice === "accept" ? "accept" : "keep",
    previousTargetKcal: Number(row.previousTargetKcal),
    newTargetKcal: Number(row.newTargetKcal),
    answeredAt: row.createdAt.toISOString(),
  };
}
