import Fastify from "fastify";
import { afterAll, describe, expect, it } from "vitest";

import { setAuthenticatedUser } from "../../src/auth/guard.js";
import { createDb } from "../../src/db/client.js";
import { registerErrorHandler } from "../../src/errors.js";
import { foodRoutes } from "../../src/modules/foods/routes.js";
import { createNutritionRegistry } from "../../src/providers/nutrition/registry.js";

// The sources route never queries the database; the pool is never connected.
const db = createDb("postgresql://biteiq:biteiq@127.0.0.1:1/unused_test");

afterAll(async () => {
  await db.$client.end();
});

async function sourcesFor(config: { nodeEnv: string; usdaApiKey?: string }, signedIn = true) {
  const app = Fastify({ logger: false });
  registerErrorHandler(app);
  app.addHook("preHandler", async (request) => {
    if (signedIn) setAuthenticatedUser(request, { id: "u1", email: "u1@example.test", name: "U" });
  });
  await app.register(foodRoutes, { db, providers: createNutritionRegistry(config) });
  const response = await app.inject({ method: "GET", url: "/api/foods/sources" });
  await app.close();
  return response;
}

describe("GET /api/foods/sources", () => {
  it("answers USDA FoodData Central when the server has a key", async () => {
    const response = await sourcesFor({ nodeEnv: "production", usdaApiKey: "key-for-test" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      sources: [
        {
          id: "usda",
          name: "USDA FoodData Central",
          attribution: "U.S. Department of Agriculture, Agricultural Research Service",
          testData: false,
        },
      ],
    });
  });

  it("answers USDA alone in development with a key, because search then skips the development foods", async () => {
    const response = await sourcesFor({ nodeEnv: "development", usdaApiKey: "key-for-test" });
    expect(response.json().sources.map((source: { id: string }) => source.id)).toEqual(["usda"]);
  });

  it("answers the development foods, marked as test data, in development without a key", async () => {
    const response = await sourcesFor({ nodeEnv: "development" });
    expect(response.json().sources).toEqual([
      expect.objectContaining({ id: "development", testData: true }),
    ]);
  });

  it("answers no sources in production without a key", async () => {
    const response = await sourcesFor({ nodeEnv: "production" });
    expect(response.json()).toEqual({ sources: [] });
  });

  it("needs a signed-in person", async () => {
    const response = await sourcesFor({ nodeEnv: "production" }, false);
    expect(response.statusCode).toBe(401);
  });
});
