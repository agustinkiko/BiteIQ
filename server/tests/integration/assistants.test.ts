import { randomBytes, randomUUID } from "node:crypto";

import type { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { buildApp } from "../../src/app.js";
import type { BiteIqAuth } from "../../src/auth/auth.js";
import { createDb } from "../../src/db/client.js";
import { pkceChallenge } from "../../src/modules/assistants/oauth.js";
import type { NutritionProviderRegistry } from "../../src/providers/nutrition/types.js";
import {
  createIntegrationPool,
  integrationDatabaseUrl,
  truncateIntegrationDatabase,
} from "./setup.js";

const APP_URL = "https://openbowl.example.test";
const REDIRECT_URI = "https://claude.example.test/api/mcp/auth_callback";
const users = {
  jo: { id: randomUUID(), email: "jo@example.test", cookie: "session=jo" },
  sam: { id: randomUUID(), email: "sam@example.test", cookie: "session=sam" },
};
type Person = (typeof users)[keyof typeof users];

describe("assistants over MCP", () => {
  const db = createDb(integrationDatabaseUrl);
  let pool: Pool;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let inject: Awaited<ReturnType<typeof buildApp>>["inject"];
  let testNumber = 0;

  beforeAll(async () => {
    pool = createIntegrationPool();
    app = await buildApp({
      logger: false,
      db,
      auth: testAuth(),
      nutritionProviders: emptyRegistry(),
      appUrl: APP_URL,
    });
    await app.ready();
  });

  beforeEach(async () => {
    // Each test comes from its own address, so the per-address rate limits
    // count one test at a time.
    testNumber += 1;
    const remoteAddress = `10.0.9.${testNumber}`;
    inject = ((options: Parameters<typeof app.inject>[0]) =>
      app.inject({ ...(options as object), remoteAddress })) as typeof app.inject;
    await truncateIntegrationDatabase(pool);
    for (const person of Object.values(users)) {
      await insertPerson(pool, person);
    }
    await insertChicken(pool);
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
    await db.$client.end();
  });

  async function asPerson(person: Person, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, body?: unknown) {
    return inject({
      method,
      url,
      headers: { cookie: person.cookie },
      ...(body === undefined ? {} : { payload: body as object }),
    });
  }

  async function register(extra: Record<string, unknown> = {}) {
    const response = await inject({
      method: "POST",
      url: "/api/oauth/register",
      payload: { client_name: "Claude", redirect_uris: [REDIRECT_URI], ...extra },
    });
    expect(response.statusCode).toBe(201);
    return response.json() as { client_id: string; client_secret?: string };
  }

  async function authorize(clientId: string, verifier: string, extra: Record<string, string> = {}) {
    const query = new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: REDIRECT_URI,
      code_challenge: pkceChallenge(verifier),
      code_challenge_method: "S256",
      state: "state-123",
      resource: `${APP_URL}/api/mcp`,
      ...extra,
    });
    return inject({ method: "GET", url: `/api/oauth/authorize?${query}` });
  }

  async function approve(person: Person, requestId: string, scopes: string[]) {
    const response = await asPerson(person, "POST", `/api/oauth/requests/${requestId}/decision`, {
      decision: "approve",
      scopes,
    });
    expect(response.statusCode).toBe(200);
    return new URL(response.json().redirectTo as string);
  }

  async function token(form: Record<string, string>) {
    return inject({
      method: "POST",
      url: "/api/oauth/token",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      payload: new URLSearchParams(form).toString(),
    });
  }

  /** The whole sign-in, as Claude does it. Returns the client and its tokens. */
  async function connect(person: Person, scopes: string[]) {
    const client = await register();
    const verifier = randomBytes(48).toString("base64url");
    const redirect = await authorize(client.client_id, verifier);
    const requestId = new URL(redirect.headers.location as string).searchParams.get("request")!;
    const back = await approve(person, requestId, scopes);
    const exchanged = await token({
      grant_type: "authorization_code",
      code: back.searchParams.get("code")!,
      redirect_uri: REDIRECT_URI,
      client_id: client.client_id,
      code_verifier: verifier,
    });
    expect(exchanged.statusCode).toBe(200);
    const tokens = exchanged.json() as { access_token: string; refresh_token: string };
    return { clientId: client.client_id, accessToken: tokens.access_token, refreshToken: tokens.refresh_token };
  }

  async function mcp(accessToken: string, method: string, params: Record<string, unknown> = {}) {
    return inject({
      method: "POST",
      url: "/api/mcp",
      headers: {
        authorization: `Bearer ${accessToken}`,
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2025-06-18",
      },
      payload: { jsonrpc: "2.0", id: 1, method, params },
    });
  }

  async function callTool(accessToken: string, name: string, args: Record<string, unknown> = {}) {
    const response = await mcp(accessToken, "tools/call", { name, arguments: args });
    expect(response.statusCode).toBe(200);
    return response.json().result as {
      isError: boolean;
      content: { type: string; text: string }[];
      structuredContent?: Record<string, unknown>;
    };
  }

  async function activity(person: Person) {
    const response = await asPerson(person, "GET", "/api/assistants/activity");
    expect(response.statusCode).toBe(200);
    return response.json().activity as {
      id: string;
      outcome: string;
      summary: string;
      detail: string | null;
      canUndo: boolean;
      undoneAt: string | null;
      allowedAt: string | null;
      assistantName: string;
    }[];
  }

  async function diary(person: Person, date: string) {
    const response = await asPerson(person, "GET", `/api/diary/${date}`);
    return response.json().diary as {
      entries: { id: string; calorieSnapshot: string; consumedGrams: string | null; mealType: string; assistant: { name: string } | null }[];
      summary: { calorieTotal: string };
    };
  }

  it("serves the discovery documents at the addresses MCP clients look for", async () => {
    for (const path of ["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/api/mcp"]) {
      const response = await inject({ method: "GET", url: path });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({
        resource: `${APP_URL}/api/mcp`,
        authorization_servers: [APP_URL],
        scopes_supported: ["diary:read", "meals:write", "goals:write", "weight:read"],
      });
    }
    const server = await inject({ method: "GET", url: "/.well-known/oauth-authorization-server" });
    expect(server.json()).toMatchObject({
      issuer: APP_URL,
      authorization_endpoint: `${APP_URL}/api/oauth/authorize`,
      token_endpoint: `${APP_URL}/api/oauth/token`,
      registration_endpoint: `${APP_URL}/api/oauth/register`,
      code_challenge_methods_supported: ["S256"],
      grant_types_supported: ["authorization_code", "refresh_token"],
    });

    const anonymous = await inject({ method: "POST", url: "/api/mcp", payload: { jsonrpc: "2.0", id: 1, method: "tools/list" } });
    expect(anonymous.statusCode).toBe(401);
    expect(anonymous.headers["www-authenticate"]).toBe(
      `Bearer resource_metadata="${APP_URL}/.well-known/oauth-protected-resource/api/mcp"`,
    );
  });

  it("runs the OAuth dance: register, authorize, approve with PKCE, token, refresh, revoke", async () => {
    const client = await register();
    const verifier = randomBytes(48).toString("base64url");

    const redirect = await authorize(client.client_id, verifier);
    expect(redirect.statusCode).toBe(302);
    const approvePage = new URL(redirect.headers.location as string);
    expect(`${approvePage.origin}${approvePage.pathname}`).toBe(`${APP_URL}/connect/approve`);
    const requestId = approvePage.searchParams.get("request")!;

    expect((await inject({ method: "GET", url: `/api/oauth/requests/${requestId}` })).statusCode).toBe(401);
    const shown = await asPerson(users.jo, "GET", `/api/oauth/requests/${requestId}`);
    expect(shown.json()).toEqual({
      request: {
        id: requestId,
        clientName: "Claude",
        redirectHost: "claude.example.test",
        requestedScopes: ["diary:read", "meals:write", "goals:write", "weight:read"],
        allowedScopes: ["diary:read", "meals:write"],
        expiresAt: expect.any(String),
      },
      signedInAs: "jo@example.test",
    });

    // goals:write is off on M3, so it is not granted even when ticked.
    const back = await approve(users.jo, requestId, ["diary:read", "goals:write"]);
    expect(`${back.origin}${back.pathname}`).toBe(REDIRECT_URI);
    expect(back.searchParams.get("state")).toBe("state-123");
    expect(back.searchParams.get("iss")).toBe(APP_URL);
    const code = back.searchParams.get("code")!;
    expect((await asPerson(users.jo, "POST", `/api/oauth/requests/${requestId}/decision`, { decision: "deny" })).statusCode).toBe(410);

    const wrongVerifier = await token({
      grant_type: "authorization_code", code, redirect_uri: REDIRECT_URI, client_id: client.client_id,
      code_verifier: randomBytes(48).toString("base64url"),
    });
    expect(wrongVerifier.statusCode).toBe(400);
    expect(wrongVerifier.json()).toMatchObject({ error: "invalid_grant" });

    const exchanged = await token({
      grant_type: "authorization_code", code, redirect_uri: REDIRECT_URI, client_id: client.client_id, code_verifier: verifier,
    });
    expect(exchanged.statusCode).toBe(200);
    expect(exchanged.headers["cache-control"]).toBe("no-store");
    const first = exchanged.json();
    expect(first).toMatchObject({ token_type: "Bearer", expires_in: 3600, scope: "diary:read" });
    expect((await mcp(first.access_token, "ping")).statusCode).toBe(200);

    const stored = await pool.query<{ token_hash: string }>("select token_hash from oauth_tokens");
    const storedCodes = await pool.query<{ code_hash: string }>("select code_hash from oauth_authorization_requests");
    const secrets = [first.access_token, first.refresh_token, code];
    for (const value of [...stored.rows.map((row) => row.token_hash), ...storedCodes.rows.map((row) => row.code_hash)]) {
      expect(secrets).not.toContain(value);
    }

    const refreshed = await token({ grant_type: "refresh_token", refresh_token: first.refresh_token, client_id: client.client_id });
    expect(refreshed.statusCode).toBe(200);
    const second = refreshed.json();
    expect(second.refresh_token).not.toBe(first.refresh_token);
    expect((await mcp(second.access_token, "ping")).statusCode).toBe(200);

    // A used code, or a rotated-out refresh token, revokes what was issued.
    const replay = await token({
      grant_type: "authorization_code", code, redirect_uri: REDIRECT_URI, client_id: client.client_id, code_verifier: verifier,
    });
    expect(replay.json()).toMatchObject({ error: "invalid_grant" });
    expect((await mcp(second.access_token, "ping")).statusCode).toBe(401);

    const again = await connect(users.jo, ["diary:read"]);
    const revoke = await inject({
      method: "POST",
      url: "/api/oauth/revoke",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      payload: new URLSearchParams({ token: again.accessToken, client_id: again.clientId }).toString(),
    });
    expect(revoke.statusCode).toBe(200);
    const afterRevoke = await mcp(again.accessToken, "ping");
    expect(afterRevoke.statusCode).toBe(401);
    expect(afterRevoke.headers["www-authenticate"]).toContain('error="invalid_token"');
    const reuse = await token({ grant_type: "refresh_token", refresh_token: again.refreshToken, client_id: again.clientId });
    expect(reuse.statusCode).toBe(200);
    const stale = await token({ grant_type: "refresh_token", refresh_token: again.refreshToken, client_id: again.clientId });
    expect(stale.json()).toMatchObject({ error: "invalid_grant" });
    expect((await mcp(reuse.json().access_token, "ping")).statusCode).toBe(401);
  });

  it("checks redirect URIs, PKCE and client secrets", async () => {
    const plainHttp = await inject({
      method: "POST", url: "/api/oauth/register",
      payload: { client_name: "Bad", redirect_uris: ["http://evil.example.test/cb"] },
    });
    expect(plainHttp.json()).toMatchObject({ error: "invalid_redirect_uri" });
    const loopback = await register({ redirect_uris: ["http://localhost:33418/callback"] });
    expect(loopback.client_id).toBeTruthy();

    const client = await register();
    const otherRedirect = await authorize(client.client_id, "x".repeat(43), { redirect_uri: "https://claude.example.test/other" });
    expect(otherRedirect.statusCode).toBe(400);
    expect(otherRedirect.headers.location).toBeUndefined();

    const plain = await authorize(client.client_id, "x".repeat(43), { code_challenge_method: "plain" });
    expect(plain.statusCode).toBe(302);
    expect(new URL(plain.headers.location as string).searchParams.get("error")).toBe("invalid_request");

    const confidential = await register({ token_endpoint_auth_method: "client_secret_post" });
    expect(confidential.client_secret).toMatch(/^obcs_/u);
    const verifier = randomBytes(48).toString("base64url");
    const redirect = await authorize(confidential.client_id, verifier);
    const requestId = new URL(redirect.headers.location as string).searchParams.get("request")!;
    const back = await approve(users.jo, requestId, ["diary:read"]);
    const form = {
      grant_type: "authorization_code", code: back.searchParams.get("code")!, redirect_uri: REDIRECT_URI,
      client_id: confidential.client_id, code_verifier: verifier,
    };
    expect((await token({ ...form, client_secret: "obcs_wrong" })).statusCode).toBe(401);
    expect((await token({ ...form, client_secret: confidential.client_secret! })).statusCode).toBe(200);
  });

  it("answers initialize and lists the tools, with read_weight only once weight access is given", async () => {
    const { accessToken } = await connect(users.jo, ["diary:read", "meals:write"]);
    const init = await mcp(accessToken, "initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "test", version: "1" },
    });
    expect(init.json().result).toMatchObject({
      protocolVersion: "2025-06-18",
      capabilities: { tools: {} },
      serverInfo: { name: "openbowl" },
    });
    const notification = await inject({
      method: "POST", url: "/api/mcp",
      headers: { authorization: `Bearer ${accessToken}` },
      payload: { jsonrpc: "2.0", method: "notifications/initialized" },
    });
    expect(notification.statusCode).toBe(202);

    const list = await mcp(accessToken, "tools/list");
    const names = (list.json().result.tools as { name: string; inputSchema: { type: string } }[]).map((tool) => tool.name);
    expect(names).toEqual([
      "read_diary_day", "daily_totals", "search_foods", "log_food", "quick_add",
      "edit_entry", "delete_entry", "read_goals", "set_calorie_target",
    ]);
    expect(names.some((name) => name.includes("weight"))).toBe(false);

    const unknown = await mcp(accessToken, "tools/call", { name: "read_mood", arguments: {} });
    expect(unknown.json().error).toMatchObject({ code: -32602 });
  });

  it("refuses read_weight without weight access, then reads weigh-ins and the trend after Allow", async () => {
    await putGoal(users.jo);
    const { accessToken } = await connect(users.jo, ["diary:read", "meals:write"]);
    for (const [localDate, weightKg] of [["2026-11-20", 80.4], ["2026-11-24", 79.8], ["2026-11-27", 79.5]] as const) {
      const saved = await asPerson(users.jo, "POST", "/api/weigh-ins", { clientId: randomUUID(), localDate, weightKg });
      expect(saved.statusCode).toBe(200);
    }
    const listed = async () =>
      ((await mcp(accessToken, "tools/list")).json().result.tools as { name: string }[]).map((tool) => tool.name);

    const refused = await callTool(accessToken, "read_weight", { from: "2026-11-01", to: "2026-11-30" });
    expect(refused.isError).toBe(true);
    expect(refused.content[0]!.text).toContain("read your weight");
    const [refusal] = await activity(users.jo);
    expect(refusal).toMatchObject({ outcome: "refused", summary: "Refused: read weight" });

    const blocked = await asPerson(users.jo, "POST", `/api/assistants/activity/${refusal!.id}/allow`);
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().error.message).toBe('Turn on "Read my weight" on Assistants first.');

    // The M3 switch alone sets the maximum. This assistant still needs Allow.
    await asPerson(users.jo, "PUT", "/api/assistants/access", {
      allowedScopes: ["diary:read", "meals:write", "weight:read"],
    });
    expect(await listed()).not.toContain("read_weight");
    expect((await asPerson(users.jo, "POST", `/api/assistants/activity/${refusal!.id}/allow`)).statusCode).toBe(200);
    expect(await listed()).toContain("read_weight");

    const read = await callTool(accessToken, "read_weight", { from: "2026-11-01", to: "2026-11-30" });
    expect(read.isError).toBe(false);
    expect(read.structuredContent).toMatchObject({
      from: "2026-11-01",
      to: "2026-11-30",
      display_unit: "kg",
      weigh_ins: [
        { date: "2026-11-20", weight_kg: 80.4 },
        { date: "2026-11-24", weight_kg: 79.8 },
        { date: "2026-11-27", weight_kg: 79.5 },
      ],
      latest_trend: { date: expect.any(String), trend_kg: expect.any(Number) },
    });
    const [readRow] = await activity(users.jo);
    expect(readRow).toMatchObject({ outcome: "read", summary: "Read weight, Sun, Nov 1 to Mon, Nov 30", detail: "3 weigh-ins" });
    expect((await callTool(accessToken, "read_weight", { from: "2025-01-01", to: "2026-11-30" })).isError).toBe(true);

    // Turning the switch off on M3 hides the tool again.
    await asPerson(users.jo, "PUT", "/api/assistants/access", { allowedScopes: ["diary:read", "meals:write"] });
    expect(await listed()).not.toContain("read_weight");
    expect((await callTool(accessToken, "read_weight")).isError).toBe(true);
  });

  it("edits and deletes pot shares and recipe portions by phase 5's rules, and Undo keeps the pot right", async () => {
    await startKitchen(users.jo);
    const token = (await asPerson(users.jo, "POST", "/api/household/invites", { clientId: randomUUID() })).json().invite.token as string;
    expect((await asPerson(users.sam, "POST", "/api/household/join", { token })).statusCode).toBe(200);
    const recipe = await asPerson(users.jo, "POST", "/api/recipes", {
      clientId: randomUUID(),
      name: "Chicken stew",
      servings: 4,
      totalGrams: 600,
      ingredients: [{ foodId: await chickenId(pool), servingId: await chickenServingId(pool), quantity: 6 }],
    });
    expect(recipe.statusCode).toBe(200);
    const recipeId = recipe.json().recipe.id as string;
    const pot = await asPerson(users.jo, "POST", "/api/pots", { clientId: randomUUID(), recipeId, cookedGrams: 500 });
    const potId = pot.json().pot.id as string;
    const potTaken = async () => (await asPerson(users.jo, "GET", `/api/pots/${potId}`)).json().pot.takenGrams as string;
    const share = (person: Person, grams: number) =>
      asPerson(person, "POST", "/api/diary/2026-11-24/pot-shares", {
        clientId: randomUUID(), potId, grams, mealType: "dinner", consumedAt: DINNER_AT,
      });
    expect((await share(users.jo, 200)).statusCode).toBe(200);
    expect((await share(users.sam, 250)).statusCode).toBe(200);
    const { accessToken } = await connect(users.jo, ["diary:read", "meals:write"]);

    const day = await callTool(accessToken, "read_diary_day", { date: "2026-11-24" });
    const potEntry = (day.structuredContent as { meals: { dinner: { entry_id: string; kind: string; amount: string }[] } })
      .meals.dinner[0]!;
    expect(potEntry).toMatchObject({ kind: "pot", amount: "200 g", name: "Chicken stew" });
    const storedShare = (await diary(users.jo, "2026-11-24")).entries.find((entry) => entry.id === potEntry.entry_id)!;

    // Sam has 250 g, so Jo's share can grow to 250 g at most.
    const tooMuch = await callTool(accessToken, "edit_entry", { entry_id: potEntry.entry_id, grams: 400 });
    expect(tooMuch).toMatchObject({ isError: true, content: [{ text: "Only 250 g is left in the pot." }] });
    const byCalories = await callTool(accessToken, "edit_entry", { entry_id: potEntry.entry_id, calories: 100 });
    expect(byCalories.isError).toBe(true);

    const smaller = await callTool(accessToken, "edit_entry", { entry_id: potEntry.entry_id, grams: 100 });
    expect(smaller.isError).toBe(false);
    expect(await potTaken()).toBe("350.0000");
    const [edit] = await activity(users.jo);
    expect(edit).toMatchObject({ summary: "Changed chicken stew to 100 g", canUndo: true });

    // Sam takes what Jo gave back. Undo would need 200 g, and only 100 g is left.
    const samMore = await share(users.sam, 150);
    expect(await potTaken()).toBe("500.0000");
    const short = await asPerson(users.jo, "POST", `/api/assistants/activity/${edit!.id}/undo`);
    expect(short.statusCode).toBe(409);
    expect(short.json().error.message).toBe("The shared pot no longer has enough left to put this share back.");
    expect((await activity(users.jo))[0]).toMatchObject({ id: edit!.id, undoneAt: null });

    const samEntryId = (samMore.json().diary.entries as { id: string; consumedGrams: string }[])
      .find((entry) => entry.consumedGrams === "150.0000")!.id;
    expect((await asPerson(users.sam, "DELETE", `/api/diary/entries/${samEntryId}`)).statusCode).toBe(200);
    expect((await asPerson(users.jo, "POST", `/api/assistants/activity/${edit!.id}/undo`)).statusCode).toBe(200);
    expect(await potTaken()).toBe("450.0000");
    expect((await diary(users.jo, "2026-11-24")).entries).toMatchObject([
      { id: potEntry.entry_id, consumedGrams: "200.0000", calorieSnapshot: storedShare.calorieSnapshot },
    ]);

    // Deleting a share gives its grams back. Undo takes them again.
    const deleted = await callTool(accessToken, "delete_entry", { entry_id: potEntry.entry_id });
    expect(deleted.isError).toBe(false);
    expect(await potTaken()).toBe("250.0000");
    const [deletion] = await activity(users.jo);
    expect((await asPerson(users.jo, "POST", `/api/assistants/activity/${deletion!.id}/undo`)).statusCode).toBe(200);
    expect(await potTaken()).toBe("450.0000");

    // A recipe portion scales by grams, and Undo puts it back exactly.
    const portion = await asPerson(users.jo, "POST", "/api/diary/2026-11-25/recipe-portions", {
      clientId: randomUUID(), recipeId, grams: 150, mealType: "lunch", consumedAt: "2026-11-25T04:00:00.000Z",
    });
    const portionEntry = (portion.json().diary.entries as { id: string; calorieSnapshot: string; updatedAt: string }[])[0]!;
    const grown = await callTool(accessToken, "edit_entry", { entry_id: portionEntry.id, grams: 300 });
    expect(grown.structuredContent).toMatchObject({ changed: true, calories: Math.round(Number(portionEntry.calorieSnapshot) * 2) });
    const [portionEdit] = await activity(users.jo);
    expect((await asPerson(users.jo, "POST", `/api/assistants/activity/${portionEdit!.id}/undo`)).statusCode).toBe(200);
    expect((await diary(users.jo, "2026-11-25")).entries).toMatchObject([
      { id: portionEntry.id, consumedGrams: "150.0000", calorieSnapshot: portionEntry.calorieSnapshot },
    ]);
  });

  it("logs a food for the person, marks it as the assistant's, and undoes it once", async () => {
    const { accessToken } = await connect(users.jo, ["diary:read", "meals:write"]);
    const found = await callTool(accessToken, "search_foods", { query: "chicken" });
    const food = (found.structuredContent!.foods as { food_id: string; calories_per_100: number }[])[0]!;
    expect(food.calories_per_100).toBe(165);

    const logged = await callTool(accessToken, "log_food", {
      food_id: food.food_id, grams: 150, meal: "lunch", date: "2026-11-24", time: "12:41",
    });
    expect(logged.isError).toBe(false);
    // 165 kcal per 100 g, 150 g.
    expect(logged.structuredContent).toMatchObject({ logged: true, calories: 248 });

    const day = await diary(users.jo, "2026-11-24");
    expect(day.entries).toHaveLength(1);
    expect(day.entries[0]).toMatchObject({ mealType: "lunch", consumedGrams: "150.0000", assistant: { name: "Claude" } });
    expect(day.summary.calorieTotal).toBe("247.500000");

    const read = await callTool(accessToken, "read_diary_day", { date: "2026-11-24" });
    expect(read.structuredContent).toMatchObject({
      date: "2026-11-24",
      totals: { calories: 247.5, protein_g: 46.5 },
      meals: { lunch: [{ name: "Chicken Test Food", amount: "150 g", added_by: "Claude" }] },
    });

    const log = await activity(users.jo);
    expect(log.map((row) => [row.outcome, row.summary])).toEqual([
      ["read", "Read the diary for Tue, Nov 24"],
      ["changed", "Added lunch · 248 kcal"],
    ]);
    const added = log[1]!;
    expect(added).toMatchObject({ canUndo: true, assistantName: "Claude", detail: "chicken test food, 150 g" });

    const undo = await asPerson(users.jo, "POST", `/api/assistants/activity/${added.id}/undo`);
    expect(undo.statusCode).toBe(200);
    expect(undo.json().activity).toMatchObject({ canUndo: false, undoneAt: expect.any(String) });
    expect((await diary(users.jo, "2026-11-24")).entries).toEqual([]);
    expect((await diary(users.jo, "2026-11-24")).summary.calorieTotal).toBe("0.000000");

    const repeat = await asPerson(users.jo, "POST", `/api/assistants/activity/${added.id}/undo`);
    expect(repeat.statusCode).toBe(200);
    expect(repeat.json().activity.undoneAt).toBe(undo.json().activity.undoneAt);
    expect((await diary(users.jo, "2026-11-24")).entries).toEqual([]);

    // Another person can neither see nor undo it.
    expect(await activity(users.sam)).toEqual([]);
    expect((await asPerson(users.sam, "POST", `/api/assistants/activity/${added.id}/undo`)).statusCode).toBe(404);
  });

  it("edits, deletes and quick adds, and Undo puts each back exactly", async () => {
    const { accessToken } = await connect(users.jo, ["diary:read", "meals:write"]);
    const chicken = await chickenId(pool);
    await callTool(accessToken, "log_food", { food_id: chicken, grams: 100, meal: "dinner", date: "2026-11-23", time: "19:04" });
    const entryId = (await diary(users.jo, "2026-11-23")).entries[0]!.id;
    const beforeEdit = await diary(users.jo, "2026-11-23");

    const edited = await callTool(accessToken, "edit_entry", { entry_id: entryId, grams: 200 });
    expect(edited.structuredContent).toMatchObject({ changed: true, calories: 330 });
    expect((await diary(users.jo, "2026-11-23")).summary.calorieTotal).toBe("330.000000");

    const quick = await callTool(accessToken, "quick_add", { calories: 210, meal: "snack", name: "Protein bar", date: "2026-11-23" });
    expect(quick.isError).toBe(false);
    const deleted = await callTool(accessToken, "delete_entry", { entry_id: entryId });
    expect(deleted.isError).toBe(false);
    expect((await diary(users.jo, "2026-11-23")).summary.calorieTotal).toBe("210.000000");

    const log = await activity(users.jo);
    expect(log.map((row) => row.summary)).toEqual([
      "Deleted chicken test food from dinner",
      "Added snack · 210 kcal",
      "Changed chicken test food to 200 g",
      "Added dinner · 165 kcal",
    ]);
    expect(log[2]!.detail).toBe("dinner, +165 kcal");

    // Undo the delete, then the edit: the entry is back as it was first logged.
    expect((await asPerson(users.jo, "POST", `/api/assistants/activity/${log[0]!.id}/undo`)).statusCode).toBe(200);
    expect((await asPerson(users.jo, "POST", `/api/assistants/activity/${log[2]!.id}/undo`)).statusCode).toBe(200);
    expect((await asPerson(users.jo, "POST", `/api/assistants/activity/${log[1]!.id}/undo`)).statusCode).toBe(200);
    expect(await diary(users.jo, "2026-11-23")).toEqual(beforeEdit);
  });

  it("leaves how a food was captured alone, and Undo puts the photo link back", async () => {
    const { accessToken } = await connect(users.jo, ["diary:read", "meals:write"]);
    const photo = await pool.query<{ id: string }>(
      `insert into meal_photos (user_id, client_id, kind, meal_type, thumbnail, reading)
       values ($1, $2, 'meal', 'lunch', '\\xffd8'::bytea, '{}'::jsonb) returning id`,
      [users.jo.id, randomUUID()],
    );
    const photoId = photo.rows[0]!.id;
    const logged = await asPerson(users.jo, "POST", "/api/diary/2026-11-27/entries", {
      clientId: randomUUID(),
      foodId: await chickenId(pool),
      servingId: await chickenServingId(pool),
      quantity: 1,
      mealType: "lunch",
      consumedAt: "2026-11-27T04:00:00.000Z",
      captureMethod: "photo",
      photoId,
    });
    expect(logged.statusCode).toBe(200);
    const capture = async () =>
      (await pool.query<{ capture_method: string | null; meal_photo_id: string | null }>(
        "select capture_method, meal_photo_id from food_entries where user_id = $1 order by created_at",
        [users.jo.id],
      )).rows;
    expect(await capture()).toEqual([{ capture_method: "photo", meal_photo_id: photoId }]);
    const entryId = (await diary(users.jo, "2026-11-27")).entries[0]!.id;
    const before = await diary(users.jo, "2026-11-27");

    await callTool(accessToken, "edit_entry", { entry_id: entryId, grams: 250 });
    expect(await capture()).toEqual([{ capture_method: "photo", meal_photo_id: photoId }]);
    await callTool(accessToken, "delete_entry", { entry_id: entryId });
    expect(await capture()).toEqual([]);

    const [deletion, edit] = await activity(users.jo);
    expect((await asPerson(users.jo, "POST", `/api/assistants/activity/${deletion!.id}/undo`)).statusCode).toBe(200);
    expect((await asPerson(users.jo, "POST", `/api/assistants/activity/${edit!.id}/undo`)).statusCode).toBe(200);
    expect(await capture()).toEqual([{ capture_method: "photo", meal_photo_id: photoId }]);
    expect(await diary(users.jo, "2026-11-27")).toEqual(before);

    // A food the assistant logs has no capture method: the photo, barcode and label flows set it.
    await callTool(accessToken, "log_food", { food_id: await chickenId(pool), grams: 100, meal: "dinner", date: "2026-11-27", time: "19:00" });
    expect((await capture())[1]).toEqual({ capture_method: null, meal_photo_id: null });
  });

  it("refuses an undo when the person changed the entry afterwards", async () => {
    const { accessToken } = await connect(users.jo, ["meals:write"]);
    await callTool(accessToken, "quick_add", { calories: 300, meal: "lunch", date: "2026-11-24" });
    const entry = (await diary(users.jo, "2026-11-24")).entries[0]!;
    const personEdit = await asPerson(users.jo, "PATCH", `/api/diary/quick-add/${entry.id}`, {
      calories: 350, mealType: "lunch", consumedAt: "2026-11-24T04:00:00.000Z",
    });
    expect(personEdit.statusCode).toBe(200);
    const [added] = await activity(users.jo);
    const undo = await asPerson(users.jo, "POST", `/api/assistants/activity/${added!.id}/undo`);
    expect(undo.statusCode).toBe(409);
    expect(undo.json()).toMatchObject({ error: { code: "UNDO_CONFLICT" } });
    expect((await activity(users.jo))[0]).toMatchObject({ canUndo: true, undoneAt: null });
    expect((await diary(users.jo, "2026-11-24")).entries).toHaveLength(1);
  });

  it("refuses a tool without its scope, then works after Allow, and undoes the goal change", async () => {
    await putGoal(users.jo);
    const { accessToken } = await connect(users.jo, ["diary:read", "meals:write"]);

    const refused = await callTool(accessToken, "set_calorie_target", { calories: 1900 });
    expect(refused.isError).toBe(true);
    expect(refused.content[0]!.text).toContain("change your goals");
    expect((await asPerson(users.jo, "GET", "/api/goals")).json().goal.calorieTargetKcal).toBe("2100.000");
    const [refusal] = await activity(users.jo);
    expect(refusal).toMatchObject({ outcome: "refused", summary: "Refused: change goal", detail: "that access is off" });

    // M3 has "Change my goals" off, so Allow cannot go past it.
    const blocked = await asPerson(users.jo, "POST", `/api/assistants/activity/${refusal!.id}/allow`);
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().error.message).toBe('Turn on "Change my goals" on Assistants first.');

    const access = await asPerson(users.jo, "PUT", "/api/assistants/access", {
      allowedScopes: ["diary:read", "meals:write", "goals:write"],
    });
    expect(access.json()).toEqual({ allowedScopes: ["diary:read", "meals:write", "goals:write"] });
    expect((await callTool(accessToken, "set_calorie_target", { calories: 1900 })).isError).toBe(true);

    const allowed = await asPerson(users.jo, "POST", `/api/assistants/activity/${refusal!.id}/allow`);
    expect(allowed.statusCode).toBe(200);
    expect(allowed.json().activity.allowedAt).toEqual(expect.any(String));

    const changed = await callTool(accessToken, "set_calorie_target", { calories: 1900 });
    expect(changed.structuredContent).toMatchObject({ changed: true, calorie_target: 1900, previous_calorie_target: 2100 });
    expect((await asPerson(users.jo, "GET", "/api/goals")).json().goal.calorieTargetKcal).toBe("1900.000");

    const [change] = await activity(users.jo);
    expect(change).toMatchObject({ summary: "Changed calorie target to 1,900 kcal", detail: "was 2,100 kcal" });
    const undo = await asPerson(users.jo, "POST", `/api/assistants/activity/${change!.id}/undo`);
    expect(undo.statusCode).toBe(200);
    const goal = (await asPerson(users.jo, "GET", "/api/goals")).json().goal;
    expect(goal).toMatchObject({ calorieTargetKcal: "2100.000", isManualCalorieTarget: true });

    // Saved the way the Goals screen and an accepted check-in save a typed
    // target. The Adaptive switch stays as the person left it.
    const adaptiveBefore = (await asPerson(users.jo, "GET", "/api/goals")).json().goal.adaptiveTarget as boolean;
    const again = await callTool(accessToken, "set_calorie_target", { calories: 1950 });
    expect(again.isError).toBe(false);
    expect((await asPerson(users.jo, "GET", "/api/goals")).json().goal).toMatchObject({
      calorieTargetKcal: "1950.000",
      isManualCalorieTarget: true,
      targetMode: "percentage",
      adaptiveTarget: adaptiveBefore,
    });
    // A weigh-in after the change moves the goal's weight. Undo keeps it.
    const weighed = await asPerson(users.jo, "POST", "/api/weigh-ins", {
      clientId: randomUUID(), localDate: todayIn("Asia/Manila"), weightKg: 78.9,
    });
    expect(weighed.statusCode).toBe(200);
    const [again1] = await activity(users.jo);
    expect((await asPerson(users.jo, "POST", `/api/assistants/activity/${again1!.id}/undo`)).statusCode).toBe(200);
    expect((await asPerson(users.jo, "GET", "/api/goals")).json().goal).toMatchObject({
      calorieTargetKcal: "2100.000",
      currentWeightKg: "78.900",
    });

    const tooLow = await callTool(accessToken, "set_calorie_target", { calories: 900 });
    expect(tooLow.isError).toBe(true);
  });

  it("turns a scope off for every assistant from M3, and Remove revokes at once", async () => {
    const { accessToken } = await connect(users.jo, ["diary:read", "meals:write"]);
    await asPerson(users.jo, "PUT", "/api/assistants/access", { allowedScopes: ["diary:read"] });
    const refused = await callTool(accessToken, "quick_add", { calories: 100, meal: "snack" });
    expect(refused.isError).toBe(true);
    await asPerson(users.jo, "PUT", "/api/assistants/access", { allowedScopes: ["diary:read", "meals:write"] });
    expect((await callTool(accessToken, "quick_add", { calories: 100, meal: "snack" })).isError).toBe(true);

    const listed = await asPerson(users.jo, "GET", "/api/assistants");
    expect(listed.json()).toMatchObject({
      mcpUrl: `${APP_URL}/api/mcp`,
      allowedScopes: ["diary:read", "meals:write"],
      connections: [{ name: "Claude", scopes: ["diary:read"], lastUsedAt: expect.any(String) }],
    });
    const connectionId = listed.json().connections[0].id as string;
    expect((await asPerson(users.sam, "DELETE", `/api/assistants/connections/${connectionId}`)).statusCode).toBe(404);
    expect((await asPerson(users.jo, "DELETE", `/api/assistants/connections/${connectionId}`)).statusCode).toBe(200);
    expect((await mcp(accessToken, "tools/list")).statusCode).toBe(401);
    expect((await asPerson(users.jo, "GET", "/api/assistants")).json().connections).toEqual([]);
  });

  it("reads trends and goals", async () => {
    await putGoal(users.jo);
    const { accessToken } = await connect(users.jo, ["diary:read", "meals:write"]);
    for (const [date, calories] of [["2026-11-16", 2000], ["2026-11-17", 2200], ["2026-11-23", 1800]] as const) {
      await callTool(accessToken, "quick_add", { calories, meal: "dinner", date });
    }
    const totals = await callTool(accessToken, "daily_totals", { from: "2026-11-16", to: "2026-11-24" });
    expect(totals.structuredContent).toMatchObject({
      days_logged: 3,
      average_calories: 2000,
      calorie_target: 2100,
      weekly: [
        { week_start: "2026-11-16", days_logged: 2, average_calories: 2100 },
        { week_start: "2026-11-23", days_logged: 1, average_calories: 1800 },
      ],
    });
    const goals = await callTool(accessToken, "read_goals");
    expect(goals.structuredContent).toMatchObject({ goal: { calorie_target: 2100, goal_type: "lose" } });
    expect((await callTool(accessToken, "daily_totals", { from: "2026-01-01", to: "2026-11-24" })).isError).toBe(true);
  });

  it("rate-limits the OAuth routes per address", async () => {
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 31; attempt += 1) {
      const response = await inject({
        method: "POST",
        url: "/api/oauth/register",
        payload: { client_name: "Flood", redirect_uris: [REDIRECT_URI] },
      });
      statuses.push(response.statusCode);
    }
    expect(statuses.slice(0, 30).every((status) => status === 201)).toBe(true);
    expect(statuses[30]).toBe(429);
  });

  async function startKitchen(person: Person) {
    const response = await asPerson(person, "POST", "/api/household", { clientId: randomUUID() });
    expect(response.statusCode).toBe(200);
  }

  async function putGoal(person: Person) {
    const response = await asPerson(person, "PUT", "/api/goals", {
      goalType: "lose",
      startingWeightKg: 80,
      currentWeightKg: 80,
      targetWeightKg: 72,
      weeklyRateKg: -0.5,
      activityLevel: "lightly_active",
      plannedExerciseInActivity: false,
      targetMode: "percentage",
      macros: { protein: 30, carbohydrate: 40, fat: 30 },
      manualCalorieTargetKcal: 2100,
    });
    expect(response.statusCode).toBe(200);
  }
});

