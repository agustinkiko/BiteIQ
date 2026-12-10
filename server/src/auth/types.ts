import type { Auth } from "better-auth";

import type { GoogleSignInConfig, SignUpMode } from "../config.js";
import type { Mailer } from "../mail/mailer.js";

export type AuthConfig = {
  nodeEnv: "development" | "test" | "production";
  authSecret: string;
  appUrl: string;
  clientOrigins: string[];
  administrativeUserIds?: string[];
  /** Missing means closed. */
  signUp?: SignUpMode;
  google?: GoogleSignInConfig;
  /** With a mailer, password accounts must confirm their email and can reset by email. */
  mailer?: Mailer;
};

export type BetterAuthInstance = Auth;

export type AuthenticatedUser = {
  id: string;
  email: string;
  name: string;
};
