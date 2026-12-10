import { Platform } from "react-native";

import { createAccount, requestPasswordReset, resendVerification } from "@/auth/accountActions";
import { approvalRequestId } from "@/auth/approvalLink";
import { takeAuthLanding } from "@/auth/authLanding";
import { signInWithGoogle } from "@/auth/googleSignIn";
import { useInviteStore } from "@/services/inviteLink";

jest.mock("expo-secure-store", () => ({
  getItem: jest.fn(() => null),
  setItem: jest.fn()
}));

jest.mock("expo-linking", () => ({
  createURL: jest.fn(() => "biteiq://")
}));

const REQUEST = "0b9f6c1e-4c1a-4d55-9a57-3f0d2b8e7a10";
const APPROVE_PAGE = `https://biteiq.test/connect/approve?request=${REQUEST}`;
const originalOS = Platform.OS;
const fetchMock = jest.fn();

/** A signed-out browser on the approve page an assistant sent it to. */
function openInBrowser(href: string) {
  Object.defineProperty(Platform, "OS", { configurable: true, get: () => "web" });
  const location = new URL(href);
  const replaceState = (_state: unknown, _title: string, url: URL | string) => {
    const next = new URL(String(url), location);
    location.pathname = next.pathname;
    location.search = next.search;
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { location, history: { replaceState }, localStorage: { getItem: () => null, setItem: jest.fn(), removeItem: jest.fn() } }
  });
  return location;
}

function answer(body: unknown) {
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } }));
}

function sentBody(): Record<string, unknown> {
  const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  return JSON.parse(String(init.body)) as Record<string, unknown>;
}

beforeEach(() => {
  fetchMock.mockReset();
  global.fetch = fetchMock as typeof fetch;
});

afterEach(() => {
  useInviteStore.getState().setToken(undefined);
  Object.defineProperty(Platform, "OS", { configurable: true, get: () => originalOS });
});

describe("a signed-out person on an assistant's approve page", () => {
  it("comes back to it from the confirm email, even with an invite waiting", async () => {
    openInBrowser(APPROVE_PAGE);
    useInviteStore.getState().setToken("k".repeat(40));
    answer({ token: null, user: { id: "u1" } });

    await createAccount({ name: "Jo Rivera", email: "jo@example.test", password: "a long enough password" });

    expect(sentBody().callbackURL).toBe(APPROVE_PAGE);
  });

  it("comes back to it from a confirm email sent again", async () => {
    openInBrowser(APPROVE_PAGE);
    answer({ status: true });

    await resendVerification("jo@example.test");

    expect(sentBody().callbackURL).toBe(APPROVE_PAGE);
  });

  it("comes back to it from Google", async () => {
    openInBrowser(APPROVE_PAGE);
    answer({ url: "https://accounts.example.test/", redirect: false });

    await signInWithGoogle();

    expect(sentBody()).toMatchObject({ callbackURL: APPROVE_PAGE, errorCallbackURL: APPROVE_PAGE });
  });

  it("resets a password on the approve page, and the page keeps its request", async () => {
    openInBrowser(APPROVE_PAGE);
    answer({ status: true });

    await requestPasswordReset("jo@example.test");
    const redirectTo = String(sentBody().redirectTo);
    expect(redirectTo).toBe(`${APPROVE_PAGE}&reset=1`);

    // The server sends the browser back with the reset token added.
    const location = openInBrowser(`${redirectTo}&token=reset-token`);
    expect(takeAuthLanding()).toEqual({ kind: "reset", token: "reset-token" });
    expect(location.href).toBe(APPROVE_PAGE);
    expect(approvalRequestId(location)).toBe(REQUEST);
  });

  it("keeps the request when a failed confirm link comes back with an error", () => {
    const location = openInBrowser(`${APPROVE_PAGE}&error=INVALID_TOKEN`);

    expect(takeAuthLanding()).toMatchObject({ kind: "message" });
    expect(approvalRequestId(location)).toBe(REQUEST);
  });
});

it("sends other pages back to the start, or to a waiting invite", async () => {
  openInBrowser("https://biteiq.test/");
  answer({ status: true });
  await requestPasswordReset("jo@example.test");
  expect(sentBody().redirectTo).toBe("https://biteiq.test/?reset=1");

  fetchMock.mockReset();
  useInviteStore.getState().setToken("k".repeat(40));
  answer({ status: true });
  await resendVerification("jo@example.test");
  expect(sentBody().callbackURL).toBe(`https://biteiq.test/join/${"k".repeat(40)}`);
});
