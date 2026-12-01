import { Platform } from "react-native";

import { authClient } from "@/auth/authClient";
import {
  GOOGLE_FAILED,
  GOOGLE_NOT_ALLOWED,
  GOOGLE_PASSWORD_ACCOUNT,
  isGoogleSignInEnabled,
  takeGoogleSignInError
} from "@/auth/googleSignIn";

jest.mock("@/auth/authClient", () => ({ authClient: { $fetch: jest.fn() } }));

const originalOS = Platform.OS;
const fetchMethods = jest.mocked(authClient.$fetch);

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

afterEach(() => {
  onPlatform(originalOS);
  jest.clearAllMocks();
});

it.each([
  ["?error=google_email_not_allowed&error_description=x", GOOGLE_NOT_ALLOWED],
  ["?error=account_not_linked", GOOGLE_PASSWORD_ACCOUNT],
  ["?error=state_mismatch", GOOGLE_FAILED]
])("explains %s once and removes it from the address", (search, message) => {
  onPlatform("web");
  const location = visit(search);

  expect(takeGoogleSignInError()).toBe(message);
  expect(location.href).toBe("https://app.example.test/");
  expect(takeGoogleSignInError()).toBeUndefined();
});

it("asks the server on web and reports what it says", async () => {
  onPlatform("web");
  fetchMethods.mockResolvedValue({ data: { google: true }, error: null });

  await expect(isGoogleSignInEnabled()).resolves.toBe(true);
  expect(fetchMethods).toHaveBeenCalledWith("/sign-in-methods");
});

it("never offers Google in the native app", async () => {
  onPlatform("android");
  fetchMethods.mockResolvedValue({ data: { google: true }, error: null });

  await expect(isGoogleSignInEnabled()).resolves.toBe(false);
  expect(takeGoogleSignInError()).toBeUndefined();
});
