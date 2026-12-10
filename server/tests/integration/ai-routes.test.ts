import { randomUUID } from "node:crypto";
import { Writable } from "node:stream";

import type { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { buildApp, type AppAiOptions } from "../../src/app.js";
import type { BiteIqAuth } from "../../src/auth/auth.js";
import { createDb } from "../../src/db/client.js";
import { createAiRepository } from "../../src/modules/ai/repository.js";
import { SAMPLE_PLATE_JPEG_BASE64 } from "../../src/modules/ai/samplePhoto.js";
import { createNutritionRegistry } from "../../src/providers/nutrition/registry.js";
import { jpegWithLocation } from "../support/jpeg.js";
import { FAKE_BARCODE, startFakeAiServer, userText, type FakeAiServer } from "../support/fakeAiServer.js";
import { createIntegrationPool, integrationDatabaseUrl, truncateIntegrationDatabase } from "./setup.js";

const SECRET = "integration-test-secret-integration-test";
const KEY = "sk-or-v1-integration-test-key-9f3a";
const jo = randomUUID();
const mia = randomUUID();
const photo = SAMPLE_PLATE_JPEG_BASE64;

describe("AI for photos, photo reading and barcode routes", () => {
  const db = createDb(integrationDatabaseUrl);
  let pool: Pool;
  let fake: FakeAiServer;
  let logs: string[];

  beforeAll(async () => {
    pool = createIntegrationPool();
    fake = await startFakeAiServer({ apiKey: KEY, slowMs: 1000 });
  });

  beforeEach(async () => {
    await truncateIntegrationDatabase(pool);
    fake.requests.length = 0;
    logs = [];
    await insertPerson(pool, jo, "Jo Rivera");
    await insertPerson(pool, mia, "Mia Santos");
  });

  afterAll(async () => {
    await fake.close();
    await pool?.end();
    await db.$client.end();
  });

  async function app(ai: AppAiOptions = {}) {
    const stream = new Writable({
      write(chunk, _encoding, done) {
        logs.push(chunk.toString());
        done();
      },
    });
    const auth = {
      api: {
        getSession: async ({ headers }: { headers: Headers }) => {
          const id = headers.get("x-test-user");
          return id ? { session: { id: "s" }, user: { id, email: `${id}@example.test`, name: "Test" } } : null;
        },
      },
      handler: async () => new Response(null, { status: 404 }),
    } as unknown as BiteIqAuth;
    const built = await buildApp({
      auth,
      db,
      logger: { level: "info", stream },
      nutritionProviders: createNutritionRegistry({ nodeEnv: "test", openFoodFactsUrl: `${fake.url}/off` }),
      ai: { secret: SECRET, ...ai },
      appUrl: "https://openbowl.example.test",
    });
    await built.ready();
    return {
      request: (user: string, method: "GET" | "PUT" | "POST" | "DELETE", url: string, payload?: unknown) =>
        built.inject({ method, url, headers: { "x-test-user": user }, ...(payload === undefined ? {} : { payload }) }),
      close: () => built.close(),
    };
  }

  async function useOpenRouterFake(api: Awaited<ReturnType<typeof app>>, user = jo) {
    // OpenRouter's base URL is fixed, so the fake stands in as "Other OpenAI-compatible" with a key.
    const saved = await api.request(user, "PUT", "/api/ai/settings", {
      mode: "own_key",
      provider: "openai_compatible",
      baseUrl: `${fake.url}/v1`,
      model: "fake/vision-model",
      apiKey: KEY,
      photoRetention: "thumbnail",
    });
    expect(saved.statusCode).toBe(200);
  }

  function readBody(overrides: Record<string, unknown> = {}) {
    return { clientId: randomUUID(), kind: "meal", mealType: "lunch", image: photo, thumbnail: photo, ...overrides };
  }

  it("starts with photo logging off, and an AI read answers 409 with a plain message", async () => {
    const api = await app();
    const settings = await api.request(jo, "GET", "/api/ai/settings");
    expect(settings.json()).toEqual({
      settings: {
        mode: "off",
        provider: null,
        baseUrl: null,
        model: null,
        keySaved: false,
        keyLast4: null,
        photoRetention: "thumbnail",
        ready: false,
        connectionLabel: null,
      },
    });

    const read = await api.request(jo, "POST", "/api/photos/read", readBody());
    expect(read.statusCode).toBe(409);
    expect(read.json()).toEqual({
      error: { code: "AI_NOT_SET_UP", message: "Photo logging is off. Set up an AI model in AI for photos." },
    });
    expect(fake.requests).toHaveLength(0);
    await api.close();
  });

  it("saves an OpenRouter key encrypted, never returns it, never logs it", async () => {
    const api = await app();
    const saved = await api.request(jo, "PUT", "/api/ai/settings", {
      mode: "own_key",
      provider: "openrouter",
      model: "google/gemini-2.5-flash",
      apiKey: KEY,
      photoRetention: "30_days",
    });

    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toEqual({
      settings: {
        mode: "own_key",
        provider: "openrouter",
        baseUrl: null,
        model: "google/gemini-2.5-flash",
        keySaved: true,
        keyLast4: "9f3a",
        photoRetention: "30_days",
        ready: true,
        connectionLabel: "OpenRouter, with your own key",
      },
    });
    const read = await api.request(jo, "GET", "/api/ai/settings");
    expect(read.body).not.toContain(KEY);
    const stored = await pool.query<{ api_key_ciphertext: string }>("SELECT api_key_ciphertext FROM ai_settings");
    expect(stored.rows[0]?.api_key_ciphertext).toMatch(/^v1\./u);
    expect(stored.rows[0]?.api_key_ciphertext).not.toContain(KEY);
    expect(logs.join("")).not.toContain(KEY);

    // Changing the model alone keeps the saved key.
    const kept = await api.request(jo, "PUT", "/api/ai/settings", {
      mode: "own_key",
      provider: "openrouter",
      model: "openai/gpt-4o-mini",
      photoRetention: "30_days",
    });
    expect(kept.json().settings).toMatchObject({ keySaved: true, keyLast4: "9f3a", model: "openai/gpt-4o-mini" });
    await api.close();
  });

  it("asks for a key the first time, and again when the provider changes", async () => {
    const api = await app();
    const noKey = await api.request(jo, "PUT", "/api/ai/settings", {
      mode: "own_key",
      provider: "anthropic",
      model: "claude-model",
      photoRetention: "thumbnail",
    });
    expect(noKey.statusCode).toBe(400);
    expect(noKey.json().error.message).toBe("Enter your API key.");

    await api.request(jo, "PUT", "/api/ai/settings", {
      mode: "own_key", provider: "anthropic", model: "claude-model", apiKey: "sk-ant-test-1234", photoRetention: "thumbnail",
    });
    const switched = await api.request(jo, "PUT", "/api/ai/settings", {
      mode: "own_key", provider: "openai", model: "gpt-4o-mini", photoRetention: "thumbnail",
    });
    expect(switched.statusCode).toBe(400);

    const noUrl = await api.request(jo, "PUT", "/api/ai/settings", {
      mode: "own_key", provider: "openai_compatible", model: "llava", photoRetention: "thumbnail",
    });
    expect(noUrl.json().error.message).toBe("Enter the base URL of your OpenAI-compatible server.");
    await api.close();
  });

  it("uses a model on the person's server with no key", async () => {
    const api = await app();
    const saved = await api.request(jo, "PUT", "/api/ai/settings", {
      mode: "server_model", baseUrl: "http://ollama.local:11434/v1", model: "llava", photoRetention: "forever",
    });
    expect(saved.json().settings).toMatchObject({
      mode: "server_model", keySaved: false, ready: true, connectionLabel: "The model on your server",
    });
    await api.close();
  });

  it("reads a photo: each food matched in the food database at the guessed grams", async () => {
    const api = await app();
    await useOpenRouterFake(api);

    const response = await api.request(jo, "POST", "/api/photos/read", readBody({ words: "chicken with rice" }));

    expect(response.statusCode).toBe(200);
    const reading = response.json().reading;
    expect(reading).toMatchObject({ kind: "meal", status: "ready", reason: null, cookingFat: "likely" });
    expect(reading.photoId).toEqual(expect.any(String));
    // Calories come from the food database: chicken 165, rice 130, broccoli 35 kcal per 100 g.
    expect(
      reading.items.map((item: { name: string; grams: number; lowGrams: number; highGrams: number; match: { food: { name: string }; calories: string } }) => [
        item.name, item.grams, item.lowGrams, item.highGrams, item.match.food.name, Number(item.match.calories),
      ]),
    ).toEqual([
      ["Chicken thigh, grilled", 150, 120, 180, "Chicken Test Food", 247.5],
      ["White rice, cooked", 180, 150, 220, "White Rice Test Food", 234],
      ["Broccoli, steamed", 90, 70, 110, "Broccoli Test Food", 31.5],
    ]);
    expect(fake.requests).toHaveLength(1);
    expect(fake.requests[0]?.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(userText(fake.requests[0]!.body as Record<string, unknown>)).toBe(
      'This is a photo of their lunch.\nThey added: "chicken with rice"',
    );
    expect(logs.join("")).not.toContain(KEY);
    await api.close();
  });

  it("sends the model the photo without location, the meal and usual portions, and nothing else about the person", async () => {
    const api = await app();
    await useOpenRouterFake(api);
    await pool.query(
      `INSERT INTO user_goals (user_id, goal_type, starting_weight_kg, current_weight_kg, target_weight_kg,
         activity_level, equation, equation_inputs, bmr_kcal, activity_multiplier, tdee_kcal,
         calorie_adjustment_kcal, calorie_target_kcal, protein_target_g, carbohydrate_target_g, fat_target_g, target_mode)
       VALUES ($1, 'lose', 91.3, 87.6, 72.4, 'sedentary', 'mifflin_st_jeor', '{}', 1700, 1.2, 2040, -500, 1540, 140, 150, 50, 'grams')`,
      [jo],
    );
    const first = await api.request(jo, "POST", "/api/photos/read", readBody());
    const rice = first.json().reading.items[1].match.food;
    const noted = await api.request(jo, "PUT", "/api/ai/usual-portions", { foodId: rice.id, grams: 220 });
    expect(noted.json()).toEqual({ usualPortion: { foodId: rice.id, foodName: "White Rice Test Food", grams: 220 } });
    await logEntry(api, jo, first.json().reading.items[0].match, first.json().reading.photoId);

    await api.request(jo, "POST", "/api/photos/read", readBody({ image: jpegWithLocation().toString("base64") }));

    const sent = fake.requests[1]!.body as Record<string, unknown>;
    expect(userText(sent)).toBe(
      "This is a photo of their lunch.\nTheir usual portions, when you see these foods:\n- White Rice Test Food: 220 g",
    );
    const everything = JSON.stringify(sent);
    for (const private_ of ["Jo Rivera", "Profile Name", `${jo}@example.test`, jo, "87.6", "72.4", "1540", "Chicken Test Food"]) {
      expect(everything).not.toContain(private_);
    }
    const imageUrl = JSON.stringify(sent).match(/data:image\/jpeg;base64,([A-Za-z0-9+/=]+)/u)?.[1] ?? "";
    const imageSent = Buffer.from(imageUrl, "base64");
    expect(imageSent.length).toBeGreaterThan(1000);
    expect(imageSent.includes("GPSLatitude")).toBe(false);
    expect(imageSent.includes("Exif")).toBe(false);
    await api.close();
  });

  it("answers a retry with the same client id from the first reading", async () => {
    const api = await app();
    await useOpenRouterFake(api);
    const body = readBody();
    const first = await api.request(jo, "POST", "/api/photos/read", body);
    const again = await api.request(jo, "POST", "/api/photos/read", body);
    expect(again.json()).toEqual(first.json());
    expect(fake.requests).toHaveLength(1);
    await api.close();
  });

  it("keeps a thumbnail only by default, the photo too for 30 days, and strips location from both", async () => {
    const api = await app();
    await useOpenRouterFake(api);
    const withLocation = jpegWithLocation().toString("base64");
    await api.request(jo, "POST", "/api/photos/read", readBody({ image: withLocation, thumbnail: withLocation }));
    await api.request(jo, "PUT", "/api/ai/settings", {
      mode: "own_key", provider: "openai_compatible", baseUrl: `${fake.url}/v1`, model: "fake/vision-model", photoRetention: "30_days",
    });
    await api.request(jo, "POST", "/api/photos/read", readBody({ image: withLocation, thumbnail: withLocation }));

    const rows = await pool.query<{ image: Buffer | null; thumbnail: Buffer }>(
      "SELECT image, thumbnail FROM meal_photos ORDER BY created_at",
    );
    expect(rows.rows.map((row) => row.image === null)).toEqual([true, false]);
    for (const row of rows.rows) {
      expect(row.thumbnail.includes("GPSLatitude")).toBe(false);
      expect(row.image?.includes("GPSLatitude") ?? false).toBe(false);
    }
    await api.close();
  });

  it("says so when the model is not sure, and keeps no photo", async () => {
    const api = await app();
    await useOpenRouterFake(api);
    const response = await api.request(jo, "POST", "/api/photos/read", readBody({ words: "unsure" }));
    expect(response.json().reading).toEqual({
      kind: "meal",
      photoId: null,
      status: "unsure",
      reason: "The photo is dark and the food is mixed together. I'd rather ask than guess.",
      items: [],
      cookingFat: "unknown",
    });
    expect((await pool.query("SELECT 1 FROM meal_photos")).rowCount).toBe(0);
    await api.close();
  });

  it("explains a broken model answer plainly, and search still works", async () => {
    const api = await app();
    await useOpenRouterFake(api);
    const broken = await api.request(jo, "POST", "/api/photos/read", readBody({ words: "broken" }));
    expect(broken.statusCode).toBe(502);
    expect(broken.json()).toEqual({
      error: { code: "AI_PROVIDER_FAILED", message: "The AI model's answer could not be read." },
    });
    const search = await api.request(jo, "GET", "/api/foods/search?q=chicken");
    expect(search.statusCode).toBe(200);
    expect(search.json().foods[0].name).toBe("Chicken Test Food");
    await api.close();
  });

  it("gives up on a slow model with a plain message", async () => {
    const api = await app({ timeoutMs: 200 });
    await useOpenRouterFake(api);
    const slow = await api.request(jo, "POST", "/api/photos/read", readBody({ words: "slow" }));
    expect(slow.statusCode).toBe(502);
    expect(slow.json().error.message).toBe("Your AI model took too long to answer.");
    await api.close();
  });

  it("reports a key the provider refuses", async () => {
    const api = await app();
    await api.request(jo, "PUT", "/api/ai/settings", {
      mode: "own_key", provider: "openai_compatible", baseUrl: `${fake.url}/v1`, model: "m", apiKey: "sk-wrong-key-0000", photoRetention: "thumbnail",
    });
    const refused = await api.request(jo, "POST", "/api/photos/read", readBody());
    expect(refused.json().error).toEqual({
      code: "AI_PROVIDER_FAILED",
      message: "Your AI provider did not accept the API key.",
    });
    await api.close();
  });

  it("limits photo reads per person", async () => {
    const api = await app({ readsPerMinute: 2 });
    await useOpenRouterFake(api);
    await useOpenRouterFake(api, mia);
    expect((await api.request(jo, "POST", "/api/photos/read", readBody())).statusCode).toBe(200);
    expect((await api.request(jo, "POST", "/api/photos/words", { mealType: "lunch", text: "rice" })).statusCode).toBe(200);
    const third = await api.request(jo, "POST", "/api/photos/read", readBody());
    expect(third.statusCode).toBe(429);
    expect(third.json().error.code).toBe("RATE_LIMITED");
    expect((await api.request(mia, "POST", "/api/photos/read", readBody())).statusCode).toBe(200);
    await api.close();
  });

  it("refuses a photo that is not a JPEG", async () => {
    const api = await app();
    await useOpenRouterFake(api);
    const png = Buffer.from("\x89PNG\r\n\x1a\n0000000000", "binary").toString("base64");
    const response = await api.request(jo, "POST", "/api/photos/read", readBody({ image: png }));
    expect(response.statusCode).toBe(400);
    expect(response.json().error.message).toBe("The photo must be a JPEG.");
    expect(fake.requests).toHaveLength(0);
    await api.close();
  });

  it("reads words for \"Tell me in words\"", async () => {
    const api = await app();
    await useOpenRouterFake(api);
    const response = await api.request(jo, "POST", "/api/photos/words", { mealType: "dinner", text: "rice and broccoli" });
    expect(response.json().reading.items.map((item: { match: { food: { name: string } } }) => item.match.food.name)).toEqual([
      "White Rice Test Food",
      "Broccoli Test Food",
    ]);
    expect(response.json().reading.photoId).toBeNull();
    await api.close();
  });

  it("logs photo items as diary foods marked as photo, linked to the person's own photo only", async () => {
    const api = await app();
    await useOpenRouterFake(api);
    const reading = (await api.request(jo, "POST", "/api/photos/read", readBody())).json().reading;

    const day = await logEntry(api, jo, reading.items[1].match, reading.photoId);
    expect(day.statusCode).toBe(200);
    expect(day.json().diary.entries[0]).toMatchObject({
      kind: "food",
      foodNameSnapshot: "White Rice Test Food",
      calorieSnapshot: "234.000000",
      captureMethod: "photo",
      photoId: reading.photoId,
    });
    const logged = await pool.query("SELECT logged_at FROM meal_photos WHERE id = $1", [reading.photoId]);
    expect(logged.rows[0].logged_at).not.toBeNull();

    const thumbnail = await api.request(jo, "GET", `/api/photos/${reading.photoId}/thumbnail`);
    expect(thumbnail.json().thumbnail).toMatch(/^data:image\/jpeg;base64,\/9j\//u);
    expect((await api.request(mia, "GET", `/api/photos/${reading.photoId}/thumbnail`)).statusCode).toBe(404);

    await insertProfile(pool, mia);
    const stolen = await logEntry(api, mia, reading.items[1].match, reading.photoId);
    expect(stolen.statusCode).toBe(400);
    expect(stolen.json().error.message).toBe("That photo is no longer kept. Take it again.");
    await api.close();
  });

  it("discards a photo that was read but not logged, and keeps a logged one", async () => {
    const api = await app();
    await useOpenRouterFake(api);
    const kept = (await api.request(jo, "POST", "/api/photos/read", readBody())).json().reading;
    const dropped = (await api.request(jo, "POST", "/api/photos/read", readBody())).json().reading;
    await logEntry(api, jo, kept.items[0].match, kept.photoId);

    expect((await api.request(jo, "DELETE", `/api/photos/${kept.photoId}`)).json()).toEqual({ discarded: false });
    expect((await api.request(mia, "DELETE", `/api/photos/${dropped.photoId}`)).json()).toEqual({ discarded: false });
    expect((await api.request(jo, "DELETE", `/api/photos/${dropped.photoId}`)).json()).toEqual({ discarded: true });
    const left = await pool.query<{ id: string }>("SELECT id FROM meal_photos");
    expect(left.rows.map((row) => row.id)).toEqual([kept.photoId]);
    await api.close();
  });

  it("reads a nutrition label into a new food", async () => {
    const api = await app();
    await useOpenRouterFake(api);
    const response = await api.request(jo, "POST", "/api/photos/read", readBody({ kind: "label" }));
    const reading = response.json().reading;
    expect(reading).toMatchObject({
      kind: "label",
      status: "ready",
      food: {
        name: "Oat drink, barista",
        brand: "Store brand",
        foodType: "user_created",
        basisUnit: "ml",
        calories: "59.000000",
        nutrients: { protein: { amount: "1.000000" }, sodium: { amount: "40.000000", unit: "mg" } },
      },
    });
    expect(reading.food.servings.map((serving: { name: string }) => serving.name)).toEqual(["100 ml", "1 glass (250 ml)"]);
    expect((await api.request(jo, "GET", `/api/foods/${reading.food.id}`)).statusCode).toBe(200);
    await api.close();
  });

  it("tests the saved settings with the bundled sample photo", async () => {
    const api = await app();
    await useOpenRouterFake(api);
    const response = await api.request(jo, "POST", "/api/ai/test");
    expect(response.json()).toEqual({ test: { seconds: 1, found: 3, matched: 3, allUsda: false } });
    expect(JSON.stringify(fake.requests[0]?.body)).toContain(SAMPLE_PLATE_JPEG_BASE64.slice(0, 200));
    expect((await pool.query("SELECT 1 FROM meal_photos")).rowCount).toBe(0);
    await api.close();
  });

  it("looks up a barcode in Open Food Facts once, then serves it from the foods database", async () => {
    const api = await app();
    const first = await api.request(jo, "GET", `/api/foods/barcode/${FAKE_BARCODE}`);
    expect(first.statusCode).toBe(200);
    expect(first.json().food).toMatchObject({
      name: "The original oat-ly barista edition oat drink",
      brand: "Oatly",
      foodType: "branded",
      basisUnit: "ml",
      calories: "61.000000",
      source: { provider: "openfoodfacts", externalId: FAKE_BARCODE, verificationState: "community" },
    });
    const again = await api.request(mia, "GET", `/api/foods/barcode/${FAKE_BARCODE}`);
    expect(again.json().food.id).toBe(first.json().food.id);
    const search = await api.request(jo, "GET", "/api/foods/search?q=oat-ly");
    expect(search.json().foods.map((food: { id: string }) => food.id)).toContain(first.json().food.id);

    const unknown = await api.request(jo, "GET", "/api/foods/barcode/1234567890128");
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json().error).toEqual({ code: "BARCODE_NOT_FOUND", message: "Open Food Facts does not know this barcode." });
    expect((await api.request(jo, "GET", "/api/foods/barcode/12ab")).statusCode).toBe(400);
    await api.close();
  });

  it("removes a person's AI settings, photos and usual portions with their account", async () => {
    const api = await app();
    await useOpenRouterFake(api);
    const reading = (await api.request(jo, "POST", "/api/photos/read", readBody())).json().reading;
    await api.request(jo, "PUT", "/api/ai/usual-portions", { foodId: reading.items[1].match.food.id, grams: 200 });
    await pool.query('DELETE FROM "user" WHERE id = $1', [jo]);
    for (const table of ["ai_settings", "meal_photos", "usual_portions"]) {
      expect((await pool.query(`SELECT 1 FROM ${table}`)).rowCount).toBe(0);
    }
    await api.close();
  });
});

describe("meal photo cleanup", () => {
  const db = createDb(integrationDatabaseUrl);
  let pool: Pool;

  beforeAll(() => {
    pool = createIntegrationPool();
  });

  afterAll(async () => {
    await pool?.end();
    await db.$client.end();
  });

  it("enforces 30 days, thumbnail only, and drops photos never logged after a day", async () => {
    await truncateIntegrationDatabase(pool);
    const now = new Date("2026-12-10T12:00:00.000Z");
    const day = 24 * 60 * 60 * 1000;
    const people = { thirty: randomUUID(), forever: randomUUID(), thumbnail: randomUUID() };
    for (const [retention, id] of Object.entries(people)) {
      await insertPerson(pool, id, retention);
      await pool.query(
        "INSERT INTO ai_settings (user_id, photo_retention) VALUES ($1, $2)",
        [id, retention === "thirty" ? "30_days" : retention],
      );
    }
    const insert = async (userId: string, ageDays: number, logged: boolean) => {
      const created = new Date(now.getTime() - ageDays * day);
      const result = await pool.query<{ id: string }>(
        `INSERT INTO meal_photos (user_id, client_id, kind, meal_type, thumbnail, image, reading, logged_at, created_at)
         VALUES ($1, $2, 'meal', 'lunch', '\\x00', '\\x01', '{}', $3, $4) RETURNING id`,
        [userId, randomUUID(), logged ? created : null, created],
      );
      return result.rows[0]!.id;
    };
    const thirtyOld = await insert(people.thirty, 31, true);
    const thirtyNew = await insert(people.thirty, 29, true);
    const foreverOld = await insert(people.forever, 400, true);
    const thumbnailNew = await insert(people.thumbnail, 0, true);
    const unloggedOld = await insert(people.forever, 2, false);
    const unloggedNew = await insert(people.forever, 0.5, false);

    const result = await createAiRepository(db).cleanupPhotos(now);

    expect(result).toEqual({ imagesDropped: 2, unloggedDeleted: 1 });
    const rows = await pool.query<{ id: string; has_image: boolean }>(
      "SELECT id, image IS NOT NULL AS has_image FROM meal_photos",
    );
    const state = Object.fromEntries(rows.rows.map((row) => [row.id, row.has_image]));
    expect(state).toEqual({
      [thirtyOld]: false,
      [thirtyNew]: true,
      [foreverOld]: true,
      [thumbnailNew]: false,
      [unloggedNew]: true,
    });
    expect(state[unloggedOld]).toBeUndefined();
  });
});

async function logEntry(
  api: { request: (user: string, method: "POST", url: string, payload: unknown) => Promise<{ statusCode: number; json: () => { diary: { entries: unknown[] }; error: { message: string } } }> },
  user: string,
  portion: { food: { id: string }; servingId: string; quantity: string },
  photoId: string,
) {
  return api.request(user, "POST", "/api/diary/2026-12-10/entries", {
    clientId: randomUUID(),
    foodId: portion.food.id,
    servingId: portion.servingId,
    quantity: portion.quantity,
    mealType: "lunch",
    consumedAt: "2026-12-10T04:00:00.000Z",
    captureMethod: "photo",
    photoId,
  });
}

async function insertPerson(pool: Pool, id: string, name: string) {
  await pool.query(
    `INSERT INTO "user" (id, name, email, email_verified, created_at, updated_at) VALUES ($1, $2, $3, false, NOW(), NOW())`,
    [id, name, `${id}@example.test`],
  );
  if (name === "Jo Rivera") await insertProfile(pool, id);
}

async function insertProfile(pool: Pool, id: string) {
  await pool.query(
    `INSERT INTO user_profiles (user_id, display_name, date_of_birth, biological_sex, height_cm, country_code, timezone, language_code, measurement_system)
     VALUES ($1, 'Profile Name', DATE '1990-01-01', 'unspecified', 170, 'PH', 'Asia/Manila', 'en', 'metric')`,
    [id],
  );
}
