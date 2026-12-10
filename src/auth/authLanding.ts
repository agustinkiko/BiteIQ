import { Platform } from "react-native";

import { GOOGLE_FAILED, GOOGLE_NOT_ALLOWED, GOOGLE_PASSWORD_ACCOUNT } from "@/auth/googleSignIn";

export const VERIFY_LINK_FAILED =
  "That confirmation link has expired or was already used. Sign in and we will send a new one.";
export const RESET_LINK_FAILED = "That reset link has expired or was already used. Ask for a new one.";

/** Where the server's redirects (Google, email links) send people. */
export type AuthLanding =
  | { kind: "none" }
  | { kind: "message"; message: string }
  | { kind: "reset"; token: string }
  | { kind: "reset-failed" };

const googleMessages: Record<string, string> = {
  google_email_not_allowed: GOOGLE_NOT_ALLOWED,
  account_not_linked: GOOGLE_PASSWORD_ACCOUNT
};

/** Codes the confirmation link sends back. Google uses lowercase codes. */
const verifyLinkErrors = new Set(["INVALID_TOKEN", "TOKEN_EXPIRED", "USER_NOT_FOUND", "INVALID_USER"]);

/** The query the reset link returns to. The server adds `token` or `error`. */
export const RESET_LANDING_QUERY = "reset=1";

/**
 * On web, reads the address once and removes what the server added, so a
 * reload does not repeat it and the reset token leaves the address bar.
 */
export function takeAuthLanding(): AuthLanding {
  if (Platform.OS !== "web") return { kind: "none" };

  const url = new URL(window.location.href);
  const params = url.searchParams;
  const reset = params.get("reset") === "1";
  const token = params.get("token");
  const error = params.get("error");
  if (!reset && !error) return { kind: "none" };

  for (const key of ["reset", "token", "error", "error_description"]) params.delete(key);
  window.history.replaceState(null, "", url);

  if (reset) return token && !error ? { kind: "reset", token } : { kind: "reset-failed" };
  if (error && verifyLinkErrors.has(error)) return { kind: "message", message: VERIFY_LINK_FAILED };
  return { kind: "message", message: (error && googleMessages[error]) ?? GOOGLE_FAILED };
}
