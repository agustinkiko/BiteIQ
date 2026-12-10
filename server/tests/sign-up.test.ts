import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import type { LightMyRequestResponse } from "fastify";
import { afterEach, describe, expect, it } from "vitest";

import { buildApp } from "../src/app.js";
import { buildAuthOptions } from "../src/auth/auth.js";
import type { AuthConfig } from "../src/auth/types.js";
import type { SignUpMode } from "../src/config.js";
import type { MailMessage, Mailer } from "../src/mail/mailer.js";

const appOrigin = "https://app.example.test";
const person = {
  email: "new-cook@example.test",
  name: "New Cook",
  password: "a long enough password",
};

type Store = {
  user: Array<{ id: string; email: string; emailVerified: boolean }>;
  session: Array<{ userId: string }>;
  account: unknown[];
  verification: unknown[];
};

type TestServer = {
  app: Awaited<ReturnType<typeof buildApp>>;
  store: Store;
  sent: MailMessage[];
};

let server: TestServer | undefined;

afterEach(async () => {
  await server?.app.close();
  server = undefined;
});

async function startServer(signUp: SignUpMode, withEmail: boolean): Promise<TestServer> {
  const store: Store = { user: [], session: [], account: [], verification: [] };
  const sent: MailMessage[] = [];
  const mailer: Mailer = {
    send: async (message) => {
      sent.push(message);
    },
  };
  const config: AuthConfig = {
    nodeEnv: "test",
    authSecret: "test-secret-that-is-long-enough-for-auth",
    appUrl: appOrigin,
    clientOrigins: [appOrigin],
    signUp,
    ...(withEmail ? { mailer } : {}),
  };
  const auth = betterAuth({ ...buildAuthOptions(config), database: memoryAdapter(store) });
  const app = await buildApp({
    logger: false,
    auth: auth as never,
    clientOrigins: [appOrigin],
    signUp,
    emailEnabled: withEmail,
  });
  server = { app, store, sent };
  return server;
}

function post(app: TestServer["app"], path: string, payload: object, cookie?: string) {
  return app.inject({
    method: "POST",
    url: path,
    headers: { origin: appOrigin, ...(cookie ? { cookie } : {}) },
    payload,
  });
}

function signUp(app: TestServer["app"], body: object = person) {
  return post(app, "/api/auth/sign-up/email", { ...body, callbackURL: `${appOrigin}/` });
}

function signIn(app: TestServer["app"], email: string, password: string) {
  return post(app, "/api/auth/sign-in/email", { email, password, callbackURL: `${appOrigin}/` });
}

function sessionCookie(response: LightMyRequestResponse): string | undefined {
  const cookie = response.cookies.find(
    (value) => value.name.endsWith("session_token") && value.value !== "",
  );
  return cookie ? `${cookie.name}=${cookie.value}` : undefined;
}

/** Opens a link from an email the way a browser would: a GET on its path. */
function openLink(app: TestServer["app"], link: string) {
  const url = new URL(link);
  expect(url.origin).toBe(appOrigin);
  return app.inject({ method: "GET", url: `${url.pathname}${url.search}` });
}

function linkIn(message: MailMessage | undefined): string {
  const link = /https?:\/\/\S+/.exec(message?.text ?? "")?.[0];
  if (!link) throw new Error("No link in the message");
  return link;
}

describe("sign-in methods", () => {
  it.each([
    ["closed", false],
    ["open", false],
    ["open", true],
  ] as const)("reports sign-up %s with email %s", async (mode, withEmail) => {
    const { app } = await startServer(mode, withEmail);

    const response = await app.inject({ method: "GET", url: "/api/auth/sign-in-methods" });

    expect(response.json()).toEqual({ google: false, signUp: mode, email: withEmail });
  });
});

describe("closed sign-up", () => {
  it("refuses a new account and stores nothing", async () => {
    const { app, store, sent } = await startServer("closed", true);

    const response = await signUp(app);

    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({
      code: "SIGN_UP_DISABLED",
      message: "This server is private. Ask the person who runs it for an account.",
    });
    expect(store.user).toEqual([]);
    expect(sent).toEqual([]);
  });
});

describe("open sign-up on a server without email", () => {
  it("creates the account and signs the person in at once", async () => {
    const { app, store } = await startServer("open", false);

    const response = await signUp(app);

    expect(response.statusCode).toBe(200);
    expect(sessionCookie(response)).toBeDefined();
    expect(store.user).toMatchObject([{ email: person.email, emailVerified: false }]);

    const again = await signIn(app, person.email, person.password);
    expect(again.statusCode).toBe(200);
  });

  it("refuses a password shorter than 12 characters", async () => {
    const { app, store } = await startServer("open", false);

    const response = await signUp(app, { ...person, password: "eleven char" });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ code: "PASSWORD_TOO_SHORT" });
    expect(store.user).toEqual([]);
  });

  it("says when the address already has an account", async () => {
    const { app, store } = await startServer("open", false);
    await signUp(app);

    const response = await signUp(app, { ...person, password: "another long password" });

    expect(response.statusCode).toBe(422);
    expect(store.user).toHaveLength(1);
  });

  it("cannot send a reset link", async () => {
    const { app } = await startServer("open", false);
    await signUp(app);

    const response = await post(app, "/api/auth/request-password-reset", {
      email: person.email,
      redirectTo: `${appOrigin}/?reset=1`,
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ code: "RESET_PASSWORD_DISABLED" });
  });
});

