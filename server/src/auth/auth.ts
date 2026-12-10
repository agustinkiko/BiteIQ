import { expo } from "@better-auth/expo";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { betterAuth, type BetterAuthOptions } from "better-auth";
import { admin } from "better-auth/plugins";

import type { BiteIqDatabase } from "../db/client.js";
import * as schema from "../db/schema/index.js";
import type { Mailer } from "../mail/mailer.js";
import {
  passwordResetMessage,
  RESET_LINK_HOURS,
  VERIFICATION_LINK_HOURS,
  verificationMessage,
} from "../mail/messages.js";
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
  const signUpOpen = config.signUp === "open";
  const mailer = config.mailer;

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
            validateUserInfo: googleSignInGate(
              signUpOpen ? "any verified address" : config.google.allowedEmails,
            ),
          },
        }
      : {}),
    account: {
      accountLinking: {
        // A password account is never opened with Google, even once both
        // addresses are confirmed. The README promises this.
        disableImplicitLinking: true,
      },
    },
    emailAndPassword: {
      enabled: true,
      disableSignUp: !signUpOpen,
      minPasswordLength: 12,
      maxPasswordLength: 128,
      ...(mailer ? emailPasswordMail(mailer) : {}),
    },
    ...(mailer ? { emailVerification: emailVerification(mailer) } : {}),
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

/**
 * With email on, a password account must confirm its address before it can
 * sign in, so a stranger cannot hold an account in someone else's name. A
 * sign-up with a taken address answers like a new one, so the form does not
 * tell who has an account.
 */
function emailPasswordMail(mailer: Mailer) {
  return {
    requireEmailVerification: true,
    resetPasswordTokenExpiresIn: RESET_LINK_HOURS * 60 * 60,
    revokeSessionsOnPasswordReset: true,
    sendResetPassword: async ({ user, url }: { user: { email: string }; url: string }) => {
      // Not awaited: a slow mail server would show which addresses have accounts.
      void mailer.send(passwordResetMessage(user.email, url));
    },
    // The admin plugin adds these fields to every real user, so a reply for a
    // taken address must carry them too.
    customSyntheticUser: ({ coreFields, additionalFields, id }: {
      coreFields: Record<string, unknown>;
      additionalFields: Record<string, unknown>;
      id: string;
    }) => ({
      ...coreFields,
      role: "user",
      banned: false,
      banReason: null,
      banExpires: null,
      ...additionalFields,
      id,
    }),
  };
}

function emailVerification(mailer: Mailer) {
  return {
    sendOnSignUp: true,
    sendOnSignIn: true,
    autoSignInAfterVerification: true,
    expiresIn: VERIFICATION_LINK_HOURS * 60 * 60,
    sendVerificationEmail: async ({ user, url }: { user: { email: string }; url: string }) => {
      void mailer.send(verificationMessage(user.email, url));
    },
  };
}

type OAuthIdentity = {
  user: { email?: string | null | undefined; emailVerified?: boolean | undefined };
  source: { method: string; oauth?: { providerId: string } | undefined };
};

/**
 * While sign-up is closed, Google must not become a side door: only listed
 * addresses may create an account or sign in with Google. With sign-up open,
 * any address passes. The library checks that Google verified the address
 * only when it links to an existing user, so the gate checks it every time.
 */
export function googleSignInGate(
  allowedEmails: readonly string[] | "any verified address",
) {
  const allowed = allowedEmails === "any verified address"
    ? undefined
    : new Set(allowedEmails.map((email) => email.toLowerCase()));

  return async ({ user, source }: OAuthIdentity) => {
    if (source.method !== "oauth") return;

    const email = user.email?.toLowerCase();
    if (
      source.oauth?.providerId === "google"
      && user.emailVerified === true
      && email
      && (allowed === undefined || allowed.has(email))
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
