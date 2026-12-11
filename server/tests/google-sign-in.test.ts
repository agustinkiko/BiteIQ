import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { afterEach, describe, expect, it, vi } from "vitest";

import { buildApp } from "../src/app.js";
import {
  buildAuthOptions,
  GOOGLE_EMAIL_NOT_ALLOWED,
  googleSignInGate,
} from "../src/auth/auth.js";
import type { AuthConfig, BetterAuthInstance } from "../src/auth/types.js";
import { loadConfig } from "../src/config.js";

const appOrigin = "https://app.example.test";
const baseEnv = {
  NODE_ENV: "test",
  DATABASE_URL: "postgres://user:pass@127.0.0.1:5432/openbowl_test",
  AUTH_SECRET: "test-secret-that-is-long-enough-for-auth",
  APP_URL: appOrigin,
  CLIENT_ORIGINS: appOrigin,
};
const googleEnv = {
  GOOGLE_CLIENT_ID: "client-id.apps.googleusercontent.com",
  GOOGLE_CLIENT_SECRET: "client-secret",
  GOOGLE_ALLOWED_EMAILS: " Owner@Example.test , partner@example.test",
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Google sign-in configuration", () => {
  it("is off when no Google setting is present", () => {
    expect(loadConfig(baseEnv).google).toBeUndefined();
  });

  it("reads the client and lowercases the allowed addresses", () => {
    expect(loadConfig({ ...baseEnv, ...googleEnv }).google).toEqual({
      clientId: "client-id.apps.googleusercontent.com",
      clientSecret: "client-secret",
      allowedEmails: ["owner@example.test", "partner@example.test"],
    });
  });

  it("refuses to start with a client but no allowed addresses", () => {
    expect(() =>
      loadConfig({ ...baseEnv, ...googleEnv, GOOGLE_ALLOWED_EMAILS: " , " }),
    ).toThrow("GOOGLE_ALLOWED_EMAILS must list at least one address");
  });

  it("needs no allowed addresses when sign-up is open", () => {
    expect(
      loadConfig({ ...baseEnv, ...googleEnv, GOOGLE_ALLOWED_EMAILS: "", SIGN_UP: "open" }).google,
    ).toEqual({
      clientId: "client-id.apps.googleusercontent.com",
      clientSecret: "client-secret",
      allowedEmails: [],
    });
  });

  it("refuses to start with only half of the client credentials", () => {
    expect(() =>
      loadConfig({ ...baseEnv, ...googleEnv, GOOGLE_CLIENT_SECRET: "" }),
    ).toThrow("GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set together");
  });

  it("refuses an allowed-address list that holds something else", () => {
    expect(() =>
      loadConfig({ ...baseEnv, ...googleEnv, GOOGLE_ALLOWED_EMAILS: "example.test" }),
    ).toThrow("GOOGLE_ALLOWED_EMAILS must be a comma-separated list of email addresses");
  });
});

describe("Google sign-in gate", () => {
  const gate = googleSignInGate(["owner@example.test"]);
  const google = { method: "oauth", oauth: { providerId: "google" } };

  it("lets a listed, verified address through, whatever its letter case", async () => {
    await expect(
      gate({ user: { email: "Owner@Example.test", emailVerified: true }, source: google }),
    ).resolves.toBeUndefined();
  });

  it("rejects an unlisted address and an identity without an address", async () => {
    await expect(
      gate({ user: { email: "stranger@example.test", emailVerified: true }, source: google }),
    ).resolves.toMatchObject({ error: GOOGLE_EMAIL_NOT_ALLOWED });
    await expect(
      gate({ user: { emailVerified: true }, source: google }),
    ).resolves.toMatchObject({ error: GOOGLE_EMAIL_NOT_ALLOWED });
  });

  it("rejects another provider even for a listed address", async () => {
    await expect(
      gate({
        user: { email: "owner@example.test", emailVerified: true },
        source: { method: "oauth", oauth: { providerId: "github" } },
      }),
    ).resolves.toMatchObject({ error: GOOGLE_EMAIL_NOT_ALLOWED });
  });

  it("lets any verified address through when sign-up is open, but never an unverified one", async () => {
    const open = googleSignInGate("any verified address");
    await expect(
      open({ user: { email: "stranger@example.test", emailVerified: true }, source: google }),
    ).resolves.toBeUndefined();
    await expect(
      open({ user: { email: "stranger@example.test", emailVerified: false }, source: google }),
    ).resolves.toMatchObject({ error: GOOGLE_EMAIL_NOT_ALLOWED });
  });

  it("leaves operator-created password accounts alone", async () => {
    await expect(
      gate({
        user: { email: "stranger@example.test" },
        source: { method: "email-password" },
      }),
    ).resolves.toBeUndefined();
  });
});