describe("open sign-up on a server with email", () => {
  it("asks for a confirmed address before the first sign-in", async () => {
    const { app, store, sent } = await startServer("open", true);

    const created = await signUp(app);

    expect(created.statusCode).toBe(200);
    expect(sessionCookie(created)).toBeUndefined();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: person.email, subject: "Confirm your email for OpenBowl" });
    expect(sent[0]?.text).not.toContain(person.name);

    const early = await signIn(app, person.email, person.password);
    expect(early.statusCode).toBe(403);
    expect(early.json()).toMatchObject({ code: "EMAIL_NOT_VERIFIED" });
    expect(sessionCookie(early)).toBeUndefined();
    expect(sent).toHaveLength(2);

    const confirmed = await openLink(app, linkIn(sent[1]));
    expect(confirmed.statusCode).toBe(302);
    expect(confirmed.headers.location).toBe(`${appOrigin}/`);
    expect(sessionCookie(confirmed)).toBeDefined();
    expect(store.user[0]?.emailVerified).toBe(true);

    const later = await signIn(app, person.email, person.password);
    expect(later.statusCode).toBe(200);
  });

  it("sends the person back with a reason when the link is broken", async () => {
    const { app, sent } = await startServer("open", true);
    await signUp(app);
    const link = new URL(linkIn(sent[0]));
    link.searchParams.set("token", "not-a-real-token");

    const response = await openLink(app, link.toString());

    expect(response.statusCode).toBe(302);
    expect(response.headers.location).toBe(`${appOrigin}/?error=INVALID_TOKEN`);
    expect(sessionCookie(response)).toBeUndefined();
  });

  it("answers a taken address exactly like a new one", async () => {
    const { app, store, sent } = await startServer("open", true);
    const first = await signUp(app);

    const second = await signUp(app, { ...person, password: "someone else's password" });

    expect(second.statusCode).toBe(200);
    expect(second.json()).toMatchObject({
      token: null,
      user: { email: person.email, name: person.name, emailVerified: false, role: "user", banned: false },
    });
    expect(second.json().user.id).not.toBe(first.json().user.id);
    expect(sessionCookie(second)).toBeUndefined();
    expect(store.user).toHaveLength(1);
    expect(sent).toHaveLength(1);
  });

  it("sends the link again on request", async () => {
    const { app, sent } = await startServer("open", true);
    await signUp(app);

    const response = await post(app, "/api/auth/send-verification-email", {
      email: person.email,
      callbackURL: `${appOrigin}/`,
    });

    expect(response.statusCode).toBe(200);
    expect(sent).toHaveLength(2);
    expect(sent[1]?.to).toBe(person.email);
  });

  it("resets a forgotten password through the emailed link", async () => {
    const { app, sent, store } = await startServer("open", true);
    await signUp(app);
    const verified = await openLink(app, linkIn(sent[0]));
    const oldSession = sessionCookie(verified);

    const requested = await post(app, "/api/auth/request-password-reset", {
      email: person.email,
      redirectTo: `${appOrigin}/?reset=1`,
    });
    expect(requested.statusCode).toBe(200);
    expect(sent[1]).toMatchObject({ to: person.email, subject: "Reset your OpenBowl password" });

    const opened = await openLink(app, linkIn(sent[1]));
    expect(opened.statusCode).toBe(302);
    const landing = new URL(String(opened.headers.location));
    expect(`${landing.origin}${landing.pathname}`).toBe(`${appOrigin}/`);
    expect(landing.searchParams.get("reset")).toBe("1");
    const token = landing.searchParams.get("token");
    expect(token).toBeTruthy();

    const reset = await post(app, "/api/auth/reset-password", {
      token,
      newPassword: "a brand new long password",
    });
    expect(reset.statusCode).toBe(200);

    expect((await signIn(app, person.email, person.password)).statusCode).toBe(401);
    expect((await signIn(app, person.email, "a brand new long password")).statusCode).toBe(200);
    expect(store.session).toHaveLength(1);
    const stale = await app.inject({
      method: "GET",
      url: "/api/auth/get-session",
      headers: { cookie: oldSession ?? "" },
    });
    expect(stale.json()).toBeNull();

    const reused = await post(app, "/api/auth/reset-password", {
      token,
      newPassword: "a third long password value",
    });
    expect(reused.statusCode).toBe(400);
  });

  it("answers an unknown address like a known one and sends nothing", async () => {
    const { app, sent } = await startServer("open", true);

    const response = await post(app, "/api/auth/request-password-reset", {
      email: "nobody@example.test",
      redirectTo: `${appOrigin}/?reset=1`,
    });

    expect(response.statusCode).toBe(200);
    expect(sent).toEqual([]);
  });

  it("refuses to send a reset link to another site", async () => {
    const { app, sent } = await startServer("open", true);
    await signUp(app);

    const response = await post(app, "/api/auth/request-password-reset", {
      email: person.email,
      redirectTo: "https://elsewhere.example.test/steal",
    });

    expect(response.statusCode).toBe(403);
    expect(sent).toHaveLength(1);
  });
});
