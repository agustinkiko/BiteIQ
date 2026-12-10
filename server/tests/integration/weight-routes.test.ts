import { randomUUID } from "node:crypto";

import Fastify from "fastify";
import type { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { setAuthenticatedUser } from "../../src/auth/guard.js";
import { createDb } from "../../src/db/client.js";
import { registerErrorHandler } from "../../src/errors.js";
import { goalsRoutes } from "../../src/modules/goals/routes.js";
import { weightRoutes } from "../../src/modules/weight/routes.js";
import {
  createIntegrationPool,
  integrationDatabaseUrl,
  truncateIntegrationDatabase,
} from "./setup.js";

const userAId = randomUUID();
const userBId = randomUUID();

/** Thursday, Dec 10 at noon in Manila. The check-in week starts Monday, Dec 7. */
const now = new Date("2026-12-10T04:00:00.000Z");

const profile = {
  displayName: "Weight User",
  dateOfBirth: "1996-06-15",
  biologicalSex: "male",
  heightCm: 180,
  countryCode: "PH",
  timezone: "Asia/Manila",
  languageCode: "en",
  measurementSystem: "metric",
};

// Formula burn at 80 kg: 1,780 resting × 1.2 = 2,136 kcal. Losing 0.5 kg a week
// takes 550 kcal a day off, so the target is 1,586 kcal.
const goal = {
  goalType: "lose",
  startingWeightKg: 80,
  currentWeightKg: 80,
  targetWeightKg: 72,
  weeklyRateKg: -0.5,
  activityLevel: "sedentary",
  plannedExerciseInActivity: false,
  targetMode: "percentage",
  macros: { protein: 30, carbohydrate: 40, fat: 30 },
  confirmedWarnings: [],
};

describe("weigh-ins and the weekly check-in", () => {
  const db = createDb(integrationDatabaseUrl);
  let pool: Pool;
  let app: ReturnType<typeof Fastify>;

  beforeAll(async () => {
    pool = createIntegrationPool();
    app = Fastify({ logger: false });
    registerErrorHandler(app);
    app.addHook("preHandler", async (request) => {
      const id = request.headers["x-test-user"];
      if (typeof id === "string") {
        setAuthenticatedUser(request, { id, email: `${id}@example.test`, name: id });
      }
    });
    await app.register(goalsRoutes, { db, now: () => now });
    await app.register(weightRoutes, { db, now: () => now });
    await app.ready();
  });

  beforeEach(async () => {
    await truncateIntegrationDatabase(pool);
    await insertUser(pool, userAId, "weight-a@example.test");
    await insertUser(pool, userBId, "weight-b@example.test");
    await request(userAId, "PATCH", "/api/me", profile);
    await request(userBId, "PATCH", "/api/me", profile);
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
    await db.$client.end();
  });

  it("counts the weight from onboarding as the first weigh-in, once", async () => {
    await request(userAId, "PUT", "/api/goals", goal);
    await request(userAId, "PUT", "/api/goals", goal);

    const list = await request(userAId, "GET", "/api/weigh-ins?from=2026-12-01&to=2026-12-31");

    expect(list.json()).toMatchObject({ weighIns: [{ localDate: "2026-12-10", weightKg: 80 }] });
    expect(list.json().weighIns).toHaveLength(1);
  });

  it("keeps one weigh-in per day, and a retry with the same clientId adds nothing", async () => {
    await request(userAId, "PUT", "/api/goals", goal);
    const clientId = randomUUID();

    const first = await request(userAId, "POST", "/api/weigh-ins", { clientId, localDate: "2026-12-09", weightKg: 79.4 });
    const retry = await request(userAId, "POST", "/api/weigh-ins", { clientId, localDate: "2026-12-09", weightKg: 79.4 });
    const replaced = await request(userAId, "POST", "/api/weigh-ins", { clientId: randomUUID(), localDate: "2026-12-09", weightKg: 79.1 });
    // A late retry of the first save must not undo the second.
    const lateRetry = await request(userAId, "POST", "/api/weigh-ins", { clientId, localDate: "2026-12-09", weightKg: 79.4 });

    expect(first.statusCode).toBe(200);
    expect(retry.json().weighIn).toEqual(first.json().weighIn);
    expect(replaced.json().weighIn).toMatchObject({ id: first.json().weighIn.id, weightKg: 79.1 });
    expect(lateRetry.json().weighIn).toMatchObject({ id: first.json().weighIn.id, weightKg: 79.1 });
    const rows = await pool.query("SELECT weight_kg FROM weigh_ins WHERE user_id = $1 AND local_date = '2026-12-09'", [userAId]);
    expect(rows.rows).toEqual([{ weight_kg: "79.100" }]);
  });

  it("keeps the goal's current weight equal to the latest weigh-in", async () => {
    await request(userAId, "PUT", "/api/goals", goal);

    await request(userAId, "POST", "/api/weigh-ins", { clientId: randomUUID(), localDate: "2026-12-08", weightKg: 79.4 });
    expect(await currentWeight(userAId)).toBe("80.000");

    const today = await request(userAId, "POST", "/api/weigh-ins", { clientId: randomUUID(), localDate: "2026-12-10", weightKg: 79.2 });
    expect(await currentWeight(userAId)).toBe("79.200");

    const edited = await request(userAId, "PATCH", `/api/weigh-ins/${today.json().weighIn.id}`, { weightKg: 78.9 });
    expect(edited.json().weighIn).toMatchObject({ localDate: "2026-12-10", weightKg: 78.9 });
    expect(await currentWeight(userAId)).toBe("78.900");

    const deleted = await request(userAId, "DELETE", `/api/weigh-ins/${today.json().weighIn.id}`);
    expect(deleted.statusCode).toBe(204);
    expect(await currentWeight(userAId)).toBe("79.400");
  });

  it("refuses to move a weigh-in onto a day that has one, or into the future", async () => {
    await request(userAId, "PUT", "/api/goals", goal);
    const other = await request(userAId, "POST", "/api/weigh-ins", { clientId: randomUUID(), localDate: "2026-12-08", weightKg: 79.4 });

    const taken = await request(userAId, "PATCH", `/api/weigh-ins/${other.json().weighIn.id}`, { localDate: "2026-12-10" });
    const future = await request(userAId, "POST", "/api/weigh-ins", { clientId: randomUUID(), localDate: "2026-12-12", weightKg: 79 });

    expect(taken.statusCode).toBe(409);
    expect(taken.json()).toMatchObject({ error: { code: "WEIGH_IN_DATE_TAKEN" } });
    expect(future.statusCode).toBe(400);
  });

  it("hides one person's weigh-ins from another", async () => {
    await request(userAId, "PUT", "/api/goals", goal);
    const [weighIn] = (await request(userAId, "GET", "/api/weigh-ins?from=2026-12-01&to=2026-12-31")).json().weighIns;

    const list = await request(userBId, "GET", "/api/weigh-ins?from=2026-12-01&to=2026-12-31");
    const patch = await request(userBId, "PATCH", `/api/weigh-ins/${weighIn.id}`, { weightKg: 50 });
    const remove = await request(userBId, "DELETE", `/api/weigh-ins/${weighIn.id}`);

    expect(list.json()).toEqual({ weighIns: [] });
    expect(patch.statusCode).toBe(404);
    expect(remove.statusCode).toBe(404);
    expect(await currentWeight(userAId)).toBe("80.000");
  });

  it("returns the trend line with the scale reading on weigh-in days", async () => {
    await request(userAId, "PUT", "/api/goals", goal);
    await request(userAId, "POST", "/api/weigh-ins", { clientId: randomUUID(), localDate: "2026-12-08", weightKg: 81 });

    const trend = await request(userAId, "GET", "/api/weight/trend?from=2026-12-01&to=2026-12-31");

    // Dec 9 reads 80.5 on the line between the weigh-ins: 81 + 0.1 × (80.5 − 81) = 80.95.
    // Dec 10: 80.95 + 0.1 × (80 − 80.95) = 80.855.
    expect(trend.json()).toEqual({
      points: [
        { localDate: "2026-12-08", weightKg: 81, trendKg: 81 },
        { localDate: "2026-12-09", weightKg: null, trendKg: 80.95 },
        { localDate: "2026-12-10", weightKg: 80, trendKg: 80.855 },
      ],
      latest: { localDate: "2026-12-10", trendKg: 80.855, changeKg7d: -0.145 },
    });
  });

  it("says what data the check-in still needs", async () => {
    await request(userAId, "PUT", "/api/goals", goal);

    const response = await request(userAId, "GET", "/api/check-ins/current");

    expect(response.json()).toMatchObject({
      checkIn: {
        weekStart: "2026-12-07",
        adaptive: true,
        due: true,
        answer: null,
        currentTargetKcal: 1586,
        estimate: {
          status: "not_enough_data",
          missing: [
            { kind: "weigh_ins", count: 1, onOrAfter: "2026-12-20" },
            { kind: "logged_days", count: 10 },
          ],
        },
        suggestedTargetKcal: null,
      },
    });
  });

  it("suggests a target from the real burn and saves it on Accept, with the macro split kept", async () => {
    await seedTwoWeeks(userAId);

    const current = await request(userAId, "GET", "/api/check-ins/current");
    // Steady weight, so the measured burn is the 1,800 kcal eaten a day. Half and
    // half with the 2,136 kcal formula: 1,968. Less 550 for the pace: 1,418.
    // That is 168 under 1,586, so this week moves the most allowed, 150: 1,436, rounded to 1,435.
    expect(current.json().checkIn).toMatchObject({
      due: true,
      trend: { trendKg: 80, changeKg7d: 0 },
      estimate: { status: "ready", burnKcal: 1968, measuredBurnKcal: 1800, formulaBurnKcal: 2136, averageIntakeKcal: 1800, loggedDays: 14 },
      suggestedTargetKcal: 1435,
      protein: { daysHit: 7, days: 7 },
    });

    const accepted = await request(userAId, "POST", "/api/check-ins/current", { choice: "accept", weekStart: "2026-12-07", targetKcal: 1435 });

    expect(accepted.statusCode).toBe(200);
    expect(accepted.json()).toMatchObject({
      answer: { choice: "accept", previousTargetKcal: 1586, newTargetKcal: 1435 },
      goal: {
        calorieTargetKcal: "1435.000",
        isManualCalorieTarget: true,
        targetMode: "percentage",
        proteinTargetG: "107.625",
        carbohydrateTargetG: "143.500",
        fatTargetG: "47.833",
        goalType: "lose",
        weeklyRateKg: "-0.500",
      },
    });
    const record = await pool.query("SELECT week_start::text, choice, suggested_target_kcal, burn_estimate_kcal, trend_weight_kg FROM weekly_check_ins WHERE user_id = $1", [userAId]);
    expect(record.rows).toEqual([
      { week_start: "2026-12-07", choice: "accept", suggested_target_kcal: "1435.000", burn_estimate_kcal: "1968.000", trend_weight_kg: "80.000" },
    ]);
    const after = await request(userAId, "GET", "/api/check-ins/current");
    expect(after.json().checkIn).toMatchObject({ due: false, answer: { choice: "accept", newTargetKcal: 1435 } });
  });

  it("keeps the first answer for the week, and Keep leaves the target alone", async () => {
    await seedTwoWeeks(userAId);
    await seedTwoWeeks(userBId);

    const kept = await request(userBId, "POST", "/api/check-ins/current", { choice: "keep", weekStart: "2026-12-07" });
    const lateAccept = await request(userBId, "POST", "/api/check-ins/current", { choice: "accept", weekStart: "2026-12-07", targetKcal: 1435 });

    expect(kept.json()).toMatchObject({ answer: { choice: "keep", previousTargetKcal: 1586, newTargetKcal: 1586 }, goal: { calorieTargetKcal: "1586.000" } });
    expect(lateAccept.json()).toMatchObject({ answer: { choice: "keep" }, goal: { calorieTargetKcal: "1586.000" } });
    const rows = await pool.query("SELECT user_id FROM weekly_check_ins");
    expect(rows.rows).toEqual([{ user_id: userBId }]);
  });

  it("refuses an Accept for a stale suggestion or another week", async () => {
    await seedTwoWeeks(userAId);

    const stale = await request(userAId, "POST", "/api/check-ins/current", { choice: "accept", weekStart: "2026-12-07", targetKcal: 1500 });
    const lastWeek = await request(userAId, "POST", "/api/check-ins/current", { choice: "keep", weekStart: "2026-11-30" });

    expect(stale.statusCode).toBe(409);
    expect(stale.json()).toMatchObject({ error: { code: "CHECK_IN_CHANGED" } });
    expect(lastWeek.statusCode).toBe(409);
    expect((await pool.query("SELECT 1 FROM weekly_check_ins")).rows).toHaveLength(0);
    expect((await request(userAId, "GET", "/api/goals")).json().goal.calorieTargetKcal).toBe("1586.000");
  });

  it("stores the Adaptive switch, and a check-in is due only while it is on", async () => {
    await request(userAId, "PUT", "/api/goals", goal);

    const off = await request(userAId, "PUT", "/api/goals/adaptive", { enabled: false });
    const checkIn = await request(userAId, "GET", "/api/check-ins/current");

    expect(off.json()).toMatchObject({ goal: { adaptiveTarget: false } });
    expect(checkIn.json().checkIn).toMatchObject({ adaptive: false, due: false });
    expect((await request(userAId, "GET", "/api/goals")).json().goal.adaptiveTarget).toBe(false);
    await request(userAId, "PUT", "/api/goals", goal);
    expect((await request(userAId, "GET", "/api/goals")).json().goal.adaptiveTarget).toBe(false);
  });

  it("removes weigh-ins and check-ins with the account", async () => {
    await seedTwoWeeks(userAId);
    await request(userAId, "POST", "/api/check-ins/current", { choice: "keep", weekStart: "2026-12-07" });

    await pool.query(`DELETE FROM "user" WHERE id = $1`, [userAId]);

    expect((await pool.query("SELECT 1 FROM weigh_ins WHERE user_id = $1", [userAId])).rows).toHaveLength(0);
    expect((await pool.query("SELECT 1 FROM weekly_check_ins WHERE user_id = $1", [userAId])).rows).toHaveLength(0);
  });

  /** A goal, 80 kg on Nov 26 and Dec 10, and 1,800 kcal with 150 g protein on each of the 14 days between. */
  async function seedTwoWeeks(userId: string) {
    await request(userId, "PUT", "/api/goals", goal);
    await request(userId, "POST", "/api/weigh-ins", { clientId: randomUUID(), localDate: "2026-11-26", weightKg: 80 });
    await pool.query(
      `INSERT INTO daily_nutrition_summaries (user_id, local_date, calorie_total, nutrient_totals, goal_snapshot)
       SELECT $1, day::date, 1800, '{"protein": {"amount": "150.000000", "unit": "g"}}'::jsonb, '{}'::jsonb
       FROM generate_series(DATE '2026-11-26', DATE '2026-12-09', INTERVAL '1 day') AS day`,
      [userId],
    );
  }

  async function currentWeight(userId: string) {
    const result = await pool.query<{ current_weight_kg: string }>("SELECT current_weight_kg FROM user_goals WHERE user_id = $1", [userId]);
    return result.rows[0]?.current_weight_kg;
  }

  function request(userId: string, method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", url: string, payload?: object) {
    return app.inject({ method, url, headers: { "x-test-user": userId }, ...(payload ? { payload } : {}) });
  }
});

async function insertUser(pool: Pool, id: string, email: string): Promise<void> {
  await pool.query(
    `INSERT INTO "user" (id, name, email, email_verified, created_at, updated_at)
     VALUES ($1, $2, $3, false, NOW(), NOW())`,
    [id, email, email],
  );
}
