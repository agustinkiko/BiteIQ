import { approvalReturnPath } from "@/auth/approvalLink";
import { authClient } from "@/auth/authClient";

export const GOOGLE_NOT_ALLOWED = "This Google account is not allowed to sign in.";
export const GOOGLE_PASSWORD_ACCOUNT =
  "This address already has a password account. Sign in with your password.";
export const GOOGLE_FAILED = "Google sign-in did not finish. Please try again.";

/** Web only: see `fetchSignInMethods`. */
export async function signInWithGoogle(): Promise<{ error?: unknown | null }> {
  // The browser must come back to the page it left, or to the approve page.
  const returnUrl = `${window.location.origin}${approvalReturnPath() ?? "/"}`;
  return authClient.signIn.social({
    provider: "google",
    callbackURL: returnUrl,
    errorCallbackURL: returnUrl
  });
}
