import { Platform } from "react-native";

export const APPROVE_PATH = "/connect/approve";

/**
 * The sign-in request an assistant sent the browser here with, from
 * `/connect/approve?request=<id>`. The page keeps its address while the
 * person signs in, so they come back to the same request.
 */
export function approvalRequestId(location: { pathname: string; search: string } | undefined): string | null {
  if (!location || location.pathname.replace(/\/+$/, "") !== APPROVE_PATH) return null;
  const id = new URLSearchParams(location.search).get("request");
  return id && /^[0-9a-f-]{36}$/i.test(id) ? id : null;
}

export function currentApprovalRequestId(): string | null {
  if (Platform.OS !== "web" || typeof window === "undefined") return null;
  return approvalRequestId(window.location);
}

/**
 * The approve page to come back to after signing in somewhere else (an
 * emailed link, a password reset, Google), or null when there is none.
 */
export function approvalReturnPath(): string | null {
  const id = currentApprovalRequestId();
  return id ? `${APPROVE_PATH}?request=${id}` : null;
}
