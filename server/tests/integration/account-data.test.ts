import { randomUUID } from "node:crypto";

import { getTableName, is } from "drizzle-orm";
import { PgTable, getTableConfig } from "drizzle-orm/pg-core";
import type { Pool } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { buildApp } from "../../src/app.js";
import { createAuth } from "../../src/auth/auth.js";
import { createDb } from "../../src/db/client.js";
import * as schema from "../../src/db/schema/index.js";
import { exportSections } from "../../src/modules/account/exportSections.js";
import { createNutritionRegistry } from "../../src/providers/nutrition/registry.js";
import {
  createIntegrationPool,
  integrationDatabaseUrl,
  truncateIntegrationDatabase,
} from "./setup.js";

const authConfig = {
  nodeEnv: "test" as const,
  authSecret: "test-secret-that-is-at-least-thirty-two-characters",
  appUrl: "http://127.0.0.1:4000",
  clientOrigins: ["http://localhost:8081"],
};

const personA = { email: "delete-a@example.test", name: "Delete A", password: "person a password value" };
const personB = { email: "delete-b@example.test", name: "Delete B", password: "person b password value" };

const tablesWithUserId = Object.values(schema)
  .filter((value): value is PgTable => is(value, PgTable))
  .filter((table) => getTableConfig(table).columns.some((column) => column.name === "user_id"))
  .map(getTableName);

