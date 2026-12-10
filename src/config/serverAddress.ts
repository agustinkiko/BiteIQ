import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

/** Where the native app keeps the API address a person chose on "Where your diary lives". */
export const STORED_API_URL_KEY = "openbowl_api_url";
/** The auth client's stored cookie and session for the previous server (see authClient.ts). */
const STORED_SESSION_KEYS = ["biteiq_cookie", "biteiq_session_data"];

export class ServerAddressError extends Error {}

/**
 * The API address, ending in `/api`. The web app always uses the server that
 * served the page: a browser keeps its sign-in cookie per site, so another
 * server cannot work from this page. The native app may use a stored address.
 */
export function apiBaseUrl(): string {
  if (Platform.OS !== "web") {
    const stored = readStoredApiUrl();
    if (stored) return stored;
  }
  return builtInApiUrl();
}

function readStoredApiUrl(): string | undefined {
  try {
    const stored: unknown = SecureStore.getItem(STORED_API_URL_KEY);
    return typeof stored === "string" && stored ? stored : undefined;
  } catch {
    // No secure storage (for example a test runner): use the built-in server.
    return undefined;
  }
}

/** The site of the server in use, e.g. `https://openbowl.example`. Email links come back here. */
export function serverOrigin(): string {
  if (Platform.OS === "web" && typeof window !== "undefined") return window.location.origin;
  return new URL(apiBaseUrl()).origin;
}

function builtInApiUrl(): string {
  const configured = process.env.EXPO_PUBLIC_API_URL?.trim();
  if (!configured) throw new ServerAddressError("EXPO_PUBLIC_API_URL is not configured.");
  return configured.replace(/\/+$/, "");
}

export type ParsedServerAddress =
  | { ok: true; origin: string }
  | { ok: false; message: string };

/**
 * Reads what a person typed, e.g. `diary.example.com` or
 * `http://192.168.1.20:4000`. Plain http is allowed only inside a home
 * network, because a password would otherwise cross the internet unencrypted.
 */
export function parseServerAddress(input: string): ParsedServerAddress {
  const trimmed = input.trim();
  if (!trimmed) return { ok: false, message: "Type your server's address." };

  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    return { ok: false, message: "That does not look like a web address." };
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return { ok: false, message: "Use an address that starts with https://." };
  }
  if (url.username || url.password) {
    return { ok: false, message: "Leave the user name and password out of the address." };
  }
  if (url.protocol === "http:" && !isHomeNetworkHost(url.hostname)) {
    return { ok: false, message: "Use https:// for a server outside your home network." };
  }
  return { ok: true, origin: url.origin };
}

function isHomeNetworkHost(hostname: string): boolean {
  if (hostname === "localhost" || hostname.endsWith(".local") || hostname.endsWith(".home.arpa")) return true;
  const parts = hostname.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  const [a, b] = parts as [number, number, number, number];
  return a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

export type ServerCheck = { ok: true } | { ok: false; message: string };

/**
 * Asks the server whether it is an OpenBowl server that is ready. Sends no
 * cookie: the person has not signed in there yet.
 */
export async function checkServer(origin: string, fetchImpl: typeof fetch = fetch): Promise<ServerCheck> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetchImpl(`${origin}/api/health/ready`, {
      credentials: "omit",
      headers: { Accept: "application/json" },
      signal: controller.signal
    });
    const body: unknown = await response.json().catch(() => undefined);
    if (response.ok && isReady(body)) return { ok: true };
    if (response.status === 503) {
      return { ok: false, message: "The server answered, but its database is not ready. Try again later." };
    }
    return { ok: false, message: "That address did not answer like an OpenBowl server." };
  } catch {
    return { ok: false, message: "Could not reach that address. Check it and your connection." };
  } finally {
    clearTimeout(timer);
  }
}

function isReady(body: unknown): boolean {
  return typeof body === "object" && body !== null && "status" in body && body.status === "ready";
}

/**
 * Native only. Saves the new server and forgets the old server's cookie, so
 * nothing from one server is ever sent to another. The auth client reads the
 * address when the app starts.
 */
export async function saveServerForNextStart(origin: string): Promise<void> {
  if (Platform.OS === "web") throw new ServerAddressError("The web app always uses its own server.");
  await Promise.all(STORED_SESSION_KEYS.map((key) => SecureStore.deleteItemAsync(key)));
  await SecureStore.setItemAsync(STORED_API_URL_KEY, `${origin}/api`);
}
