import type { Auth } from "better-auth";

import type { GoogleSignInConfig } from "../config.js";

export type AuthConfig = {
  nodeEnv: "development" | "test" | "production";
  authSecret: string;
  appUrl: string;
  clientOrigins: string[];
  administrativeUserIds?: string[];
  google?: GoogleSignInConfig;
};

export type BetterAuthInstance = Auth;

export type AuthenticatedUser = {
  id: string;
  email: string;
  name: string;
};
