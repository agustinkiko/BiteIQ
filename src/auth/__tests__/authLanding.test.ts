import { Platform } from "react-native";

import { RESET_LINK_FAILED, takeAuthLanding, VERIFY_LINK_FAILED } from "@/auth/authLanding";
import { GOOGLE_FAILED, GOOGLE_NOT_ALLOWED, GOOGLE_PASSWORD_ACCOUNT } from "@/auth/googleSignIn";

jest.mock("@/auth/authClient", () => ({ authClient: {} }));

const originalOS = Platform.OS;

function onPlatform(os: typeof Platform.OS) {
  Object.defineProperty(Platform, "OS", { configurable: true, get: () => os });
}

function visit(search: string) {
  const location = { href: `https://app.example.test/${search}` };
  const replaceState = jest.fn((_state: unknown, _title: string, url: URL) => {
    location.href = url.toString();
  });
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { location, history: { replaceState } }
  });
  return location;
}

afterEach(() => onPlatform(originalOS));

it.each([
  ["?error=google_email_not_allowed&error_description=x", { kind: "message", message: GOOGLE_NOT_ALLOWED }],
  ["?error=account_not_linked", { kind: "message", message: GOOGLE_PASSWORD_ACCOUNT }],
  ["?error=state_mismatch", { kind: "message", message: GOOGLE_FAILED }],
  ["?error=TOKEN_EXPIRED", { kind: "message", message: VERIFY_LINK_FAILED }],
  ["?error=INVALID_TOKEN", { kind: "message", message: VERIFY_LINK_FAILED }],
  ["?reset=1&token=abc123", { kind: "reset", token: "abc123" }],
  ["?reset=1&error=INVALID_TOKEN", { kind: "reset-failed" }]
])("reads %s once and clears it from the address", (search, landing) => {
  onPlatform("web");
  const location = visit(search);

  expect(takeAuthLanding()).toEqual(landing);
  expect(location.href).toBe("https://app.example.test/");
  expect(takeAuthLanding()).toEqual({ kind: "none" });
});

it("leaves an ordinary address alone", () => {
  onPlatform("web");
  const location = visit("?tab=diary");

  expect(takeAuthLanding()).toEqual({ kind: "none" });
  expect(location.href).toBe("https://app.example.test/?tab=diary");
});

it("reads nothing in the native app", () => {
  onPlatform("android");
  visit("?reset=1&token=abc123");

  expect(takeAuthLanding()).toEqual({ kind: "none" });
});

it("names the reset failure in plain words", () => {
  expect(RESET_LINK_FAILED).toBe("That reset link has expired or was already used. Ask for a new one.");
});
