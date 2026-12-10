import { randomUUID } from "node:crypto";

import { desc, eq, type ExtractTablesWithRelations } from "drizzle-orm";
import type { NodePgTransaction } from "drizzle-orm/node-postgres";
import { z } from "zod";

import type { BiteIqDatabase } from "../../db/client.js";
import * as schema from "../../db/schema/index.js";
import { userGoals, userProfiles, weighIns } from "../../db/schema/index.js";
import type {
  CalculatedGoal,
  GoalInput,
  GoalWarning,
  ProfileInput,
} from "./contracts.js";

const authenticatedUserIdSchema = z.string().uuid();
type GoalTransaction = NodePgTransaction<
  typeof schema,
  ExtractTablesWithRelations<typeof schema>
>;
type StoredProfile = typeof userProfiles.$inferSelect;
type StoredGoal = typeof userGoals.$inferSelect;
type StoredGoalWithWarnings = StoredGoal & { warnings: GoalWarning[] };
type RecalculatedGoal = {
  input: GoalInput;
  calculated: CalculatedGoal;
};

export function createGoalsRepository(db: BiteIqDatabase) {
  return {
    async getProfile(userId: string) {
      const ownerId = authenticatedUserIdSchema.parse(userId);
      const [profile] = await db
        .select()
        .from(userProfiles)
        .where(eq(userProfiles.userId, ownerId))
        .limit(1);

      return profile ?? null;
    },

    async upsertProfile(userId: string, profile: ProfileInput) {
      const ownerId = authenticatedUserIdSchema.parse(userId);
      return db.transaction((transaction) =>
        saveProfile(transaction, ownerId, profile),
      );
    },

    async getGoal(userId: string) {
      const ownerId = authenticatedUserIdSchema.parse(userId);
      const [goal] = await db
        .select()
        .from(userGoals)
        .where(eq(userGoals.userId, ownerId))
        .limit(1);

      return goal ? withWarnings(goal) : null;
    },

    /**
     * Saves the goal. When its current weight differs from the latest
     * weigh-in, or there is none yet, that weight is logged for `localDate`.
     * So the weight from onboarding is the first weigh-in.
     */
    async upsertGoal(
      userId: string,
      input: GoalInput,
      calculated: CalculatedGoal,
      dateOfBirth: string,
      localDate: string,
    ) {
      const ownerId = authenticatedUserIdSchema.parse(userId);
      return db.transaction(async (transaction) => {
        const goal = await saveGoal(transaction, ownerId, input, calculated, dateOfBirth);
        await logGoalWeight(transaction, ownerId, input.currentWeightKg, localDate);
        return goal;
      });
    },

    async setAdaptiveTarget(userId: string, enabled: boolean) {
      const ownerId = authenticatedUserIdSchema.parse(userId);
      const [goal] = await db
        .update(userGoals)
        .set({ adaptiveTarget: enabled, updatedAt: new Date() })
        .where(eq(userGoals.userId, ownerId))
        .returning();
      return goal ? withWarnings(goal) : null;
    },

    async upsertProfileAndRecalculateGoal(
      userId: string,
      profile: ProfileInput,
      recalculate: (
        savedProfile: StoredProfile,
        existingGoal: StoredGoalWithWarnings,
      ) => RecalculatedGoal,
    ) {
      const ownerId = authenticatedUserIdSchema.parse(userId);
      return db.transaction(async (transaction) => {
        const savedProfile = await saveProfile(transaction, ownerId, profile);
        const [existingGoal] = await transaction
          .select()
          .from(userGoals)
          .where(eq(userGoals.userId, ownerId))
          .limit(1)
          .for("update");

        if (existingGoal) {
          const nextGoal = recalculate(
            savedProfile,
            withWarnings(existingGoal),
          );
          await saveGoal(
            transaction,
            ownerId,
            nextGoal.input,
            nextGoal.calculated,
            savedProfile.dateOfBirth,
          );
        }

        return savedProfile;
      });
    },
  };
}

async function saveProfile(
  transaction: GoalTransaction,
  ownerId: string,
  profile: ProfileInput,
): Promise<StoredProfile> {
  const now = new Date();
  const row = {
    userId: ownerId,
    ...profile,
    heightCm: profile.heightCm.toString(),
    updatedAt: now,
  };
  const [saved] = await transaction
    .insert(userProfiles)
    .values(row)
    .onConflictDoUpdate({
      target: userProfiles.userId,
      set: {
        displayName: row.displayName,
        dateOfBirth: row.dateOfBirth,
        biologicalSex: row.biologicalSex,
        heightCm: row.heightCm,
        countryCode: row.countryCode,
        timezone: row.timezone,
        languageCode: row.languageCode,
        measurementSystem: row.measurementSystem,
        updatedAt: now,
      },
    })
    .returning();

  return saved!;
}

