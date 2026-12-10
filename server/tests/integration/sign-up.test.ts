import { readFile } from "node:fs/promises";

import type { LightMyRequestResponse } from "fastify";
import type { Pool } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { buildApp } from "../../src/app.js";
import { createAuth } from "../../src/auth/auth.js";
import { createDb } from "../../src/db/client.js";
import { createSmtpMailer } from "../../src/mail/mailer.js";
import { createNutritionRegistry } from "../../src/providers/nutrition/registry.js";
import { createPrivateAccount } from "../../src/scripts/account-create.js";
import { firstLink, startSmtpSink, type SmtpSink } from "../support/smtp-sink.js";
import {
  createIntegrationPool,
  integrationDatabaseUrl,
  prepareIntegrationDatabase,
  truncateIntegrationDatabase,
} from "./setup.js";

const appOrigin = "http://127.0.0.1:4000";
const person = {
  email: "sign-up@example.test",
  name: "Sign Up",
  password: "sign up password value",
};

describe("open sign-up with email on PostgreSQL", () => {
  const db = createDb(integrationDatabaseUrl);
  const mailFailure = vi.fn();
  let sink: SmtpSink;
  let pool: Pool;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let auth: ReturnType<typeof createAuth>;
  const authConfig = {
    nodeEnv: "test" as const,
    authSecret: "test-secret-that-is-at-least-thirty-two-characters",
    appUrl: appOrigin,
    clientOrigins: [appOrigin],
  };

  beforeAll(async () => {
    await prepareIntegrationDatabase();
    pool = createIntegrationPool();
    sink = await startSmtpSink();
    const mailer = createSmtpMailer(
      { host: "127.0.0.1", port: sink.port, secure: false, from: "no-reply@example.test" },
      mailFailure,
    );
    auth = createAuth(db, { ...authConfig, signUp: "open", mailer });
  });

  // A new app per test, so the per-address rate limit starts fresh.
  beforeEach(async () => {
    await truncateIntegrationDatabase(pool);
    sink.messages.length = 0;
    app = await buildApp({
      logger: false,
      auth,
      db,
      nutritionProviders: createNutritionRegistry({ nodeEnv: "test" }),
      appUrl: appOrigin,
      clientOrigins: [appOrigin],
      signUp: "open",
      emailEnabled: true,
    });
  });

  afterEach(async () => {
    await app?.close();
  });

  afterAll(async () => {
    expect(mailFailure).not.toHaveBeenCalled();
    await sink?.close();
    await pool?.end();
    await db.$client.end();
  });

  function post(url: string, payload: object) {
    return app.inject({ method: "POST", url, headers: { origin: appOrigin }, payload });
  }

  function signUp(body: object = person) {
    return post("/api/auth/sign-up/email", { ...body, callbackURL: `${appOrigin}/` });
  }

  function openLink(link: string) {
    const url = new URL(link);
    return app.inject({ method: "GET", url: `${url.pathname}${url.search}` });
  }

  function hasSession(response: LightMyRequestResponse): boolean {
    return response.cookies.some(
      (cookie) => cookie.name.endsWith("session_token") && cookie.value !== "",
    );
  }

  it("confirms the address through the emailed link, then signs in", async () => {
    const created = await signUp();
    expect(created.statusCode).toBe(200);
    expect(hasSession(created)).toBe(false);

    const message = await sink.waitForMessage(person.email);
    expect(message.subject).toBe("Confirm your email for OpenBowl");

    const confirmed = await openLink(firstLink(message));
    expect(confirmed.statusCode).toBe(302);
    expect(hasSession(confirmed)).toBe(true);

    const { rows } = await pool.query<{ email_verified: boolean }>(
      `SELECT email_verified FROM "user" WHERE email = $1`,
      [person.email],
    );
    expect(rows).toEqual([{ email_verified: true }]);

    const signIn = await post("/api/auth/sign-in/email", {
      email: person.email,
      password: person.password,
    });
    expect(signIn.statusCode).toBe(200);
  });

  it("answers a taken address with the same fields as a new account", async () => {
    const first = await signUp();
    await sink.waitForMessage(person.email);

    const second = await signUp({ ...person, password: "another password value" });

    expect(second.statusCode).toBe(200);
    expect(Object.keys(second.json().user).sort()).toEqual(
      Object.keys(first.json().user).sort(),
    );
    const { rows } = await pool.query(`SELECT id FROM "user"`);
    expect(rows).toHaveLength(1);
  });

  it("resets a forgotten password through the emailed link", async () => {
    await signUp();
    await openLink(firstLink(await sink.waitForMessage(person.email)));

    await post("/api/auth/request-password-reset", {
      email: person.email,
      redirectTo: `${appOrigin}/?reset=1`,
    });
    const resetMail = await sink.waitForMessage(person.email, 1);
    const opened = await openLink(firstLink(resetMail));
    const token = new URL(String(opened.headers.location)).searchParams.get("token");

    const reset = await post("/api/auth/reset-password", {
      token,
      newPassword: "new password value here",
    });

    expect(reset.statusCode).toBe(200);
    const signIn = await post("/api/auth/sign-in/email", {
      email: person.email,
      password: "new password value here",
    });
    expect(signIn.statusCode).toBe(200);
  });

  it("deletes emailed tokens with the account and never exports them", async () => {
    await signUp();
    const confirmMail = await sink.waitForMessage(person.email);
    const confirmLink = firstLink(confirmMail);
    const confirmed = await openLink(confirmLink);
    const cookie = confirmed.cookies.map((c) => `${c.name}=${c.value}`).join("; ");
    const userId = (await pool.query<{ id: string }>(`SELECT id FROM "user"`)).rows[0]?.id;

    await post("/api/auth/request-password-reset", {
      email: person.email,
      redirectTo: `${appOrigin}/?reset=1`,
    });
    const resetLink = firstLink(await sink.waitForMessage(person.email, 1));
    const resetToken = new URL(resetLink).pathname.split("/").pop() ?? "";
    const confirmToken = new URL(confirmLink).searchParams.get("token") ?? "";
    expect(resetToken).not.toBe("");
    const before = await pool.query(`SELECT identifier FROM verification WHERE value = $1`, [userId]);
    expect(before.rows).toHaveLength(1);

    const exported = await app.inject({ method: "GET", url: "/api/me/export", headers: { cookie } });
    expect(exported.statusCode).toBe(200);
    expect(exported.body).not.toContain(resetToken);
    expect(exported.body).not.toContain(confirmToken);
    expect(exported.body).not.toContain("reset-password:");

    const deleted = await app.inject({
      method: "DELETE",
      url: "/api/me",
      headers: { cookie, origin: appOrigin },
      payload: { confirmation: "DELETE" },
    });
    expect(deleted.statusCode).toBeLessThan(300);

    const after = await pool.query(`SELECT identifier FROM verification`);
    expect(after.rows).toEqual([]);
    const reopened = await openLink(resetLink);
    expect(String(reopened.headers.location)).toContain("error=INVALID_TOKEN");
    const reconfirmed = await openLink(confirmLink);
    expect(hasSession(reconfirmed)).toBe(false);
  });

  it("lets an account made by the script sign in without a confirmation step", async () => {
    await createPrivateAccount(
      db,
      authConfig,
      { email: "operator-made@example.test", name: "Operator Made" },
      "operator password value",
    );

    const signIn = await post("/api/auth/sign-in/email", {
      email: "operator-made@example.test",
      password: "operator password value",
    });

    expect(signIn.statusCode).toBe(200);
    expect(sink.messages).toEqual([]);
  });

  it("marks accounts made before this release as confirmed", async () => {
    await pool.query(
      `INSERT INTO "user" (id, name, email, email_verified, created_at, updated_at)
       VALUES (gen_random_uuid(), 'Earlier', 'earlier@example.test', false, now(), now())`,
    );
    const migration = await readFile(
      new URL("../../migrations/0009_sign_up.sql", import.meta.url),
      "utf8",
    );

    await pool.query(migration);

    const { rows } = await pool.query<{ email_verified: boolean }>(
      `SELECT email_verified FROM "user" WHERE email = 'earlier@example.test'`,
    );
    expect(rows).toEqual([{ email_verified: true }]);
  });
});
