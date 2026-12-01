import { Platform } from "react-native";

import { authClient } from "@/auth/authClient";

export const GOOGLE_NOT_ALLOWED = "This Google account is not allowed to sign in.";
export const GOOGLE_PASSWORD_ACCOUNT =
  "This address already has a password account. Sign in with your password.";
export const GOOGLE_FAILED = "Google sign-in did not finish. Please try again.";

const messages: Record<string, string> = {
  google_email_not_allowed: GOOGLE_NOT_ALLOWED,
  account_not_linked: GOOGLE_PASSWORD_ACCOUNT
};

/**
 * Asks the server, so the button never shows for a server without a Google
 * client. Web only: the installed native auth client opens Google without the
 * state cookie that the server requires, so a native sign-in cannot finish.
 */
export async function isGoogleSignInEnabled(): Promise<boolean> {
  if (Platform.OS !== "web") return false;

  const result = await authClient.$fetch<{ google?: boolean }>("/sign-in-methods");
  return result.data?.google === true;
}

export async function signInWithGoogle(): Promise<{ error?: unknown | null }> {
  // The browser must come back to the page it left.
  const returnUrl = `${window.location.origin}/`;
  return authClient.signIn.social({
    provider: "google",
    callbackURL: returnUrl,
    errorCallbackURL: returnUrl
  });
}

/**
 * On web, a refused sign-in comes back as `?error=<code>` on the app's own
 * address. Reads it once and removes it, so a reload does not show it again.
 */
export function takeGoogleSignInError(): string | undefined {
  if (Platform.OS !== "web") return undefined;

  const url = new URL(window.location.href);
  const code = url.searchParams.get("error");
  if (!code) return undefined;

  url.searchParams.delete("error");
  url.searchParams.delete("error_description");
  window.history.replaceState(null, "", url);

  return messages[code] ?? GOOGLE_FAILED;
}