function testAuth(): BiteIqAuth {
  return {
    api: {
      getSession: vi.fn(async ({ headers }: { headers: Headers }) => {
        const person = Object.values(users).find((candidate) => candidate.cookie === headers.get("cookie"));
        return person
          ? { session: { id: `session-${person.id}` }, user: { id: person.id, email: person.email, name: person.email } }
          : null;
      }),
    },
    handler: vi.fn(),
  } as unknown as BiteIqAuth;
}

function emptyRegistry(): NutritionProviderRegistry {
  return { get: () => undefined, list: () => [] } as unknown as NutritionProviderRegistry;
}

async function insertPerson(pool: Pool, person: Person): Promise<void> {
  await pool.query(
    `INSERT INTO "user" (id, name, email, email_verified, created_at, updated_at)
     VALUES ($1, 'Jo', $2, false, NOW(), NOW())`,
    [person.id, person.email],
  );
  await pool.query(
    `INSERT INTO user_profiles
       (user_id, display_name, date_of_birth, biological_sex, height_cm,
        country_code, timezone, language_code, measurement_system)
     VALUES ($1, 'Jo', DATE '1990-01-01', 'female', 168, 'PH', 'Asia/Manila', 'en', 'metric')`,
    [person.id],
  );
}

async function insertChicken(pool: Pool): Promise<void> {
  const foodId = randomUUID();
  await pool.query(
    `INSERT INTO foods (id, name, normalized_name, brand, food_type, data_quality, verified)
     VALUES ($1, 'Chicken Test Food', 'chicken test food', NULL, 'generic', 'verified_authoritative', true)`,
    [foodId],
  );
  await pool.query(
    `INSERT INTO food_servings (id, food_id, serving_name, quantity, unit, gram_weight, is_default, source, source_serving_id)
     VALUES ($1, $2, '100 g', 100, 'g', 100, true, 'usda', '100g')`,
    [randomUUID(), foodId],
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
      `INSERT INTO food_nutrients (food_id, nutrient_id, amount, basis_quantity, basis_unit) VALUES ($1, $2, $3, 100, 'g')`,
      [foodId, nutrientId, amount],
    );
  }
}

const DINNER_AT = "2026-11-24T11:00:00.000Z";

function todayIn(timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

async function chickenServingId(pool: Pool): Promise<string> {
  const result = await pool.query<{ id: string }>(
    "select s.id from food_servings s join foods f on f.id = s.food_id where f.name = 'Chicken Test Food'",
  );
  return result.rows[0]!.id;
}

async function chickenId(pool: Pool): Promise<string> {
  const result = await pool.query<{ id: string }>("select id from foods where name = 'Chicken Test Food'");
  return result.rows[0]!.id;
}