describe("Google sign-in through the auth handler", () => {
  it("creates an account and a session for a listed address", async () => {
    const store = createStore();
    const auth = createGoogleAuth(store, ["owner@example.test"]);

    const response = await completeGoogleSignIn(auth, "owner@example.test");

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(`${appOrigin}/`);
    expect(sessionCookie(response)).toBeDefined();
    expect(store.user.map((user) => user.email)).toEqual(["owner@example.test"]);
  });

  it("creates nothing for an unlisted address and sends the reason back", async () => {
    const store = createStore();
    const auth = createGoogleAuth(store, ["owner@example.test"]);

    const response = await completeGoogleSignIn(auth, "stranger@example.test");

    expect(response.status).toBe(302);
    const location = new URL(response.headers.get("location") ?? "");
    expect(location.origin).toBe(appOrigin);
    expect(location.searchParams.get("error")).toBe(GOOGLE_EMAIL_NOT_ALLOWED);
    expect(sessionCookie(response)).toBeUndefined();
    expect(store.user).toEqual([]);
    expect(store.session).toEqual([]);
  });

  it("creates nothing for a listed address that Google has not verified", async () => {
    const store = createStore();
    const auth = createGoogleAuth(store, ["owner@example.test"]);

    const response = await completeGoogleSignIn(auth, "owner@example.test", false);

    const location = new URL(response.headers.get("location") ?? "");
    expect(location.searchParams.get("error")).toBe(GOOGLE_EMAIL_NOT_ALLOWED);
    expect(sessionCookie(response)).toBeUndefined();
    expect(store.user).toEqual([]);
  });

  it("stops a returning Google user once the address leaves the list", async () => {
    const store = createStore();
    await completeGoogleSignIn(
      createGoogleAuth(store, ["owner@example.test"]),
      "owner@example.test",
    );
    const sessionsBefore = store.session.length;

    const response = await completeGoogleSignIn(
      createGoogleAuth(store, ["partner@example.test"]),
      "owner@example.test",
    );

    const location = new URL(response.headers.get("location") ?? "");
    expect(location.searchParams.get("error")).toBe(GOOGLE_EMAIL_NOT_ALLOWED);
    expect(sessionCookie(response)).toBeUndefined();
    expect(store.session).toHaveLength(sessionsBefore);
  });

  it("creates an account for any verified address when sign-up is open", async () => {
    const store = createStore();
    const auth = betterAuth({
      ...buildAuthOptions({ ...authConfig([]), signUp: "open" }),
      database: memoryAdapter(store),
    });

    const response = await completeGoogleSignIn(auth, "stranger@example.test");

    expect(response.headers.get("location")).toBe(`${appOrigin}/`);
    expect(sessionCookie(response)).toBeDefined();
    expect(store.user.map((user) => user.email)).toEqual(["stranger@example.test"]);
  });

  it("keeps a password account closed to Google even when both addresses are confirmed", async () => {
    const store = createStore();
    const auth = createGoogleAuth(store, ["owner@example.test"]);
    await auth.api.createUser({
      body: {
        email: "owner@example.test",
        name: "Owner",
        password: "owner password value",
        data: { emailVerified: true },
      },
    });

    const response = await completeGoogleSignIn(auth, "owner@example.test");

    const location = new URL(response.headers.get("location") ?? "");
    expect(location.searchParams.get("error")).toBe("account_not_linked");
    expect(sessionCookie(response)).toBeUndefined();
  });

  it("offers no Google provider when it is not configured", async () => {
    const auth = betterAuth({
      ...buildAuthOptions(authConfig(undefined)),
      database: memoryAdapter(createStore()),
    });

    const response = await startGoogleSignIn(auth);

    expect(response.status).toBe(404);
  });
});

