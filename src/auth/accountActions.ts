import { approvalReturnPath } from "@/auth/approvalLink";
import { authClient } from "@/auth/authClient";
import { RESET_LANDING_QUERY } from "@/auth/authLanding";
import { serverOrigin } from "@/config/serverAddress";
import { useInviteStore } from "@/services/inviteLink";

export const MIN_PASSWORD_LENGTH = 12;
export const MAX_PASSWORD_LENGTH = 128;

export const PASSWORD_TOO_SHORT = `Use ${MIN_PASSWORD_LENGTH} or more characters.`;
export const PASSWORD_TOO_LONG = `Use ${MAX_PASSWORD_LENGTH} characters or fewer.`;
export const PRIVATE_SERVER = "This server is private. Ask the person who runs it for an account.";
export const CONNECTION_ERROR = "Could not reach OpenBowl. Check your connection and try again.";
export const TOO_MANY_TRIES = "Too many tries. Wait a minute and try again.";

type AuthError = { status?: number; code?: string } | null | undefined;
type AuthResult<T> = { data?: T | null; error?: AuthError };

export type SignUpInput = { name: string; email: string; password: string };

export type SignUpOutcome =
  | { kind: "signed-in" }
  | { kind: "check-email" }
  | { kind: "failed"; message: string };

/**
 * A server that sends email answers without a session: the person confirms
 * the address first. A server without email signs the person in at once.
 */
export async function createAccount(input: SignUpInput): Promise<SignUpOutcome> {
  let result: AuthResult<{ token?: string | null }>;
  try {
    result = await authClient.signUp.email({ ...input, callbackURL: afterVerifyUrl() });
  } catch {
    return { kind: "failed", message: CONNECTION_ERROR };
  }
  if (result.error) return { kind: "failed", message: signUpError(result.error) };
  return result.data?.token ? { kind: "signed-in" } : { kind: "check-email" };
}

/**
 * Where the emailed link lands after it confirms the address: an
 * assistant's approve page, or a pending invite. Both ride along in the
 * address, because the link may open in a browser that never saw them.
 */
function afterVerifyUrl(): string {
  const invite = useInviteStore.getState().token;
  const path = approvalReturnPath() ?? (invite ? `/join/${invite}` : "/");
  return `${serverOrigin()}${path}`;
}

/**
 * The reset step opens on the approve page when there is one. A pending
 * invite stays out: the invite address is swapped for "/" before the reset
 * step reads its token, and the browser keeps the invite anyway.
 */
function resetLandingUrl(): string {
  const approval = approvalReturnPath();
  return approval
    ? `${serverOrigin()}${approval}&${RESET_LANDING_QUERY}`
    : `${serverOrigin()}/?${RESET_LANDING_QUERY}`;
}

function signUpError(error: NonNullable<AuthError>): string {
  if (error.status === 403) return PRIVATE_SERVER;
  if (error.status === 422) return "An account with this email already exists. Sign in instead.";
  if (error.status === 429) return TOO_MANY_TRIES;
  if (error.code === "PASSWORD_TOO_SHORT") return PASSWORD_TOO_SHORT;
  if (error.code === "PASSWORD_TOO_LONG") return PASSWORD_TOO_LONG;
  if (error.code === "INVALID_EMAIL") return "Enter a full email address, like you@example.com.";
  return CONNECTION_ERROR;
}

/** Plain words for a password that does not meet the rule, or undefined when it does. */
export function passwordRule(password: string): string | undefined {
  if (password.length < MIN_PASSWORD_LENGTH) return PASSWORD_TOO_SHORT;
  if (password.length > MAX_PASSWORD_LENGTH) return PASSWORD_TOO_LONG;
  return undefined;
}

export function looksLikeEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

export type SendOutcome = { ok: true } | { ok: false; message: string };

export async function resendVerification(email: string): Promise<SendOutcome> {
  try {
    const result: AuthResult<unknown> = await authClient.sendVerificationEmail({
      email,
      callbackURL: afterVerifyUrl()
    });
    if (!result.error) return { ok: true };
    return { ok: false, message: result.error.status === 429 ? TOO_MANY_TRIES : CONNECTION_ERROR };
  } catch {
    return { ok: false, message: CONNECTION_ERROR };
  }
}

/** The server answers the same for every address, so this never says whether an account exists. */
export async function requestPasswordReset(email: string): Promise<SendOutcome> {
  try {
    const result: AuthResult<unknown> = await authClient.$fetch("/request-password-reset", {
      method: "POST",
      body: { email, redirectTo: resetLandingUrl() }
    });
    if (!result.error) return { ok: true };
    return { ok: false, message: result.error.status === 429 ? TOO_MANY_TRIES : CONNECTION_ERROR };
  } catch {
    return { ok: false, message: CONNECTION_ERROR };
  }
}

export type ResetOutcome = { kind: "done" } | { kind: "link-expired" } | { kind: "failed"; message: string };

export async function resetPassword(token: string, newPassword: string): Promise<ResetOutcome> {
  try {
    const result: AuthResult<unknown> = await authClient.resetPassword({ token, newPassword });
    if (!result.error) return { kind: "done" };
    if (result.error.code === "INVALID_TOKEN") return { kind: "link-expired" };
    if (result.error.status === 429) return { kind: "failed", message: TOO_MANY_TRIES };
    if (result.error.code === "PASSWORD_TOO_SHORT") return { kind: "failed", message: PASSWORD_TOO_SHORT };
    return { kind: "failed", message: CONNECTION_ERROR };
  } catch {
    return { kind: "failed", message: CONNECTION_ERROR };
  }
}

/** Asks for the session again, e.g. after the person confirmed their email in another tab. */
export function refreshSession(): void {
  authClient.$store.notify("$sessionSignal");
}
