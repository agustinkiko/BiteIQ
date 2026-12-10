import { z } from "zod";

import { localDateSchema } from "../diary/contracts.js";
import type { BurnEstimate, TrendPoint } from "./trend.js";

/** Kilograms. The app converts pounds before sending. */
const weightKgSchema = z.number().finite().min(20).max(500);

export const createWeighInSchema = z
  .object({
    clientId: z.string().uuid(),
    localDate: localDateSchema,
    weightKg: weightKgSchema,
  })
  .strict();

export const updateWeighInSchema = z
  .object({
    localDate: localDateSchema.optional(),
    weightKg: weightKgSchema.optional(),
  })
  .strict()
  .refine((value) => value.localDate !== undefined || value.weightKg !== undefined, {
    message: "Send a new date or weight.",
  });

export const weighInParamsSchema = z.object({ id: z.string().uuid() }).strict();

export const dateRangeQuerySchema = z
  .object({ from: localDateSchema, to: localDateSchema })
  .strict()
  .refine((value) => value.from <= value.to, { message: "from must be on or before to." });

export const answerCheckInSchema = z.discriminatedUnion("choice", [
  z.object({ choice: z.literal("keep"), weekStart: localDateSchema }).strict(),
  z
    .object({
      choice: z.literal("accept"),
      weekStart: localDateSchema,
      /** The suggestion the person saw. The server refuses a stale one. */
      targetKcal: z.number().finite().positive(),
    })
    .strict(),
]);

export type CreateWeighInInput = z.infer<typeof createWeighInSchema>;
export type UpdateWeighInInput = z.infer<typeof updateWeighInSchema>;
export type AnswerCheckInInput = z.infer<typeof answerCheckInSchema>;
export type DateRange = z.infer<typeof dateRangeQuerySchema>;

export type WeighInDto = {
  id: string;
  clientId: string;
  localDate: string;
  weightKg: number;
  createdAt: string;
  updatedAt: string;
};

export type LatestTrendDto = {
  localDate: string;
  trendKg: number;
  changeKg7d: number | null;
};

export type CheckInAnswerDto = {
  choice: "accept" | "keep";
  previousTargetKcal: number;
  newTargetKcal: number;
  answeredAt: string;
};

export type CheckInDto = {
  /** The Monday that starts this check-in's week, in the profile's timezone. */
  weekStart: string;
  today: string;
  adaptive: boolean;
  /** Adaptive is on and this week has no answer yet. */
  due: boolean;
  answer: CheckInAnswerDto | null;
  currentTargetKcal: number;
  goalType: "lose" | "maintain" | "gain";
  goalWeeklyRateKg: number;
  trend: LatestTrendDto | null;
  /** The last 28 days of the trend line, for the chart. */
  points: TrendPoint[];
  estimate: BurnEstimate;
  /** Null until the estimate is ready. */
  suggestedTargetKcal: number | null;
  protein: { daysHit: number; days: number };
};
