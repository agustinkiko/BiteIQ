import { randomUUID } from "node:crypto";

import Fastify, { type FastifyRequest } from "fastify";
import type { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { AuthenticatedUser } from "../../src/auth/types.js";
import { createDb } from "../../src/db/client.js";
import { ApiError, ErrorCode, registerErrorHandler } from "../../src/errors.js";
import { diaryRoutes } from "../../src/modules/diary/routes.js";
import {
  createIntegrationPool,
  integrationDatabaseUrl,
  truncateIntegrationDatabase,
} from "./setup.js";

const userAId = randomUUID();
const userBId = randomUUID();

describe("diary route plugin", () => {
  const db = createDb(integrationDatabaseUrl);
  let app: ReturnType<typeof Fastify>;
  let pool: Pool;
  let foodId: string;
  let servingId: string;

  beforeAll(async () => {
    pool = createIntegrationPool();
    app = Fastify({ logger: false });
    registerErrorHandler(app);
    await app.register(diaryRoutes, { db, resolveUser });
    await app.ready();
  });

  beforeEach(async () => {
    await truncateIntegrationDatabase(pool);
    await insertUserProfile(pool, userAId, "Asia/Manila");
    await insertUserProfile(pool, userBId, "America/New_York");
    ({ foodId, servingId } = await insertChickenFixture(pool));
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
    await db.$client.end();
  });

  it("requires an authenticated user from the injected resolver", async () => {
    const response = await app.inject({ method: "GET", url: "/api/diary/2026-09-09" });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({
      error: { code: "AUTH_REQUIRED", message: "Sign in to continue." },
    });
  });

  it("derives ownership, Manila local date, and nutrition on the server", async () => {
    const response = await requestAs(
      userAId,
      "POST",
      "/api/diary/2026-09-09/entries",
      entryInput({ consumedAt: "2026-09-08T16:30:00.000Z" }),
    );

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      diary: {
        localDate: "2026-09-09",
        entries: [
          {
            userId: userAId,
            foodNameSnapshot: "Chicken Test Food",
            calorieSnapshot: "247.500000",
            nutrientSnapshot: {
              protein: { amount: "46.500000", unit: "g" },
            },
          },
        ],
        summary: { calorieTotal: "247.500000" },
      },
    });

    const stored = await pool.query<{ user_id: string; local_date: string }>(
      `SELECT e.user_id, d.local_date::text
       FROM food_entries e
       JOIN diary_days d ON d.id = e.diary_day_id`,
    );
    expect(stored.rows).toEqual([{ user_id: userAId, local_date: "2026-09-09" }]);
  });

  it("supports reading, updating, and deleting the authenticated user's entry", async () => {
    const created = await requestAs(
      userAId,
      "POST",
      "/api/diary/2026-09-09/entries",
      entryInput(),
    );
    const entryId = created.json().diary.entries[0].id as string;

    const updated = await requestAs(
      userAId,
      "PATCH",
      `/api/diary/entries/${entryId}`,
      {
        foodId,
        servingId,
        quantity: 3,
        mealType: "dinner",
        consumedAt: "2026-09-08T16:30:00.000Z",
      },
    );
    const read = await requestAs(userAId, "GET", "/api/diary/2026-09-09");
    const deleted = await requestAs(
      userAId,
      "DELETE",
      `/api/diary/entries/${entryId}`,
    );

    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({
      diary: {
        entries: [{ id: entryId, mealType: "dinner", calorieSnapshot: "495.000000" }],
        summary: { calorieTotal: "495.000000" },
      },
    });
    expect(read.json()).toMatchObject({
      diary: { entries: [{ id: entryId }], summary: { calorieTotal: "495.000000" } },
    });
    expect(deleted.statusCode).toBe(200);
    expect(deleted.json()).toMatchObject({
      diary: { entries: [], summary: { calorieTotal: "0.000000" } },
    });
  });

  it("returns the same neutral 404 when User A updates or deletes User B's entry UUID", async () => {
    const created = await requestAs(
      userBId,
      "POST",
      "/api/diary/2026-09-08/entries",
      entryInput({ consumedAt: "2026-09-08T16:30:00.000Z" }),
    );
    const entryId = created.json().diary.entries[0].id as string;

    const updated = await requestAs(
      userAId,
      "PATCH",
      `/api/diary/entries/${entryId}`,
      {
        foodId,
        servingId,
        quantity: 3,
        mealType: "dinner",
        consumedAt: "2026-09-08T16:30:00.000Z",
      },
    );
    const deleted = await requestAs(
      userAId,
      "DELETE",
      `/api/diary/entries/${entryId}`,
    );

    for (const response of [updated, deleted]) {
      expect(response.statusCode).toBe(404);
      expect(response.json()).toEqual({
        error: {
          code: "DIARY_ENTRY_NOT_FOUND",
          message: "Diary entry not found.",
        },
      });
    }
    const stillOwned = await pool.query<{ user_id: string }>(
      "SELECT user_id FROM food_entries WHERE id = $1",
      [entryId],
    );
    expect(stillOwned.rows).toEqual([{ user_id: userBId }]);
  });

  it.each(["2026-02-30", "2026-9-8", "1899-12-31", "2101-01-01"])(
    'rejects invalid or unsupported diary date "%s"',
    async (date) => {
      const response = await requestAs(userAId, "GET", `/api/diary/${date}`);

      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ error: { code: "INVALID_INPUT" } });
    },
  );

  it.each([
    ["unknown field", { unexpected: true }],
    ["owner", { userId: userBId }],
    ["local date", { localDate: "2026-09-08" }],
    ["food snapshot", { foodNameSnapshot: "Injected food" }],
    ["calorie snapshot", { calorieSnapshot: "1" }],
    ["nutrient snapshot", { nutrientSnapshot: {} }],
  ])("rejects a client-supplied %s", async (_label, extra) => {
    const response = await requestAs(
      userAId,
      "POST",
      "/api/diary/2026-09-09/entries",
      { ...entryInput(), ...extra },
    );

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: { code: "INVALID_INPUT" } });
  });

  it.each([
    ["zero quantity", { quantity: 0 }],
    ["negative quantity", { quantity: -1 }],
    ["unsupported meal", { mealType: "brunch" }],
  ])("rejects %s", async (_label, patch) => {
    const response = await requestAs(
      userAId,
      "POST",
      "/api/diary/2026-09-09/entries",
      { ...entryInput(), ...patch },
    );

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: { code: "INVALID_INPUT" } });
  });

  it.each(["0.00001", "1e-4", " 1", "1 ", ".5"])(
    'returns strict INVALID_INPUT for unsafe quantity "%s"',
    async (quantity) => {
      const response = await requestAs(
        userAId,
        "POST",
        "/api/diary/2026-09-09/entries",
        { ...entryInput(), quantity },
      );

      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({
        error: { code: "INVALID_INPUT" },
      });
    },
  );

  describe("quick add", () => {
    it("saves a calorie estimate with no food, serving or weight", async () => {
      const response = await requestAs(
        userAId,
        "POST",
        "/api/diary/2026-09-09/quick-add",
        quickAddInput({ proteinGrams: 20 }),
      );

      expect(response.statusCode).toBe(200);
      expect(response.json().diary.entries).toEqual([
        expect.objectContaining({
          kind: "quick_add",
          userId: userAId,
          mealType: "dinner",
          foodId: null,
          servingSnapshot: null,
          consumedGrams: null,
          consumedMilliliters: null,
          foodNameSnapshot: "Quick add",
          calorieSnapshot: "350.000000",
          nutrientSnapshot: { protein: { amount: "20.000000", unit: "g" } },
        }),
      ]);
      expect(response.json().diary.summary.calorieTotal).toBe("350.000000");
    });

    it("adds to the day total next to a food entry, which stays kind food", async () => {
      await requestAs(userAId, "POST", "/api/diary/2026-09-09/entries", entryInput());
      const response = await requestAs(
        userAId,
        "POST",
        "/api/diary/2026-09-09/quick-add",
        quickAddInput({ name: "Street food" }),
      );

      const diary = response.json().diary;
      expect(diary.summary.calorieTotal).toBe("597.500000");
      expect(
        diary.entries.map((entry: { kind: string; foodNameSnapshot: string }) => [
          entry.kind,
          entry.foodNameSnapshot,
        ]),
      ).toEqual([
        ["food", "Chicken Test Food"],
        ["quick_add", "Street food"],
      ]);
    });

    it("saves one entry when the same request is sent twice", async () => {
      const input = quickAddInput();
      await requestAs(userAId, "POST", "/api/diary/2026-09-09/quick-add", input);
      const repeat = await requestAs(
        userAId,
        "POST",
        "/api/diary/2026-09-09/quick-add",
        input,
      );

      expect(repeat.statusCode).toBe(200);
      expect(repeat.json().diary.entries).toHaveLength(1);
      expect(repeat.json().diary.summary.calorieTotal).toBe("350.000000");
    });

    it("changes the number and the meal, and can be deleted", async () => {
      const created = await requestAs(
        userAId,
        "POST",
        "/api/diary/2026-09-09/quick-add",
        quickAddInput(),
      );
      const entryId = created.json().diary.entries[0].id as string;

      const values = quickAddValues({ calories: 500, mealType: "lunch" });
      const updated = await requestAs(
        userAId,
        "PATCH",
        `/api/diary/quick-add/${entryId}`,
        values,
      );
      const deleted = await requestAs(
        userAId,
        "DELETE",
        `/api/diary/entries/${entryId}`,
      );

      expect(updated.statusCode).toBe(200);
      expect(updated.json()).toMatchObject({
        diary: {
          entries: [
            { id: entryId, kind: "quick_add", mealType: "lunch", calorieSnapshot: "500.000000" },
          ],
          summary: { calorieTotal: "500.000000" },
        },
      });
      expect(deleted.json()).toMatchObject({
        diary: { entries: [], summary: { calorieTotal: "0.000000" } },
      });
    });

    it("returns 404 when User A changes User B's quick add", async () => {
      const created = await requestAs(
        userBId,
        "POST",
        "/api/diary/2026-09-08/quick-add",
        quickAddInput(),
      );
      const entryId = created.json().diary.entries[0].id as string;
      const values = quickAddValues({ calories: 1 });

      const response = await requestAs(
        userAId,
        "PATCH",
        `/api/diary/quick-add/${entryId}`,
        values,
      );

      expect(response.statusCode).toBe(404);
      const stored = await pool.query<{ calorie_snapshot: string }>(
        "SELECT calorie_snapshot FROM food_entries WHERE id = $1",
        [entryId],
      );
      expect(stored.rows).toEqual([{ calorie_snapshot: "350.000000" }]);
    });

    it.each([
      ["zero calories", { calories: 0 }],
      ["negative calories", { calories: -5 }],
      ["a huge number", { calories: 20_001 }],
      ["calories as text", { calories: "350" }],
      ["a negative macro", { fatGrams: -1 }],
      ["an empty name", { name: "  " }],
      ["a food id", { foodId: randomUUID() }],
      ["a client-set snapshot", { calorieSnapshot: "1" }],
    ])("rejects %s", async (_label, patch) => {
      const response = await requestAs(
        userAId,
        "POST",
        "/api/diary/2026-09-09/quick-add",
        { ...quickAddInput(), ...patch },
      );

      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ error: { code: "INVALID_INPUT" } });
    });
  });

  describe("copy", () => {
    const sep8 = "2026-09-08T04:00:00.000Z";
    const sep9 = "2026-09-09T04:00:00.000Z";

    beforeEach(async () => {
      await requestAs(
        userAId,
        "POST",
        "/api/diary/2026-09-08/entries",
        entryInput({ mealType: "lunch", consumedAt: sep8 }),
      );
      await requestAs(
        userAId,
        "POST",
        "/api/diary/2026-09-08/quick-add",
        quickAddInput({ mealType: "dinner", consumedAt: sep8 }),
      );
    });

    it("copies a whole day, and a repeat of the request adds nothing", async () => {
      const input = { clientId: randomUUID(), fromDate: "2026-09-08", consumedAt: sep9 };

      const first = await requestAs(userAId, "POST", "/api/diary/2026-09-09/copy", input);
      const repeat = await requestAs(userAId, "POST", "/api/diary/2026-09-09/copy", input);

      expect(first.statusCode).toBe(200);
      expect(first.json().copied).toBe(2);
      expect(first.json().diary).toMatchObject({
        localDate: "2026-09-09",
        entries: [
          { kind: "food", mealType: "lunch", foodId, calorieSnapshot: "247.500000" },
          { kind: "quick_add", mealType: "dinner", calorieSnapshot: "350.000000" },
        ],
        summary: { calorieTotal: "597.500000" },
      });
      expect(repeat.json().copied).toBe(0);
      expect(repeat.json().diary.entries).toHaveLength(2);
      expect(repeat.json().diary.summary.calorieTotal).toBe("597.500000");

      const source = await requestAs(userAId, "GET", "/api/diary/2026-09-08");
      expect(source.json().diary.entries).toHaveLength(2);
    });

    it("copies one meal when a meal is named", async () => {
      const response = await requestAs(userAId, "POST", "/api/diary/2026-09-09/copy", {
        clientId: randomUUID(),
        fromDate: "2026-09-08",
        mealType: "dinner",
        consumedAt: sep9,
      });

      expect(response.json().copied).toBe(1);
      expect(response.json().diary).toMatchObject({
        entries: [{ kind: "quick_add", mealType: "dinner" }],
        summary: { calorieTotal: "350.000000" },
      });
    });

    it("copies nothing from another user's day", async () => {
      const response = await requestAs(userBId, "POST", "/api/diary/2026-09-09/copy", {
        clientId: randomUUID(),
        fromDate: "2026-09-08",
        consumedAt: "2026-09-09T16:00:00.000Z",
      });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({ copied: 0, diary: { entries: [] } });
    });

    it.each([
      ["the same day as the source", { fromDate: "2026-09-09" }],
      ["a time that is not on the target day", { consumedAt: sep8 }],
      ["an invalid source date", { fromDate: "2026-02-30" }],
      ["an unknown field", { userId: userBId }],
    ])("rejects %s", async (_label, patch) => {
      const response = await requestAs(userAId, "POST", "/api/diary/2026-09-09/copy", {
        clientId: randomUUID(),
        fromDate: "2026-09-08",
        consumedAt: sep9,
        ...patch,
      });

      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ error: { code: "INVALID_INPUT" } });
      const target = await requestAs(userAId, "GET", "/api/diary/2026-09-09");
      expect(target.json().diary.entries).toEqual([]);
    });
  });

  describe("previous meals", () => {
    it("names the latest earlier day for each meal, and skips the day itself", async () => {
      const log = (date: string, mealType: string, quantity: number) =>
        requestAs(userAId, "POST", `/api/diary/${date}/entries`, {
          ...entryInput({ mealType, quantity }),
          consumedAt: `${date}T04:00:00.000Z`,
        });
      await log("2026-09-06", "dinner", 2);
      await log("2026-09-07", "lunch", 1);
      await log("2026-09-08", "lunch", 1);
      await requestAs(userAId, "POST", "/api/diary/2026-09-08/quick-add", {
        ...quickAddInput({ mealType: "lunch", name: "Soup" }),
        consumedAt: "2026-09-08T04:00:00.000Z",
      });
      await log("2026-09-09", "dinner", 1);
      await log("2026-09-08", "breakfast", 1);
      await requestAs(
        userBId,
        "POST",
        "/api/diary/2026-09-08/entries",
        entryInput({ mealType: "snack", consumedAt: "2026-09-08T16:00:00.000Z" }),
      );

      const response = await requestAs(
        userAId,
        "GET",
        "/api/diary/2026-09-09/previous-meals",
      );

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({
        meals: [
          {
            mealType: "breakfast",
            localDate: "2026-09-08",
            entryCount: 1,
            calorieTotal: "165.000000",
            names: ["Chicken Test Food"],
          },
          {
            mealType: "lunch",
            localDate: "2026-09-08",
            entryCount: 2,
            calorieTotal: "515.000000",
            names: ["Chicken Test Food", "Soup"],
          },
          {
            mealType: "dinner",
            localDate: "2026-09-06",
            entryCount: 1,
            calorieTotal: "330.000000",
            names: ["Chicken Test Food"],
          },
        ],
      });
    });
  });

  function quickAddValues(overrides: Record<string, unknown> = {}) {
    return {
      calories: 350,
      mealType: "dinner",
      consumedAt: "2026-09-08T16:30:00.000Z",
      ...overrides,
    };
  }

  function quickAddInput(overrides: Record<string, unknown> = {}) {
    return { clientId: randomUUID(), ...quickAddValues(overrides) };
  }

  function entryInput(overrides: Record<string, unknown> = {}) {
    return {
      clientId: randomUUID(),
      foodId,
      servingId,
      quantity: 1.5,
      mealType: "lunch",
      consumedAt: "2026-09-08T16:30:00.000Z",
      ...overrides,
    };
  }

  function requestAs(
    userId: string,
    method: "GET" | "POST" | "PATCH" | "DELETE",
    url: string,
    payload?: unknown,
  ) {
    return app.inject({
      method,
      url,
      headers: { "x-test-user": userId },
      ...(payload === undefined ? {} : { payload }),
    });
  }
});

