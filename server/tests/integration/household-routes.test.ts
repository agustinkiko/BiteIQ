import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import Fastify, { type FastifyRequest } from "fastify";
import type { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { AuthenticatedUser } from "../../src/auth/types.js";
import { createDb } from "../../src/db/client.js";
import { ApiError, ErrorCode, registerErrorHandler } from "../../src/errors.js";
import { diaryRoutes } from "../../src/modules/diary/routes.js";
import { handOverKitchen } from "../../src/modules/household/repository.js";
import { householdRoutes } from "../../src/modules/household/routes.js";
import { recipesRoutes } from "../../src/modules/recipes/routes.js";
import {
  createIntegrationPool,
  integrationDatabaseUrl,
  truncateIntegrationDatabase,
} from "./setup.js";

const jo = randomUUID();
const mia = randomUUID();
const sam = randomUUID();
const DINNER_AT = "2026-11-24T11:00:00.000Z";

describe("kitchens, recipes and pots", () => {
  const db = createDb(integrationDatabaseUrl);
  let app: ReturnType<typeof Fastify>;
  let pool: Pool;
  let clock = new Date("2026-11-24T08:00:00.000Z");
  let foodId: string;
  let servingId: string;

  beforeAll(async () => {
    pool = createIntegrationPool();
    app = Fastify({ logger: false });
    registerErrorHandler(app);
    await app.register(diaryRoutes, { db, resolveUser });
    await app.register(householdRoutes, { db, resolveUser, now: () => clock });
    await app.register(recipesRoutes, { db, resolveUser });
    await app.ready();
  });

  beforeEach(async () => {
    clock = new Date("2026-11-24T08:00:00.000Z");
    await truncateIntegrationDatabase(pool);
    await insertPerson(pool, jo, "Jo");
    await insertPerson(pool, mia, "Mia");
    await insertPerson(pool, sam, "Sam");
    ({ foodId, servingId } = await insertChickenFixture(pool));
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
    await db.$client.end();
  });

  describe("kitchen", () => {
    it("starts a kitchen with its maker as owner, and a retry returns the same kitchen", async () => {
      const clientId = randomUUID();
      const first = await as(jo, "POST", "/api/household", { clientId });
      const retry = await as(jo, "POST", "/api/household", { clientId });
      const other = await as(jo, "POST", "/api/household", { clientId: randomUUID() });

      expect(first.statusCode).toBe(200);
      expect(first.json().household).toMatchObject({
        name: "Our kitchen",
        role: "owner",
        members: [{ userId: jo, name: "Jo", role: "owner", isYou: true }],
        recipeCount: 0,
        openPotCount: 0,
      });
      expect(retry.json().household.id).toBe(first.json().household.id);
      expect(other.statusCode).toBe(409);
      expect(other.json().error.code).toBe("ALREADY_IN_KITCHEN");
      expect((await pool.query("select id from kitchens")).rowCount).toBe(1);
    });

    it("answers null for a person in no kitchen", async () => {
      const response = await as(sam, "GET", "/api/household");
      expect(response.json()).toEqual({ household: null });
    });
  });

  describe("invites", () => {
    it("stores only a hash of the token and lets one person join once", async () => {
      await startKitchen(jo);
      const created = await as(jo, "POST", "/api/household/invites", { clientId: randomUUID() });
      const { token, expiresAt } = created.json().invite as { token: string; expiresAt: string };

      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/u);
      expect(expiresAt).toBe("2026-12-01T08:00:00.000Z");
      const stored = await pool.query<{ token_hash: string }>("select token_hash from kitchen_invites");
      expect(stored.rows).toHaveLength(1);
      expect(stored.rows[0]!.token_hash).not.toContain(token);
      expect(JSON.stringify(stored.rows)).not.toContain(token);

      const preview = await as(mia, "POST", "/api/household/invites/preview", { token });
      expect(preview.json().invite).toMatchObject({
        kitchenName: "Our kitchen",
        inviterName: "Jo",
        memberCount: 1,
        recipeCount: 0,
      });

      const joined = await as(mia, "POST", "/api/household/join", { token });
      expect(joined.statusCode).toBe(200);
      expect(joined.json().household.members).toMatchObject([
        { userId: jo, role: "owner", isYou: false },
        { userId: mia, role: "member", isYou: true },
      ]);

      const again = await as(mia, "POST", "/api/household/join", { token });
      expect(again.statusCode).toBe(200);

      const reused = await as(sam, "POST", "/api/household/join", { token });
      expect(reused.statusCode).toBe(410);
      expect(reused.json().error).toEqual({
        code: "INVITE_INVALID",
        message: "That invite link was already used. Ask for a new one.",
      });
    });

    it("refuses a link after 7 days, a made-up link, and your own link", async () => {
      await startKitchen(jo);
      const token = await invite(jo);

      expect((await as(jo, "POST", "/api/household/join", { token })).json().error.message).toBe(
        "This is your own invite. Send the link to the person you cook with.",
      );
      const madeUp = await as(mia, "POST", "/api/household/join", { token: "A".repeat(43) });
      expect(madeUp.statusCode).toBe(410);

      clock = new Date("2026-12-01T08:00:01.000Z");
      const late = await as(mia, "POST", "/api/household/join", { token });
      expect(late.statusCode).toBe(410);
      expect(late.json().error.message).toBe("That invite link expired. Ask for a new one.");
      expect((await pool.query("select 1 from kitchen_members where user_id = $1", [mia])).rowCount).toBe(0);
    });

    it("keeps one invite per clientId and gives a retry a working token", async () => {
      await startKitchen(jo);
      const clientId = randomUUID();
      const first = (await as(jo, "POST", "/api/household/invites", { clientId })).json().invite.token;
      const retry = (await as(jo, "POST", "/api/household/invites", { clientId })).json().invite.token;

      expect((await pool.query("select id from kitchen_invites")).rowCount).toBe(1);
      expect((await as(mia, "POST", "/api/household/invites/preview", { token: first })).statusCode).toBe(410);
      expect((await as(mia, "POST", "/api/household/join", { token: retry })).statusCode).toBe(200);
    });

    it("does not let a person in another kitchen join", async () => {
      await startKitchen(jo);
      await startKitchen(mia);
      const response = await as(mia, "POST", "/api/household/join", { token: await invite(jo) });
      expect(response.statusCode).toBe(409);
      expect(response.json().error.code).toBe("ALREADY_IN_KITCHEN");
    });
  });

  describe("members", () => {
    it("lets only the owner remove a member", async () => {
      await kitchenOf(jo, mia, sam);

      const byMember = await as(mia, "DELETE", `/api/household/members/${sam}`);
      expect(byMember.statusCode).toBe(403);

      const byOwner = await as(jo, "DELETE", `/api/household/members/${sam}`);
      expect(byOwner.statusCode).toBe(200);
      expect(byOwner.json().household.members.map((member: { userId: string }) => member.userId)).toEqual([jo, mia]);
      expect((await as(sam, "GET", "/api/household")).json().household).toBeNull();
    });

    it("hands the kitchen to the longest-standing member when the owner leaves, and deletes it when the last one leaves", async () => {
      await kitchenOf(jo, mia, sam);

      expect((await as(jo, "POST", "/api/household/leave")).statusCode).toBe(200);
      const afterOwner = (await as(sam, "GET", "/api/household")).json().household;
      expect(afterOwner.members).toMatchObject([
        { userId: mia, role: "owner" },
        { userId: sam, role: "member" },
      ]);

      await as(sam, "POST", "/api/household/leave");
      await as(mia, "POST", "/api/household/leave");
      expect((await pool.query("select id from kitchens")).rowCount).toBe(0);
    });

    it("hands over in the account deletion path before the user row goes", async () => {
      await kitchenOf(jo, mia);
      const result = await db.transaction(async (tx) => {
        const outcome = await handOverKitchen(tx, jo);
        await tx.execute(sql`delete from "user" where id = ${jo}`);
        return outcome;
      });

      expect(result).toMatchObject({ outcome: "handed_over" });
      expect((await as(mia, "GET", "/api/household")).json().household.members).toMatchObject([
        { userId: mia, role: "owner" },
      ]);
    });

    it("keeps an owner when the owner's user row is deleted directly", async () => {
      await kitchenOf(jo, mia, sam);

      await pool.query(`delete from "user" where id = $1`, [jo]);
      const roles = await pool.query<{ user_id: string; role: string }>(
        "select user_id, role from kitchen_members order by joined_at",
      );
      expect(roles.rows).toEqual([
        { user_id: mia, role: "owner" },
        { user_id: sam, role: "member" },
      ]);

      await pool.query(`delete from "user" where id = any($1::uuid[])`, [[mia, sam]]);
      expect((await pool.query("select id from kitchens")).rowCount).toBe(0);
    });
  });

  describe("recipes", () => {
    it("saves ingredient snapshots and totals, and shares them with the kitchen only", async () => {
      await kitchenOf(jo, mia);
      const clientId = randomUUID();
      const created = await as(jo, "POST", "/api/recipes", recipeInput({ clientId }));
      const retry = await as(jo, "POST", "/api/recipes", recipeInput({ clientId }));

      expect(created.statusCode).toBe(200);
      // 3 × 100 g of a 165 kcal / 100 g food.
      expect(created.json().recipe).toMatchObject({
        name: "Household chili",
        author: { userId: jo, name: "Jo", isYou: true },
        shared: true,
        servings: "4.000",
        totalGrams: "600.0000",
        calorieTotal: "495.000000",
        nutrientTotals: { protein: { amount: "93.000000", unit: "g" } },
        ingredientCount: 1,
        ingredients: [{ name: "Chicken Test Food", consumedGrams: "300.0000", calories: "495.000000" }],
      });
      expect(retry.json().recipe.id).toBe(created.json().recipe.id);

      expect((await as(mia, "GET", "/api/recipes")).json().recipes).toMatchObject([
        { name: "Household chili", author: { name: "Jo", isYou: false } },
      ]);
      expect((await as(sam, "GET", "/api/recipes")).json().recipes).toEqual([]);
      expect((await as(sam, "GET", `/api/recipes/${created.json().recipe.id}`)).statusCode).toBe(404);
      expect((await as(mia, "DELETE", `/api/recipes/${created.json().recipe.id}`)).statusCode).toBe(403);
    });

    it("logs a portion in grams and changes it, priced from the recipe's total weight", async () => {
      await kitchenOf(jo, mia);
      const recipeId = await makeRecipe(jo);

      const logged = await as(mia, "POST", "/api/diary/2026-11-24/recipe-portions", {
        clientId: randomUUID(),
        recipeId,
        grams: 150,
        mealType: "dinner",
        consumedAt: DINNER_AT,
      });
      // 495 kcal over 600 g, 150 g eaten.
      expect(logged.json().diary.entries).toMatchObject([
        { kind: "recipe", recipeId, foodNameSnapshot: "Household chili", consumedGrams: "150.0000", calorieSnapshot: "123.750000" },
      ]);

      const entryId = logged.json().diary.entries[0].id as string;
      const changed = await as(mia, "PATCH", `/api/diary/portions/${entryId}`, {
        grams: 300,
        mealType: "lunch",
        consumedAt: DINNER_AT,
      });
      expect(changed.json().diary.entries).toMatchObject([
        { mealType: "lunch", consumedGrams: "300.0000", calorieSnapshot: "247.500000" },
      ]);

      const outsider = await as(sam, "POST", "/api/diary/2026-11-24/recipe-portions", {
        clientId: randomUUID(),
        recipeId,
        grams: 100,
        mealType: "dinner",
        consumedAt: DINNER_AT,
      });
      expect(outsider.statusCode).toBe(404);
    });
  });

  describe("pots", () => {
    it("shows a cooked pot to the other members with a one-serving suggestion", async () => {
      await kitchenOf(jo, mia);
      const potId = await cookPot(jo, 500);

      const pots = (await as(mia, "GET", "/api/pots")).json().pots;
      expect(pots).toMatchObject([
        {
          id: potId,
          name: "Household chili",
          cook: { userId: jo, name: "Jo", isYou: false },
          cookedGrams: "500.0000",
          calorieTotal: "495.000000",
          takenGrams: "0.0000",
          leftGrams: "500.0000",
          shares: [],
          dismissed: false,
          // 500 g cooked, 4 servings.
          suggestedGrams: "125.0000",
          open: true,
        },
      ]);
      expect((await as(sam, "GET", "/api/pots")).json().pots).toEqual([]);
      expect((await as(jo, "GET", "/api/household")).json().household.openPotCount).toBe(1);
    });

    it("logs a share in a diary, shows others only the grams, and refuses more than is left", async () => {
      await kitchenOf(jo, mia);
      const potId = await cookPot(jo, 500);

      const share = await shareOf(mia, potId, 200);
      expect(share.statusCode).toBe(200);
      // 495 kcal over 500 g cooked, 200 g taken.
      expect(share.json().diary.entries).toMatchObject([
        { kind: "pot", potId, consumedGrams: "200.0000", calorieSnapshot: "198.000000" },
      ]);

      const seenByCook = (await as(jo, "GET", `/api/pots/${potId}`)).json().pot;
      expect(seenByCook).toMatchObject({
        takenGrams: "200.0000",
        leftGrams: "300.0000",
        shares: [{ userId: mia, name: "Mia", grams: "200.0000", isYou: false }],
      });
      expect(Object.keys(seenByCook.shares[0]).sort()).toEqual(["grams", "isYou", "name", "userId"]);

      const tooMuch = await shareOf(jo, potId, 301);
      expect(tooMuch.statusCode).toBe(409);
      expect(tooMuch.json().error).toEqual({ code: "POT_TOO_SMALL", message: "Only 300 g is left in the pot." });

      expect((await shareOf(sam, potId, 10)).statusCode).toBe(404);
      expect((await as(sam, "GET", `/api/pots/${potId}`)).statusCode).toBe(404);
    });

    it("gives grams back to the pot when a share is changed or deleted", async () => {
      await kitchenOf(jo, mia);
      const potId = await cookPot(jo, 500);
      const entryId = (await shareOf(mia, potId, 200)).json().diary.entries[0].id as string;
      await shareOf(jo, potId, 100);

      const grown = await as(mia, "PATCH", `/api/diary/portions/${entryId}`, {
        grams: 400,
        mealType: "dinner",
        consumedAt: DINNER_AT,
      });
      expect(grown.json().diary.entries[0]).toMatchObject({ consumedGrams: "400.0000", calorieSnapshot: "396.000000" });
      const overfull = await as(mia, "PATCH", `/api/diary/portions/${entryId}`, {
        grams: 401,
        mealType: "dinner",
        consumedAt: DINNER_AT,
      });
      expect(overfull.statusCode).toBe(409);

      await as(mia, "DELETE", `/api/diary/entries/${entryId}`);
      expect((await as(jo, "GET", `/api/pots/${potId}`)).json().pot).toMatchObject({
        takenGrams: "100.0000",
        leftGrams: "400.0000",
      });
    });

    it("suggests the person's last share of the same recipe next time", async () => {
      await kitchenOf(jo, mia);
      const first = await cookPot(jo, 500);
      await shareOf(mia, first, 180);
      const second = await cookPot(jo, 900);
      expect((await as(mia, "GET", `/api/pots/${second}`)).json().pot.suggestedGrams).toBe("180.0000");
    });

    it("hides a pot from one person with Not tonight", async () => {
      await kitchenOf(jo, mia);
      const potId = await cookPot(jo, 500);
      await as(mia, "POST", `/api/pots/${potId}/dismiss`);
      await as(mia, "POST", `/api/pots/${potId}/dismiss`);
      expect((await as(mia, "GET", "/api/pots")).json().pots[0].dismissed).toBe(true);
      expect((await as(jo, "GET", "/api/pots")).json().pots[0].dismissed).toBe(false);
    });

    it("adds one share when the same request is sent twice", async () => {
      await kitchenOf(jo, mia);
      const potId = await cookPot(jo, 500);
      const clientId = randomUUID();
      await shareOf(mia, potId, 100, clientId);
      await shareOf(mia, potId, 100, clientId);
      expect((await as(jo, "GET", `/api/pots/${potId}`)).json().pot.takenGrams).toBe("100.0000");
    });

    it("copies a pot share as a snapshot that takes nothing from the pot", async () => {
      await kitchenOf(jo, mia);
      const potId = await cookPot(jo, 500);
      await shareOf(mia, potId, 200);

      const copied = await as(mia, "POST", "/api/diary/2026-11-25/copy", {
        clientId: randomUUID(),
        fromDate: "2026-11-24",
        consumedAt: "2026-11-25T11:00:00.000Z",
      });
      expect(copied.json()).toMatchObject({
        copied: 1,
        diary: { entries: [{ kind: "pot", potId: null, consumedGrams: "200.0000", calorieSnapshot: "198.000000" }] },
      });
      expect((await as(jo, "GET", `/api/pots/${potId}`)).json().pot.takenGrams).toBe("200.0000");
    });
  });

  async function startKitchen(userId: string): Promise<void> {
    const response = await as(userId, "POST", "/api/household", { clientId: randomUUID() });
    expect(response.statusCode).toBe(200);
  }

  async function invite(userId: string): Promise<string> {
    const response = await as(userId, "POST", "/api/household/invites", { clientId: randomUUID() });
    return response.json().invite.token as string;
  }

  /** The owner first, then each member joins in order, one minute apart. */
  async function kitchenOf(owner: string, ...members: string[]): Promise<void> {
    await startKitchen(owner);
    await pool.query("update kitchen_members set joined_at = $2 where user_id = $1", [owner, clock]);
    for (const member of members) {
      clock = new Date(clock.getTime() + 60_000);
      const joined = await as(member, "POST", "/api/household/join", { token: await invite(owner) });
      expect(joined.statusCode).toBe(200);
      // joined_at comes from the database clock, so spread it out for a stable order.
      await pool.query("update kitchen_members set joined_at = $2 where user_id = $1", [member, clock]);
    }
  }

  function recipeInput(overrides: Record<string, unknown> = {}) {
    return {
      clientId: randomUUID(),
      name: "Household chili",
      servings: 4,
      totalGrams: 600,
      ingredients: [{ foodId, servingId, quantity: 3 }],
      ...overrides,
    };
  }

  async function makeRecipe(userId: string): Promise<string> {
    const response = await as(userId, "POST", "/api/recipes", recipeInput());
    return response.json().recipe.id as string;
  }

  async function cookPot(userId: string, cookedGrams: number): Promise<string> {
    const recipes = (await as(userId, "GET", "/api/recipes")).json().recipes as { id: string }[];
    const recipeId = recipes[0]?.id ?? (await makeRecipe(userId));
    const response = await as(userId, "POST", "/api/pots", { clientId: randomUUID(), recipeId, cookedGrams });
    expect(response.statusCode).toBe(200);
    return response.json().pot.id as string;
  }

  function shareOf(userId: string, potId: string, grams: number, clientId = randomUUID()) {
    return as(userId, "POST", "/api/diary/2026-11-24/pot-shares", {
      clientId,
      potId,
      grams,
      mealType: "dinner",
      consumedAt: DINNER_AT,
    });
  }

  function as(userId: string, method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: unknown) {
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

async function insertPerson(pool: Pool, id: string, name: string): Promise<void> {
  await pool.query(
    `INSERT INTO "user" (id, name, email, email_verified, created_at, updated_at)
     VALUES ($1, $2, $3, false, NOW(), NOW())`,
    [id, `${name} account`, `${id}@example.test`],
  );
  await pool.query(
    `INSERT INTO user_profiles
       (user_id, display_name, date_of_birth, biological_sex, height_cm,
        country_code, timezone, language_code, measurement_system)
     VALUES ($1, $2, DATE '1990-01-01', 'unspecified', 170, 'PH', 'Asia/Manila', 'en', 'metric')`,
    [id, name],
  );
}

async function insertChickenFixture(pool: Pool): Promise<{ foodId: string; servingId: string }> {
  const foodId = randomUUID();
  const servingId = randomUUID();
  await pool.query(
    `INSERT INTO foods (id, name, normalized_name, food_type, data_quality, verified)
     VALUES ($1, 'Chicken Test Food', 'chicken test food', 'generic', 'verified_authoritative', true)`,
    [foodId],
  );
  await pool.query(
    `INSERT INTO food_servings
       (id, food_id, serving_name, quantity, unit, gram_weight, is_default, source, source_serving_id)
     VALUES ($1, $2, '100 g', 100, 'g', 100, true, 'usda', '100g')`,
    [servingId, foodId],
  );
  for (const nutrient of [
    ["calories", "Calories", "kcal", "energy", 0, "165"],
    ["protein", "Protein", "g", "macro", 1, "31"],
  ] as const) {
    const nutrientId = randomUUID();
    await pool.query(
      `INSERT INTO nutrient_definitions (id, canonical_name, display_name, unit, nutrient_type, display_order)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [nutrientId, ...nutrient.slice(0, 5)],
    );
    await pool.query(
      `INSERT INTO food_nutrients (food_id, nutrient_id, amount, basis_quantity, basis_unit)
       VALUES ($1, $2, $3, 100, 'g')`,
      [foodId, nutrientId, nutrient[5]],
    );
  }
  return { foodId, servingId };
}