describe("export my data and delete account", () => {
  const db = createDb(integrationDatabaseUrl);
  const auth = createAuth(db, authConfig);
  let pool: Pool;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let ids: { a: string; b: string };
  let cookies: { a: string; b: string };
  let food: { foodId: string; servingId: string };

  beforeAll(() => {
    pool = createIntegrationPool();
  });

  beforeEach(async () => {
    await truncateIntegrationDatabase(pool);
    // A fresh app per test, so the account routes' rate limit starts at zero.
    app = await buildApp({
      logger: false,
      auth,
      db,
      nutritionProviders: createNutritionRegistry({ nodeEnv: "test" }),
    });
    ids = {
      a: (await auth.api.createUser({ body: personA })).user.id,
      b: (await auth.api.createUser({ body: personB })).user.id,
    };
    cookies = { a: await signIn(personA), b: await signIn(personB) };
    food = await insertChickenFixture(pool);
    await seedPerson(cookies.a, ids.a, "Person A");
    await seedPerson(cookies.b, ids.b, "Person B");
  });

  afterEach(async () => {
    await app?.close();
  });

  afterAll(async () => {
    await pool?.end();
    await db.$client.end();
  });

  it("downloads one JSON file with every section of the person's data and nothing secret", async () => {
    const response = await request(cookies.a, "GET", "/api/me/export");

    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toBe("application/json; charset=utf-8");
    expect(response.headers["content-disposition"]).toMatch(
      /^attachment; filename="openbowl-export-\d{4}-\d{2}-\d{2}\.json"$/,
    );
    const file = response.json();
    expect(file).toMatchObject({ format: "openbowl-export", formatVersion: 1 });
    expect(Object.keys(file.sections)).toEqual(exportSections.map((section) => section.name));
    expect(file.sections.account).toMatchObject({
      id: ids.a,
      name: personA.name,
      email: personA.email,
      signInMethods: [{ providerId: "credential" }],
    });
    expect(file.sections.account.createdAt).toEqual(expect.any(String));
    expect(file.sections.profile).toMatchObject({ displayName: "Person A", timezone: "Asia/Manila" });
    expect(file.sections.goals).toMatchObject({ goalType: "maintain", activityLevel: "sedentary" });

    expect(file.sections.diaryDays).toHaveLength(1);
    const [day] = file.sections.diaryDays;
    expect(day.localDate).toBe("2026-09-09");
    expect(day.entries).toHaveLength(2);
    // 1.5 servings of 100 g chicken at 165 kcal and 31 g protein per 100 g.
    expect(day.entries[0]).toMatchObject({
      entryKind: "food",
      foodNameSnapshot: "Chicken Test Food",
      calorieSnapshot: "247.500000",
      nutrientSnapshot: { protein: { amount: "46.500000", unit: "g" } },
    });
    expect(day.entries[1]).toMatchObject({ entryKind: "quick_add", calorieSnapshot: "350.000000" });
    expect(file.sections.dailySummaries).toEqual([
      expect.objectContaining({ localDate: "2026-09-09", calorieTotal: "597.500000" }),
    ]);

    const secrets = await pool.query<{ secret: string }>(
      `SELECT password AS secret FROM account WHERE user_id = $1
       UNION ALL SELECT token FROM session WHERE user_id = $1`,
      [ids.a],
    );
    expect(secrets.rows.length).toBeGreaterThanOrEqual(2);
    for (const { secret } of secrets.rows) {
      expect(response.body).not.toContain(secret);
    }
    expect(response.body).not.toContain(ids.b);
    expect(response.body).not.toContain(personB.email);
    expect(response.body).not.toContain("Person B");
  });

  it("needs a signed-in person to export", async () => {
    const response = await app.inject({ method: "GET", url: "/api/me/export" });
    expect(response.statusCode).toBe(401);
  });

  it.each([
    ["no body", undefined],
    ["an empty confirmation", { confirmation: "" }],
    ["a lowercase word", { confirmation: "delete" }],
    ["someone else's email", { confirmation: personB.email }],
  ])("keeps the account when the confirmation is %s", async (_label, payload) => {
    const response = await request(cookies.a, "DELETE", "/api/me", payload);

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({
      error: { code: "INVALID_INPUT", message: "Type DELETE or your email to confirm." },
    });
    expect(await rowsFor(ids.a, "user_profiles")).toBe(1);
    expect((await request(cookies.a, "GET", "/api/me")).statusCode).toBe(200);
  });

  it("deletes every row with the person's id and leaves the other person untouched", async () => {
    for (const table of tablesWithUserId) {
      // A new table with a user_id must get seed rows above, so this test proves its delete.
      expect(await rowsFor(ids.a, table), `rows for person A in ${table}`).toBeGreaterThan(0);
      expect(await rowsFor(ids.b, table), `rows for person B in ${table}`).toBeGreaterThan(0);
    }
    const before = await countsFor(ids.b);

    const response = await request(cookies.a, "DELETE", "/api/me", { confirmation: "DELETE" });

    expect(response.statusCode).toBe(204);
    for (const table of tablesWithUserId) {
      expect(await rowsFor(ids.a, table), `rows left for person A in ${table}`).toBe(0);
    }
    const user = await pool.query(`SELECT 1 FROM "user" WHERE id = $1`, [ids.a]);
    expect(user.rowCount).toBe(0);
    const verification = await pool.query(
      "SELECT identifier FROM verification WHERE value = $1 OR identifier = $2",
      [ids.a, personA.email],
    );
    expect(verification.rows).toEqual([]);

    expect(await countsFor(ids.b)).toEqual(before);
    const otherVerification = await pool.query("SELECT 1 FROM verification WHERE value = $1", [ids.b]);
    expect(otherVerification.rowCount).toBe(1);
    expect((await request(cookies.b, "GET", "/api/me/export")).statusCode).toBe(200);
    // Foods are shared and stay for everyone.
    const foods = await pool.query("SELECT 1 FROM foods WHERE id = $1", [food.foodId]);
    expect(foods.rowCount).toBe(1);

    expect((await request(cookies.a, "GET", "/api/me")).statusCode).toBe(401);
    const signInAgain = await app.inject({
      method: "POST",
      url: "/api/auth/sign-in/email",
      payload: { email: personA.email, password: personA.password },
    });
    expect(signInAgain.statusCode).toBe(401);
  });

  it("accepts the person's own email, in any case and with spaces, as the confirmation", async () => {
    const response = await request(cookies.a, "DELETE", "/api/me", {
      confirmation: `  ${personA.email.toUpperCase()} `,
    });

    expect(response.statusCode).toBe(204);
    expect(await rowsFor(ids.a, "user_profiles")).toBe(0);
    expect(await rowsFor(ids.b, "user_profiles")).toBe(1);
  });

  async function signIn(person: { email: string; password: string }): Promise<string> {
    const response = await app.inject({
      method: "POST",
      url: "/api/auth/sign-in/email",
      payload: { email: person.email, password: person.password },
    });
    const setCookie = response.headers["set-cookie"];
    const raw = Array.isArray(setCookie) ? setCookie[0] : setCookie;
    if (!raw) throw new Error("Sign-in did not return a cookie");
    return raw.split(";", 1)[0] ?? "";
  }

  function request(
    cookie: string,
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
    url: string,
    payload?: unknown,
  ) {
    return app.inject({
      method,
      url,
      headers: { cookie },
      ...(payload === undefined ? {} : { payload }),
    });
  }

  async function seedPerson(cookie: string, userId: string, displayName: string) {
    const steps = [
      await request(cookie, "PATCH", "/api/me", {
        displayName,
        dateOfBirth: "1990-01-01",
        biologicalSex: "female",
        heightCm: 170,
        countryCode: "PH",
        timezone: "Asia/Manila",
        languageCode: "en",
        measurementSystem: "metric",
      }),
      await request(cookie, "PUT", "/api/goals", {
        goalType: "maintain",
        startingWeightKg: 70,
        currentWeightKg: 70,
        targetWeightKg: 70,
        weeklyRateKg: 0,
        activityLevel: "sedentary",
        plannedExerciseInActivity: false,
        targetMode: "percentage",
        macros: { protein: 30, carbohydrate: 40, fat: 30 },
      }),
      await request(cookie, "POST", "/api/diary/2026-09-09/entries", {
        clientId: randomUUID(),
        foodId: food.foodId,
        servingId: food.servingId,
        quantity: 1.5,
        mealType: "lunch",
        consumedAt: "2026-09-09T04:00:00.000Z",
      }),
      await request(cookie, "POST", "/api/diary/2026-09-09/quick-add", {
        clientId: randomUUID(),
        calories: 350,
        mealType: "dinner",
        consumedAt: "2026-09-09T11:00:00.000Z",
      }),
    ];
    for (const step of steps) {
      expect(step.statusCode, step.body).toBe(200);
    }
    await pool.query(
      `INSERT INTO verification (identifier, value, expires_at)
       VALUES ($1, $2, NOW() + INTERVAL '1 hour')`,
      [`reset-password:${randomUUID()}`, userId],
    );
  }

  async function rowsFor(userId: string, table: string): Promise<number> {
    const result = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM "${table}" WHERE user_id = $1`,
      [userId],
    );
    return Number(result.rows[0]?.count ?? 0);
  }

  async function countsFor(userId: string) {
    const counts: Record<string, number> = {};
    for (const table of tablesWithUserId) counts[table] = await rowsFor(userId, table);
    return counts;
  }
});

async function insertChickenFixture(pool: Pool): Promise<{ foodId: string; servingId: string }> {
  const foodId = randomUUID();
  const servingId = randomUUID();
  await pool.query(
    `INSERT INTO foods (id, name, normalized_name, food_type, data_quality, verified)
     VALUES ($1, 'Chicken Test Food', 'chicken test food', 'generic', 'verified_authoritative', true)`,
    [foodId],
  );
  await pool.query(
    `INSERT INTO food_servings (id, food_id, serving_name, quantity, unit, gram_weight, is_default, source)
     VALUES ($1, $2, '100 g', 100, 'g', 100, true, 'usda')`,
    [servingId, foodId],
  );
  for (const [name, display, unit, type, order, amount] of [
    ["calories", "Calories", "kcal", "energy", 0, "165"],
    ["protein", "Protein", "g", "macro", 1, "31"],
  ] as const) {
    const nutrientId = randomUUID();
    await pool.query(
      `INSERT INTO nutrient_definitions (id, canonical_name, display_name, unit, nutrient_type, display_order)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [nutrientId, name, display, unit, type, order],
    );
    await pool.query(
      `INSERT INTO food_nutrients (food_id, nutrient_id, amount, basis_quantity, basis_unit)
       VALUES ($1, $2, $3, 100, 'g')`,
      [foodId, nutrientId, amount],
    );
  }
  return { foodId, servingId };
}
