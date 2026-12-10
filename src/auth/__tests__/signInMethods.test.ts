import { Platform } from "react-native";

import { authClient } from "@/auth/authClient";
import { canCreateAccount, fetchSignInMethods } from "@/auth/signInMethods";

jest.mock("@/auth/authClient", () => ({ authClient: { $fetch: jest.fn() } }));

const originalOS = Platform.OS;
const fetchMethods = jest.mocked(authClient.$fetch);

function onPlatform(os: typeof Platform.OS) {
  Object.defineProperty(Platform, "OS", { configurable: true, get: () => os });
}

afterEach(() => {
  onPlatform(originalOS);
  jest.clearAllMocks();
});

it("reports what the server offers on the web", async () => {
  onPlatform("web");
  fetchMethods.mockResolvedValue({ data: { google: true, signUp: "open", email: true }, error: null });

  await expect(fetchSignInMethods()).resolves.toEqual({ google: true, signUp: "open", email: true });
  expect(fetchMethods).toHaveBeenCalledWith("/sign-in-methods");
});

it("never offers Google in the native app", async () => {
  onPlatform("android");
  fetchMethods.mockResolvedValue({ data: { google: true, signUp: "closed", email: false }, error: null });

  await expect(fetchSignInMethods()).resolves.toMatchObject({ google: false });
});

it("treats an older server that names only Google as closed and without email", async () => {
  onPlatform("web");
  fetchMethods.mockResolvedValue({ data: { google: false }, error: null });

  await expect(fetchSignInMethods()).resolves.toEqual({ google: false, signUp: "closed", email: false });
});

it("fails when the server cannot be reached, so screens can say so", async () => {
  fetchMethods.mockResolvedValue({ data: null, error: { status: 502 } });
  await expect(fetchSignInMethods()).rejects.toThrow();
});

it.each([
  [{ google: false, signUp: "open", email: false }, true],
  [{ google: true, signUp: "closed", email: false }, true],
  [{ google: false, signUp: "closed", email: true }, false]
] as const)("lets people create an account for %j: %s", (methods, expected) => {
  expect(canCreateAccount(methods)).toBe(expected);
});
