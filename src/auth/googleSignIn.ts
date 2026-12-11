import { getSetCookie } from "@better-auth/expo/client";
import * as SecureStore from "expo-secure-store";
import * as WebBrowser from "expo-web-browser";
import { Platform } from "react-native";

import { approvalReturnPath } from "@/auth/approvalLink";
import { authClient, SESSION_COOKIE_KEY } from "@/auth/authClient";
import { apiBaseUrl } from "@/config/serverAddress";

export const GOOGLE_NOT_ALLOWED = "This Google account is not allowed to sign in.";
export const GOOGLE_PASSWORD_ACCOUNT =
  "This address already has a password account. Sign in with your password.";
export const GOOGLE_FAILED = "Google sign-in did not finish. Please try again.";

/** The app link Google sends the phone back to. The scheme is in app.json. */
export const GOOGLE_APP_LINK = "biteiq://google";

const googleMessages: Record<string, string> = {
  google_email_not_allowed: GOOGLE_NOT_ALLOWED,
  account_not_linked: GOOGLE_PASSWORD_ACCOUNT
};

/** What to tell the person for the `error` code the server sent back. */
export function googleErrorMessage(code: string | null | undefined): string {
  return (code && googleMessages[code]) ?? GOOGLE_FAILED;
}

/** `error.message` is set when there is something better to say than GOOGLE_FAILED. */
export type GoogleSignInResult = { error?: { message?: string } | null };

export function googleFailureMessage(result: GoogleSignInResult): string {
  return result.error?.message ?? GOOGLE_FAILED;
}

type Browser = Pick<typeof WebBrowser, "openAuthSessionAsync">;

/**
 * On the web the page leaves for Google and comes back. In the app, Google
 * opens in the phone's browser, and the app keeps the session cookie the
 * server puts on the app link.
 */
export async function signInWithGoogle(browser: Browser = WebBrowser): Promise<GoogleSignInResult> {
  if (Platform.OS !== "web") return signInInApp(browser);

  // The browser must come back to the page it left, or to the approve page.
  const returnUrl = `${window.location.origin}${approvalReturnPath() ?? "/"}`;
  const result = await authClient.signIn.social({
    provider: "google",
    callbackURL: returnUrl,
    errorCallbackURL: returnUrl
  });
  return { error: result.error ? {} : null };
}

async function signInInApp(browser: Browser): Promise<GoogleSignInResult> {
  // disableRedirect: the auth client would open Google itself, without the
  // state cookie the phone's browser needs. The server's proxy page sets it.
  const started = await authClient.signIn.social({
    provider: "google",
    callbackURL: GOOGLE_APP_LINK,
    errorCallbackURL: GOOGLE_APP_LINK,
    disableRedirect: true
  });
  const authorizationURL = started.data?.url;
  if (started.error || !authorizationURL) return { error: {} };

  const proxy = `${apiBaseUrl()}/auth/expo-authorization-proxy?${new URLSearchParams({ authorizationURL })}`;
  const result = await browser.openAuthSessionAsync(proxy, GOOGLE_APP_LINK);
  if (result.type !== "success") return { error: {} };

  const back = new URL(result.url).searchParams;
  const cookie = back.get("cookie");
  if (back.get("error") || !cookie?.includes("session_token=")) {
    return { error: { message: googleErrorMessage(back.get("error")) } };
  }

  const stored = await SecureStore.getItemAsync(SESSION_COOKIE_KEY);
  await SecureStore.setItemAsync(SESSION_COOKIE_KEY, getSetCookie(cookie, stored ?? undefined));
  authClient.$store.notify("$sessionSignal");
  return { error: null };
}
