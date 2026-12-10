import { randomBytes, randomUUID } from "node:crypto";

import type { Pool } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { buildApp } from "../../src/app.js";
import { createAuth } from "../../src/auth/auth.js";
import { createDb } from "../../src/db/client.js";
import { exportSections } from "../../src/modules/account/exportSections.js";
import { pkceChallenge } from "../../src/modules/assistants/oauth.js";
import { SAMPLE_PLATE_JPEG_BASE64 } from "../../src/modules/ai/samplePhoto.js";
import { createNutritionRegistry } from "../../src/providers/nutrition/registry.js";
import { tablesPointingAtUser } from "../account/userTables.js";
import { startFakeAiServer, type FakeAiServer } from "../support/fakeAiServer.js";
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

const tablesWithUserId = tablesPointingAtUser.map((table) => table.name);
const aiKey = (displayName: string) => `sk-test-${displayName.replace(/\W/gu, "").toLowerCase()}-key-77c1`;

describe("export my data and delete account", () => {
  const db = createDb(integrationDatabaseUrl);
  const auth = createAuth(db, authConfig);
  let pool: Pool;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let ids: { a: string; b: string };
  let cookies: { a: string; b: string };
  let food: { foodId: string; servingId: string };
  let seeds: { a: Seed; b: Seed };
  let fakeAi: FakeAiServer;

  beforeAll(async () => {
    pool = createIntegrationPool();
    fakeAi = await startFakeAiServer();
  });

  beforeEach(async () => {
    await truncateIntegrationDatabase(pool);
    // A fresh app per test, so the account routes' rate limit starts at zero.
    app = await buildApp({
      logger: false,
      auth,
      db,
      nutritionProviders: createNutritionRegistry({ nodeEnv: "test" }),
      ai: { secret: "account-data-test-secret-account-data" },
      appUrl: authConfig.appUrl,
    });
    ids = {
      a: (await auth.api.createUser({ body: personA })).user.id,
      b: (await auth.api.createUser({ body: personB })).user.id,
    };
    cookies = { a: await signIn(personA), b: await signIn(personB) };
    food = await insertChickenFixture(pool);
    seeds = {
      a: await seedPerson(cookies.a, ids.a, "Person A"),
      b: await seedPerson(cookies.b, ids.b, "Person B"),
    };
  });

  afterEach(async () => {
    await app?.close();
  });

  afterAll(async () => {
    await fakeAi?.close();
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
    // 1.5 servings of 100 g chicken at 165 kcal and 31 g protein per 100 g.
    expect(day.entries[0]).toMatchObject({
      entryKind: "food",
      foodNameSnapshot: "Chicken Test Food",
      calorieSnapshot: "247.500000",
      nutrientSnapshot: { protein: { amount: "46.500000", unit: "g" } },
    });
    expect(day.entries[1]).toMatchObject({ entryKind: "quick_add", calorieSnapshot: "350.000000" });
    expect(file.sections.dailySummaries).toEqual([
      expect.objectContaining({ localDate: "2026-09-09", calorieTotal: "717.500000" }),
    ]);
    expect(file.sections.goals.adaptiveTarget).toEqual(expect.any(Boolean));
    expect(file.sections.kitchen).toEqual({
      name: "Kitchen of Person A",
      yourRole: "owner",
      members: [{ name: "Person A", role: "owner", joinedAt: expect.any(String), isYou: true }],
    });
    expect(file.sections.recipes).toEqual([
      expect.objectContaining({
        id: seeds.a.recipeId,
        name: "Person A's adobo",
        ingredients: [expect.objectContaining({ foodNameSnapshot: "Chicken Test Food", position: 0 })],
      }),
    ]);
    expect(file.sections.pots).toEqual([expect.objectContaining({ id: seeds.a.potId, recipeId: seeds.a.recipeId })]);
    expect(file.sections.potDismissals).toEqual([expect.objectContaining({ potId: seeds.a.potId })]);
    // Saving the goal also records today's weight (phase 6), so there are two.
    expect(file.sections.weighIns).toHaveLength(2);
    expect(file.sections.weighIns[0]).toMatchObject({ localDate: "2026-09-09", weightKg: "70.000" });
    expect(file.sections.weeklyCheckIns).toEqual([expect.objectContaining({ weekStart: "2026-09-07", choice: "keep" })]);
    expect(file.sections.aiSettings).toEqual({
      mode: "own_key",
      provider: "openai_compatible",
      baseUrl: `${fakeAi.url}/v1`,
      model: "fake/vision-model",
      keySaved: true,
      photoRetention: "30_days",
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
    });
    expect(file.sections.usualPortions).toEqual([
      { foodId: food.foodId, foodName: "Chicken Test Food", grams: "200.0000", updatedAt: expect.any(String) },
    ]);
    expect(file.sections.mealPhotos).toEqual([
      expect.objectContaining({ id: seeds.a.photoId, kind: "meal", mealType: "lunch", photoKept: true, loggedAt: null }),
    ]);
    // The thumbnail is the person's own photo, as a JPEG.
    expect(Buffer.from(file.sections.mealPhotos[0].thumbnailJpegBase64, "base64").subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
    expect(file.sections.mealPhotos[0].reading.items).toHaveLength(3);
    expect(response.body).not.toContain(aiKey("Person A"));
    expect(file.sections.assistantAccess).toEqual({
      allowedScopes: ["diary:read", "meals:write", "weight:read"],
      updatedAt: expect.any(String),
    });
    expect(file.sections.assistantConnections).toEqual([
      {
        id: expect.any(String),
        name: "Claude",
        scopes: ["diary:read", "meals:write"],
        createdAt: expect.any(String),
        lastUsedAt: expect.any(String),
        removedAt: null,
      },
    ]);
    expect(file.sections.assistantActivity).toEqual([
      expect.objectContaining({ tool: "quick_add", outcome: "changed", summary: expect.stringContaining("Added snack") }),
    ]);
    // The snack the assistant added is in the diary, marked with its connection.
    expect(day.entries).toHaveLength(3);
    const byAssistant = (day.entries as { assistantConnectionId: string | null }[])
      .filter((entry) => entry.assistantConnectionId !== null);
    expect(byAssistant).toEqual([
      expect.objectContaining({ entryKind: "quick_add", assistantConnectionId: file.sections.assistantConnections[0].id }),
    ]);
    for (const secret of [seeds.a.accessToken, seeds.a.refreshToken]) {
      expect(response.body).not.toContain(secret);
    }
    const assistantSecrets = await pool.query<{ secret: string }>(
      `SELECT t.token_hash AS secret FROM oauth_tokens t
         JOIN assistant_connections c ON c.id = t.connection_id WHERE c.user_id = $1
       UNION ALL SELECT code_challenge FROM oauth_authorization_requests WHERE user_id = $1
       UNION ALL SELECT code_hash FROM oauth_authorization_requests WHERE user_id = $1 AND code_hash IS NOT NULL`,
      [ids.a],
    );
    expect(assistantSecrets.rows.length).toBeGreaterThanOrEqual(3);
    for (const { secret } of assistantSecrets.rows) {
      expect(response.body).not.toContain(secret);
    }

    const secrets = await pool.query<{ secret: string }>(
      `SELECT password AS secret FROM account WHERE user_id = $1
       UNION ALL SELECT token FROM session WHERE user_id = $1
       UNION ALL SELECT api_key_ciphertext FROM ai_settings WHERE user_id = $1`,
      [ids.a],
    );
    expect(secrets.rows.length).toBeGreaterThanOrEqual(3);
    for (const { secret } of secrets.rows) {
      expect(response.body).not.toContain(secret);
    }
    expect(response.body).not.toContain(ids.b);
    expect(response.body).not.toContain(personB.email);
    expect(response.body).not.toContain("Person B");
    expect(response.body).not.toContain(seeds.b.recipeId);
    expect(response.body).not.toContain(seeds.b.potId);
    expect(response.body).not.toContain(seeds.b.photoId);
    expect(response.body).not.toContain(aiKey("Person B"));
  });

  it("exports the default assistant access when the person never changed it", async () => {
    await pool.query("DELETE FROM assistant_settings WHERE user_id = $1", [ids.b]);
    const file = (await request(cookies.b, "GET", "/api/me/export")).json();
    expect(file.sections.assistantAccess).toEqual({ allowedScopes: ["diary:read", "meals:write"], updatedAt: null });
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
    // Person A's assistant tokens stop at once; person B's assistant keeps working.
    expect((await mcp(seeds.a.accessToken, "tools/list")).statusCode).toBe(401);
    const refreshA = await app.inject({
      method: "POST",
      url: "/api/oauth/token",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      payload: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: seeds.a.refreshToken,
        client_id: seeds.a.clientId,
      }).toString(),
    });
    expect(refreshA.statusCode).toBe(400);
    expect(refreshA.json()).toMatchObject({ error: "invalid_grant" });
    const tokensLeftForA = await pool.query(
      `SELECT 1 FROM oauth_tokens t LEFT JOIN assistant_connections c ON c.id = t.connection_id
        WHERE c.id IS NULL OR c.user_id = $1`,
      [ids.a],
    );
    expect(tokensLeftForA.rowCount).toBe(0);
    expect((await mcp(seeds.b.accessToken, "tools/list")).statusCode).toBe(200);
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

  it("hands a kitchen to the next member when its owner deletes their account", async () => {
    // B moves from their own kitchen into A's, then cooks a pot of A's recipe and takes a share of A's pot.
    expect((await request(cookies.b, "POST", "/api/household/leave")).statusCode).toBe(200);
    const invite = await request(cookies.a, "POST", "/api/household/invites", { clientId: randomUUID() });
    const joined = await request(cookies.b, "POST", "/api/household/join", { token: invite.json().invite.token });
    expect(joined.statusCode, joined.body).toBe(200);
    const kitchenId = joined.json().household.id as string;
    const bPotOfARecipe = await request(cookies.b, "POST", "/api/pots", {
      clientId: randomUUID(),
      recipeId: seeds.a.recipeId,
      cookedGrams: 500,
    });
    expect(bPotOfARecipe.statusCode, bPotOfARecipe.body).toBe(200);
    const share = await request(cookies.b, "POST", "/api/diary/2026-09-10/pot-shares", {
      clientId: randomUUID(),
      potId: seeds.a.potId,
      grams: 100,
      mealType: "dinner",
      consumedAt: new Date().toISOString(),
    });
    expect(share.statusCode, share.body).toBe(200);

    // A's export names B as a member the way Household shows them, and nothing else of B's.
    const exported = await request(cookies.a, "GET", "/api/me/export");
    expect(exported.json().sections.kitchen.members).toEqual([
      { name: "Person A", role: "owner", joinedAt: expect.any(String), isYou: true },
      { name: "Person B", role: "member", joinedAt: expect.any(String), isYou: false },
    ]);
    expect(exported.body).not.toContain(ids.b);
    expect(exported.body).not.toContain(personB.email);
    expect(exported.body).not.toContain("2026-09-10");

    const deleted = await request(cookies.a, "DELETE", "/api/me", { confirmation: "DELETE" });
    expect(deleted.statusCode).toBe(204);

    const members = await pool.query("SELECT user_id, role FROM kitchen_members WHERE kitchen_id = $1", [kitchenId]);
    expect(members.rows).toEqual([{ user_id: ids.b, role: "owner" }]);
    const household = await request(cookies.b, "GET", "/api/household");
    expect(household.json().household).toMatchObject({ id: kitchenId, role: "owner" });
    // A's recipes and pots go with A (cascade). B's pot keeps its numbers and loses the recipe link;
    // B's share keeps its diary numbers and loses the pot link (both `on delete set null`).
    const aRecipes = await pool.query("SELECT 1 FROM recipes WHERE id = $1", [seeds.a.recipeId]);
    const aPots = await pool.query("SELECT 1 FROM pots WHERE id = $1", [seeds.a.potId]);
    expect(aRecipes.rowCount).toBe(0);
    expect(aPots.rowCount).toBe(0);
    const bPot = await pool.query<{ recipe_id: string | null; name_snapshot: string }>(
      "SELECT recipe_id, name_snapshot FROM pots WHERE id = $1",
      [bPotOfARecipe.json().pot.id],
    );
    expect(bPot.rows).toEqual([{ recipe_id: null, name_snapshot: "Person A's adobo" }]);
    const bShare = await pool.query<{ pot_id: string | null; entry_kind: string }>(
      "SELECT pot_id, entry_kind FROM food_entries WHERE user_id = $1 AND entry_kind = 'pot'",
      [ids.b],
    );
    expect(bShare.rows).toEqual([{ pot_id: null, entry_kind: "pot" }]);
  });

  it("deletes a kitchen whose only member deletes their account", async () => {
    const before = await pool.query("SELECT id FROM kitchens");
    expect(before.rowCount).toBe(2);

    expect((await request(cookies.a, "DELETE", "/api/me", { confirmation: "DELETE" })).statusCode).toBe(204);

    const after = await pool.query<{ name: string }>("SELECT name FROM kitchens");
    expect(after.rows).toEqual([{ name: "Kitchen of Person B" }]);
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
    const kitchen = await request(cookie, "POST", "/api/household", { clientId: randomUUID(), name: `Kitchen of ${displayName}` });
    const invite = await request(cookie, "POST", "/api/household/invites", { clientId: randomUUID() });
    const recipe = await request(cookie, "POST", "/api/recipes", {
      clientId: randomUUID(),
      name: `${displayName}'s adobo`,
      servings: 4,
      totalGrams: 800,
      ingredients: [{ foodId: food.foodId, servingId: food.servingId, quantity: 5 }],
    });
    const recipeId = recipe.json().recipe?.id as string;
    const pot = await request(cookie, "POST", "/api/pots", { clientId: randomUUID(), recipeId, cookedGrams: 750 });
    const potId = pot.json().pot?.id as string;
    const dismissal = await request(cookie, "POST", `/api/pots/${potId}/dismiss`);
    const weighIn = await request(cookie, "POST", "/api/weigh-ins", { clientId: randomUUID(), localDate: "2026-09-09", weightKg: 70 });
    // AI for photos against the fake model: settings with a key, one photo read (kept, not logged), one usual portion.
    const aiSettings = await request(cookie, "PUT", "/api/ai/settings", {
      mode: "own_key",
      provider: "openai_compatible",
      baseUrl: `${fakeAi.url}/v1`,
      model: "fake/vision-model",
      apiKey: aiKey(displayName),
      photoRetention: "30_days",
    });
    const photo = await request(cookie, "POST", "/api/photos/read", {
      clientId: randomUUID(),
      kind: "meal",
      mealType: "lunch",
      image: SAMPLE_PLATE_JPEG_BASE64,
      thumbnail: SAMPLE_PLATE_JPEG_BASE64,
    });
    const photoId = photo.json().reading?.photoId as string;
    const usual = await request(cookie, "PUT", "/api/ai/usual-portions", { foodId: food.foodId, grams: 200 });
    const assistantAccess = await request(cookie, "PUT", "/api/assistants/access", {
      allowedScopes: ["diary:read", "meals:write", "weight:read"],
    });
    for (const step of [...steps, kitchen, invite, recipe, pot, dismissal, weighIn, aiSettings, photo, usual, assistantAccess]) {
      expect(step.statusCode, step.body).toBe(200);
    }
    // An assistant signs in through OAuth and adds a snack over MCP.
    const tokens = await connectAssistant(cookie);
    const snack = await mcp(tokens.accessToken, "tools/call", {
      name: "quick_add",
      arguments: { calories: 120, meal: "snack", date: "2026-09-09", time: "20:00", name: `${displayName} snack` },
    });
    expect(snack.json().result.isError, snack.body).toBe(false);
    // A check-in needs a week of weigh-ins through the route, so it is written directly.
    await pool.query(
      `INSERT INTO weekly_check_ins (user_id, week_start, choice, previous_target_kcal, new_target_kcal)
       VALUES ($1, DATE '2026-09-07', 'keep', 2000, 2000)`,
      [userId],
    );
    await pool.query(
      `INSERT INTO verification (identifier, value, expires_at)
       VALUES ($1, $2, NOW() + INTERVAL '1 hour')`,
      [`reset-password:${randomUUID()}`, userId],
    );
    return { recipeId, potId, photoId, ...tokens };
  }

  async function connectAssistant(cookie: string) {
    const register = await app.inject({
      method: "POST",
      url: "/api/oauth/register",
      payload: { client_name: "Claude", redirect_uris: [ASSISTANT_REDIRECT] },
    });
    const clientId = register.json().client_id as string;
    const verifier = randomBytes(48).toString("base64url");
    const authorize = await app.inject({
      method: "GET",
      url: `/api/oauth/authorize?${new URLSearchParams({
        response_type: "code",
        client_id: clientId,
        redirect_uri: ASSISTANT_REDIRECT,
        code_challenge: pkceChallenge(verifier),
        code_challenge_method: "S256",
        state: "s",
        scope: "diary:read meals:write",
      })}`,
    });
    const requestId = new URL(authorize.headers.location as string).searchParams.get("request")!;
    const decision = await request(cookie, "POST", `/api/oauth/requests/${requestId}/decision`, {
      decision: "approve",
      scopes: ["diary:read", "meals:write"],
    });
    const code = new URL(decision.json().redirectTo as string).searchParams.get("code")!;
    const exchanged = await app.inject({
      method: "POST",
      url: "/api/oauth/token",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      payload: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: ASSISTANT_REDIRECT,
        client_id: clientId,
        code_verifier: verifier,
      }).toString(),
    });
    expect(exchanged.statusCode, exchanged.body).toBe(200);
    const body = exchanged.json() as { access_token: string; refresh_token: string };
    return { clientId, accessToken: body.access_token, refreshToken: body.refresh_token };
  }

  function mcp(accessToken: string, method: string, params: Record<string, unknown> = {}) {
    return app.inject({
      method: "POST",
      url: "/api/mcp",
      headers: { authorization: `Bearer ${accessToken}`, "mcp-protocol-version": "2025-06-18" },
      payload: { jsonrpc: "2.0", id: 1, method, params },
    });
  }

  /** Rows in `table` that point at the person through any of its user columns. */
  async function rowsFor(userId: string, table: string): Promise<number> {
    const columns = tablesPointingAtUser.find((entry) => entry.name === table)?.columns ?? ["user_id"];
    const where = columns.map((column) => `"${column}" = $1`).join(" OR ");
    const result = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM "${table}" WHERE ${where}`,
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

type Seed = { recipeId: string; potId: string; photoId: string; clientId: string; accessToken: string; refreshToken: string };

const ASSISTANT_REDIRECT = "http://127.0.0.1:33418/callback";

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