async function resolveUser(request: FastifyRequest): Promise<AuthenticatedUser> {
  const id = request.headers["x-test-user"];
  if (typeof id !== "string") {
    throw new ApiError(401, ErrorCode.AUTH_REQUIRED, "Sign in to continue.");
  }
  return { id, email: `${id}@example.test`, name: id };
}

async function insertUserProfile(
  pool: Pool,
  id: string,
  timezone: string,
): Promise<void> {
  await pool.query(
    `INSERT INTO "user" (id, name, email, email_verified, created_at, updated_at)
     VALUES ($1, 'Diary Route User', $2, false, NOW(), NOW())`,
    [id, `${id}@example.test`],
  );
  await pool.query(
    `INSERT INTO user_profiles
       (user_id, display_name, date_of_birth, biological_sex, height_cm,
        country_code, timezone, language_code, measurement_system)
     VALUES ($1, 'Diary Route User', DATE '1990-01-01', 'unspecified', 170,
             'PH', $2, 'en', 'metric')`,
    [id, timezone],
  );
}

async function insertChickenFixture(
  pool: Pool,
): Promise<{ foodId: string; servingId: string }> {
  const foodId = randomUUID();
  const servingId = randomUUID();
  await pool.query(
    `INSERT INTO foods
       (id, name, normalized_name, brand, food_type, data_quality, verified)
     VALUES ($1, 'Chicken Test Food', 'chicken test food', 'Fixture Farm',
             'generic', 'verified_authoritative', true)`,
    [foodId],
  );
  await pool.query(
    `INSERT INTO food_servings
       (id, food_id, serving_name, quantity, unit, gram_weight,
        is_default, source, source_serving_id)
     VALUES ($1, $2, '100 g', 100, 'g', 100, true, 'usda', '100g')`,
    [servingId, foodId],
  );
  for (const nutrient of [
    ["calories", "Calories", "kcal", "energy", 0, "165"],
    ["protein", "Protein", "g", "macro", 1, "31"],
  ] as const) {
    const nutrientId = randomUUID();
    await pool.query(
      `INSERT INTO nutrient_definitions
         (id, canonical_name, display_name, unit, nutrient_type, display_order)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [nutrientId, ...nutrient.slice(0, 5)],
    );
    await pool.query(
      `INSERT INTO food_nutrients
         (food_id, nutrient_id, amount, basis_quantity, basis_unit)
       VALUES ($1, $2, $3, 100, 'g')`,
      [foodId, nutrientId, nutrient[5]],
    );
  }
  return { foodId, servingId };
}