async function logGoalWeight(
  transaction: GoalTransaction,
  ownerId: string,
  weightKg: number,
  localDate: string,
): Promise<void> {
  const [latest] = await transaction
    .select({ weightKg: weighIns.weightKg })
    .from(weighIns)
    .where(eq(weighIns.userId, ownerId))
    .orderBy(desc(weighIns.localDate))
    .limit(1);
  if (latest && Math.abs(Number(latest.weightKg) - weightKg) < 0.0005) return;

  const now = new Date();
  await transaction
    .insert(weighIns)
    .values({
      userId: ownerId,
      clientId: randomUUID(),
      localDate,
      weightKg: weightKg.toFixed(3),
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [weighIns.userId, weighIns.localDate],
      set: { weightKg: weightKg.toFixed(3), updatedAt: now },
    });
}

export async function saveGoal(
  transaction: GoalTransaction,
  ownerId: string,
  input: GoalInput,
  calculated: CalculatedGoal,
  dateOfBirth: string,
): Promise<StoredGoalWithWarnings> {
  const now = new Date();
  const row = {
    userId: ownerId,
    goalType: input.goalType,
    startingWeightKg: input.startingWeightKg.toString(),
    currentWeightKg: input.currentWeightKg.toString(),
    targetWeightKg: input.targetWeightKg.toString(),
    weeklyRateKg: input.weeklyRateKg.toString(),
    activityLevel: input.activityLevel,
    plannedExerciseInActivity: input.plannedExerciseInActivity,
    equation: calculated.equation,
    equationInputs: {
      ...calculated.equationInputs,
      dateOfBirth,
      goalType: input.goalType,
      startingWeightKg: input.startingWeightKg,
      targetWeightKg: input.targetWeightKg,
      weeklyRateKg: input.weeklyRateKg,
      plannedExerciseInActivity: input.plannedExerciseInActivity,
      targetMode: input.targetMode,
      macros: input.macros,
      manualCalorieTargetKcal: input.manualCalorieTargetKcal ?? null,
    },
    bmrKcal: calculated.bmrKcal,
    activityMultiplier: calculated.activityMultiplier,
    tdeeKcal: calculated.tdeeKcal,
    calorieAdjustmentKcal: calculated.calorieAdjustmentKcal,
    calorieTargetKcal: calculated.calorieTargetKcal,
    proteinTargetG: calculated.proteinTargetG,
    carbohydrateTargetG: calculated.carbohydrateTargetG,
    fatTargetG: calculated.fatTargetG,
    targetMode: input.targetMode,
    isManualCalorieTarget: calculated.isManualCalorieTarget,
    updatedAt: now,
  };
  const [saved] = await transaction
    .insert(userGoals)
    .values(row)
    .onConflictDoUpdate({
      target: userGoals.userId,
      set: {
        goalType: row.goalType,
        startingWeightKg: row.startingWeightKg,
        currentWeightKg: row.currentWeightKg,
        targetWeightKg: row.targetWeightKg,
        weeklyRateKg: row.weeklyRateKg,
        activityLevel: row.activityLevel,
        plannedExerciseInActivity: row.plannedExerciseInActivity,
        equation: row.equation,
        equationInputs: row.equationInputs,
        bmrKcal: row.bmrKcal,
        activityMultiplier: row.activityMultiplier,
        tdeeKcal: row.tdeeKcal,
        calorieAdjustmentKcal: row.calorieAdjustmentKcal,
        calorieTargetKcal: row.calorieTargetKcal,
        proteinTargetG: row.proteinTargetG,
        carbohydrateTargetG: row.carbohydrateTargetG,
        fatTargetG: row.fatTargetG,
        targetMode: row.targetMode,
        isManualCalorieTarget: row.isManualCalorieTarget,
        updatedAt: now,
      },
    })
    .returning();

  return withWarnings(saved!);
}

export function withWarnings(goal: StoredGoal): StoredGoal & { warnings: GoalWarning[] } {
  const warnings: GoalWarning[] = [];
  if (Math.abs(Number(goal.weeklyRateKg ?? 0)) > 1) {
    warnings.push("EXTREME_RATE");
  }
  if (Number(goal.calorieTargetKcal) < 1200) {
    warnings.push("LOW_CALORIE_TARGET");
  }

  return { ...goal, warnings };
}

export type GoalsRepository = ReturnType<typeof createGoalsRepository>;