describe("Google sign-in from the Android app", () => {
  const appLink = "biteiq://google";

  it("ends at the app's link with the session cookie, using only the browser's own cookies", async () => {
    const store = createStore();
    const auth = createGoogleAuth(store, ["owner@example.test"]);

    const response = await completeNativeGoogleSignIn(auth, "owner@example.test");

    expect(response.status).toBe(302);
    const location = response.headers.get("location") ?? "";
    expect(location.startsWith(`${appLink}?`)).toBe(true);
    expect(new URL(location).searchParams.get("cookie")).toContain("session_token=");
    expect(store.user.map((user) => user.email)).toEqual(["owner@example.test"]);
  });

  it("sends the reason to the app's link and no cookie for an unlisted address", async () => {
    const store = createStore();
    const auth = createGoogleAuth(store, ["owner@example.test"]);

    const response = await completeNativeGoogleSignIn(auth, "stranger@example.test");

    const location = new URL(response.headers.get("location") ?? "");
    expect(`${location.protocol}//${location.host}`).toBe(appLink);
    expect(location.searchParams.get("error")).toBe(GOOGLE_EMAIL_NOT_ALLOWED);
    expect(location.searchParams.get("cookie") ?? "").not.toContain("session_token=");
    expect(store.session).toEqual([]);
  });

  it("refuses a sign-in that skips the authorization proxy", async () => {
    const store = createStore();
    const auth = createGoogleAuth(store, ["owner@example.test"]);

    const response = await completeNativeGoogleSignIn(auth, "owner@example.test", { skipProxy: true });

    const location = new URL(response.headers.get("location") ?? "");
    expect(location.searchParams.get("cookie") ?? "").not.toContain("session_token=");
    expect(store.session).toEqual([]);
  });

  /**
   * What the app does: ask for Google's address without a redirect, then open
   * the proxy in the phone's browser, which holds none of the app's cookies.
   */
  async function completeNativeGoogleSignIn(
    auth: Handler,
    email: string,
    { skipProxy = false } = {},
  ): Promise<Response> {
    const started = await auth.handler(
      new Request(`${appOrigin}/api/auth/sign-in/social`, {
        method: "POST",
        headers: { "content-type": "application/json", "expo-origin": "biteiq://" },
        body: JSON.stringify({
          provider: "google",
          callbackURL: appLink,
          errorCallbackURL: appLink,
          disableRedirect: true,
        }),
      }),
    );
    expect(started.status).toBe(200);
    const { url, redirect } = (await started.json()) as { url: string; redirect: boolean };
    expect(redirect).toBe(false);

    let browserCookies = "";
    if (!skipProxy) {
      const proxy = await auth.handler(
        new Request(
          `${appOrigin}/api/auth/expo-authorization-proxy?${new URLSearchParams({ authorizationURL: url })}`,
        ),
      );
      expect(proxy.status).toBe(302);
      expect(proxy.headers.get("location")).toBe(url);
      browserCookies = cookieHeader(proxy);
    }

    stubGoogleTokenEndpoint(email, true);
    const state = new URL(url).searchParams.get("state") ?? "";
    return auth.handler(
      new Request(
        `${appOrigin}/api/auth/callback/google?code=code&state=${encodeURIComponent(state)}`,
        { headers: { cookie: browserCookies } },
      ),
    );
  }
});

