import { apiRequest } from "@/api/client";
import { StoredGoal } from "@/types/domain";

/** Weights are kilograms on the wire. The screens convert for imperial profiles. */
export type WeighIn = {
  id: string;
  clientId: string;
  localDate: string;
  weightKg: number;
  createdAt: string;
  updatedAt: string;
};

/** One day on the trend line. `weightKg` is null on a day with no weigh-in. */
export type TrendPoint = { localDate: string; weightKg: number | null; trendKg: number };

export type LatestTrend = { localDate: string; trendKg: number; changeKg7d: number | null };

export type MissingData =
  | { kind: "logged_days"; count: number }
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

export type CheckInAnswer = {
  choice: "accept" | "keep";
  previousTargetKcal: number;
  newTargetKcal: number;
  answeredAt: string;
};

export type CheckIn = {
  weekStart: string;
  today: string;
  adaptive: boolean;
  due: boolean;
  answer: CheckInAnswer | null;
  currentTargetKcal: number;
  goalType: "lose" | "maintain" | "gain";
  goalWeeklyRateKg: number;
  trend: LatestTrend | null;
  points: TrendPoint[];
  estimate: BurnEstimate;
  suggestedTargetKcal: number | null;
  protein: { daysHit: number; days: number };
};

export type CheckInChoice =
  | { choice: "keep"; weekStart: string }
  | { choice: "accept"; weekStart: string; targetKcal: number };

export const weightRepository = {
  async listWeighIns(from: string, to: string): Promise<WeighIn[]> {
    const response = await apiRequest<{ weighIns: WeighIn[] }>(`/weigh-ins?${range(from, to)}`);
    return response.weighIns;
  },

  /** A retry with the same `clientId` returns the first save. A second weight for a day replaces it. */
  async createWeighIn(input: { clientId: string; localDate: string; weightKg: number }): Promise<WeighIn> {
    const response = await apiRequest<{ weighIn: WeighIn }>("/weigh-ins", { method: "POST", body: JSON.stringify(input) });
    return response.weighIn;
  },

  async updateWeighIn(id: string, patch: { localDate?: string; weightKg?: number }): Promise<WeighIn> {
    const response = await apiRequest<{ weighIn: WeighIn }>(`/weigh-ins/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(patch)
    });
    return response.weighIn;
  },

  async deleteWeighIn(id: string): Promise<void> {
    await apiRequest<void>(`/weigh-ins/${encodeURIComponent(id)}`, { method: "DELETE" });
  },

  async trend(from: string, to: string): Promise<{ points: TrendPoint[]; latest: LatestTrend | null }> {
    return apiRequest(`/weight/trend?${range(from, to)}`);
  },

  /** This week's check-in, or null before onboarding saved a goal. */
  async currentCheckIn(): Promise<CheckIn | null> {
    const response = await apiRequest<{ checkIn: CheckIn | null }>("/check-ins/current");
    return response.checkIn;
  },

  async answerCheckIn(choice: CheckInChoice): Promise<{ answer: CheckInAnswer; goal: StoredGoal }> {
    return apiRequest("/check-ins/current", { method: "POST", body: JSON.stringify(choice) });
  }
};

function range(from: string, to: string): string {
  return new URLSearchParams({ from, to }).toString();
}
