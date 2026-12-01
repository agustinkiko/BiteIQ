import { expo } from "@better-auth/expo";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { betterAuth, type BetterAuthOptions } from "better-auth";
import { admin } from "better-auth/plugins";

import type { BiteIqDatabase } from "../db/client.js";
import * as schema from "../db/schema/index.js";
import type { AuthConfig } from "./types.js";

export const GOOGLE_EMAIL_NOT_ALLOWED = "google_email_not_allowed";

export function createAuth(db: BiteIqDatabase, config: AuthConfig) {
  return betterAuth({
    ...buildAuthOptions(config),
    database: drizzleAdapter(db, {
      provider: "pg",
      schema,
    }),
  });
}

/** Everything except the database, so tests can run the real rules on an in-memory store. */
export function buildAuthOptions(config: AuthConfig) {
  const trustedOrigins = buildTrustedOrigins(config);

  return {
    appName: "BiteIQ",
    baseURL: config.appUrl,
    secret: config.authSecret,
    ...(config.google
      ? {
          socialProviders: {
            google: {
              clientId: config.google.clientId,
              clientSecret: config.google.clientSecret,
            },
          },
          user: {
            validateUserInfo: googleSignInGate(config.google.allowedEmails),
          },
        }
      : {}),
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: 12,
      maxPasswordLength: 128,
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7,
    },
    trustedOrigins,
    logger: { level: "error" },
    advanced: {
      database: { generateId: "uuid" },
      disableOriginCheck: false,
      disableCSRFCheck: false,
      useSecureCookies: config.nodeEnv === "production",
    },
    plugins: [
      expo(),
      admin({
        ...(config.administrativeUserIds
          ? { adminUserIds: config.administrativeUserIds }
          : {}),
      }),
    ],
  } satisfies BetterAuthOptions;
}

type OAuthIdentity = {
  user: { email?: string | null | undefined; emailVerified?: boolean | undefined };
  source: { method: string; oauth?: { providerId: string } | undefined };
};

/**
 * Public sign-up is off, so Google must not become a side door: only listed
 * addresses may create an account, link one, or sign in with Google. The
 * library checks that Google verified the address only when it links to an
 * existing user, so the gate checks it for every case.
 */
export function googleSignInGate(allowedEmails: readonly string[]) {
  const allowed = new Set(allowedEmails.map((email) => email.toLowerCase()));

  return async ({ user, source }: OAuthIdentity) => {
    if (source.method !== "oauth") return;

    const email = user.email?.toLowerCase();
    if (
      source.oauth?.providerId === "google"
      && user.emailVerified === true
      && email
      && allowed.has(email)
    ) {
      return;
    }

    return {
      error: GOOGLE_EMAIL_NOT_ALLOWED,
      errorDescription: "This Google account is not allowed to sign in.",
    };
  };
}

export function buildTrustedOrigins(config: AuthConfig): string[] {
  if (
    config.nodeEnv === "production"
    && config.clientOrigins.some(isExpoWildcardOrigin)
  ) {
    throw new Error("Expo wildcard origins are not allowed in production");
  }

  return [
    ...config.clientOrigins,
    "biteiq://",
    ...(config.nodeEnv === "development" ? ["exp://**"] : []),
  ];
}

function isExpoWildcardOrigin(origin: string): boolean {
  const normalized = origin.toLowerCase();
  return (normalized.startsWith("exp://") || normalized.startsWith("expo://"))
    && (normalized.includes("*") || normalized.includes("?"));
}

export type BiteIqAuth = ReturnType<typeof createAuth>;
