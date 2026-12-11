import { Platform } from "react-native";

import { authClient } from "@/auth/authClient";
import { GOOGLE_APP_LINK, GOOGLE_FAILED, GOOGLE_NOT_ALLOWED, signInWithGoogle } from "@/auth/googleSignIn";

const mockSecureStore = new Map<string, string>();
jest.mock("expo-secure-store", () => ({
  getItem: (key: string) => mockSecureStore.get(key) ?? null,
  setItem: (key: string, value: string) => void mockSecureStore.set(key, value),
  getItemAsync: async (key: string) => mockSecureStore.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => void mockSecureStore.set(key, value),
  deleteItemAsync: async (key: string) => void mockSecureStore.delete(key)
}));

jest.mock("expo-linking", () => ({
  createURL: jest.fn(() => "biteiq://")
}));

const GOOGLE_URL = "https://accounts.google.com/o/oauth2/v2/auth?client_id=c&state=s1";
const SESSION = "__Secure-better-auth.session_token=signed.value; Max-Age=604800; Path=/; HttpOnly; Secure; SameSite=Lax";
const originalOS = Platform.OS;
const fetchMock = jest.fn();

function answer(body: unknown) {
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } }));
}

function browserReturning(result: { type: "success"; url: string } | { type: "cancel" }) {
  return { openAuthSessionAsync: jest.fn().mockResolvedValue(result) };
}

/** The cookie header the app sends on its next request to the server. */
async function nextRequestCookie(): Promise<string> {
  fetchMock.mockReset();
  answer(null);
  await authClient.getSession();
  const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  return String(new Headers(init.headers).get("cookie") ?? "");
}

beforeEach(() => {
  mockSecureStore.clear();
  fetchMock.mockReset();
  global.fetch = fetchMock as typeof fetch;
  Object.defineProperty(Platform, "OS", { configurable: true, get: () => "android" });
});

afterEach(() => {
  Object.defineProperty(Platform, "OS", { configurable: true, get: () => originalOS });
});

it("opens Google through the server's proxy and keeps the session the app link brings back", async () => {
  answer({ url: GOOGLE_URL, redirect: false });
  const browser = browserReturning({ type: "success", url: `${GOOGLE_APP_LINK}?cookie=${encodeURIComponent(SESSION)}` });

  await expect(signInWithGoogle(browser)).resolves.toEqual({ error: null });

  const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  expect(JSON.parse(String(init.body))).toMatchObject({
    provider: "google",
    callbackURL: GOOGLE_APP_LINK,
    errorCallbackURL: GOOGLE_APP_LINK,
    disableRedirect: true
  });
  expect(browser.openAuthSessionAsync).toHaveBeenCalledWith(
    `https://biteiq.test/api/auth/expo-authorization-proxy?authorizationURL=${encodeURIComponent(GOOGLE_URL)}`,
    GOOGLE_APP_LINK
  );
  expect(await nextRequestCookie()).toContain("__Secure-better-auth.session_token=signed.value");
});

it("keeps no session when the person closes the browser", async () => {
  answer({ url: GOOGLE_URL, redirect: false });

  await expect(signInWithGoogle(browserReturning({ type: "cancel" }))).resolves.toEqual({ error: {} });

  expect(await nextRequestCookie()).not.toContain("session_token");
});

it("says why when the server turns the Google account away", async () => {
  answer({ url: GOOGLE_URL, redirect: false });
  const browser = browserReturning({ type: "success", url: `${GOOGLE_APP_LINK}?error=google_email_not_allowed` });

  await expect(signInWithGoogle(browser)).resolves.toEqual({ error: { message: GOOGLE_NOT_ALLOWED } });
  expect(await nextRequestCookie()).not.toContain("session_token");
});

it("does not open the browser when the server cannot start Google", async () => {
  fetchMock.mockResolvedValueOnce(new Response("{}", { status: 502 }));
  const browser = browserReturning({ type: "cancel" });

  const result = await signInWithGoogle(browser);

  expect(result.error).toBeTruthy();
  expect(result.error?.message ?? GOOGLE_FAILED).toBe(GOOGLE_FAILED);
  expect(browser.openAuthSessionAsync).not.toHaveBeenCalled();
});