describe("account linking", () => {
  it("is refused before it reaches the auth library", async () => {
    const handler = vi.fn();
    const app = await buildApp({
      auth: { handler } as unknown as BetterAuthInstance,
      googleSignIn: true,
    });

    try {
      const response = await app.inject({
        method: "POST",
        url: "/api/auth/link-social",
        payload: { provider: "google", idToken: { token: "any" } },
      });

      expect(response.statusCode).toBe(403);
      expect(response.json()).toMatchObject({ code: "ACCOUNT_LINKING_DISABLED" });
      expect(handler).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });
});

describe("sign-in methods endpoint", () => {
  it.each([true, false])("reports google=%s without a session", async (google) => {
    const app = await buildApp({
      auth: { handler: vi.fn() } as unknown as BetterAuthInstance,
      googleSignIn: google,
    });

    try {
      const response = await app.inject({
        method: "GET",
        url: "/api/auth/sign-in-methods",
      });

      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ google, signUp: "closed", email: false });
    } finally {
      await app.close();
    }
  });
});

type Store = {
  user: Array<{ email: string }>;
  session: unknown[];
  account: unknown[];
  verification: unknown[];
};

function createStore(): Store {
  return { user: [], session: [], account: [], verification: [] };
}

function authConfig(allowedEmails: string[] | undefined): AuthConfig {
  return {
    nodeEnv: "test",
    authSecret: baseEnv.AUTH_SECRET,
    appUrl: appOrigin,
    clientOrigins: [appOrigin],
    ...(allowedEmails
      ? {
          google: {
            clientId: googleEnv.GOOGLE_CLIENT_ID,
            clientSecret: googleEnv.GOOGLE_CLIENT_SECRET,
            allowedEmails,
          },
        }
      : {}),
  };
}

function createGoogleAuth(store: Store, allowedEmails: string[]) {
  return betterAuth({
    ...buildAuthOptions(authConfig(allowedEmails)),
    database: memoryAdapter(store),
  });
}

type Handler = { handler: (request: Request) => Promise<Response> };

function startGoogleSignIn(auth: Handler): Promise<Response> {
  return auth.handler(
    new Request(`${appOrigin}/api/auth/sign-in/social`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: appOrigin },
      body: JSON.stringify({
        provider: "google",
        callbackURL: `${appOrigin}/`,
        errorCallbackURL: `${appOrigin}/`,
      }),
    }),
  );
}

/** Runs the real redirect flow. Only Google's token endpoint is replaced. */
async function completeGoogleSignIn(
  auth: Handler,
  email: string,
  emailVerified = true,
): Promise<Response> {
  const started = await startGoogleSignIn(auth);
  expect(started.status).toBe(200);
  const { url } = (await started.json()) as { url: string };
  const state = new URL(url).searchParams.get("state") ?? "";
  const cookies = cookieHeader(started);

  stubGoogleTokenEndpoint(email, emailVerified);

  return auth.handler(
    new Request(
      `${appOrigin}/api/auth/callback/google?code=code&state=${encodeURIComponent(state)}`,
      { headers: { cookie: cookies } },
    ),
  );
}

function cookieHeader(response: Response): string {
  return response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";", 1)[0])
    .join("; ");
}

/** Only Google's token endpoint is replaced. */
function stubGoogleTokenEndpoint(email: string, emailVerified: boolean): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({
        access_token: "access-token",
        token_type: "Bearer",
        expires_in: 3600,
        id_token: unsignedIdToken(email, emailVerified),
      }),
    ),
  );
}

function unsignedIdToken(email: string, emailVerified: boolean): string {
  const encode = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  return [
    encode({ alg: "none", typ: "JWT" }),
    encode({
      iss: "https://accounts.google.com",
      aud: googleEnv.GOOGLE_CLIENT_ID,
      sub: `google-${email}`,
      email,
      email_verified: emailVerified,
      name: "Test User",
    }),
    "",
  ].join(".");
}

function sessionCookie(response: Response): string | undefined {
  return response.headers
    .getSetCookie()
    .find((cookie) => cookie.includes("session_token=") && !cookie.includes("Max-Age=0"));
}
