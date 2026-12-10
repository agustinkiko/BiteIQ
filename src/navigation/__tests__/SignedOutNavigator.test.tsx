import { NavigationContainer } from "@react-navigation/native";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { authClient } from "@/auth/authClient";
import { AuthLanding, takeAuthLanding } from "@/auth/authLanding";
import { SignedOutNavigator } from "@/navigation/SignedOutNavigator";

jest.mock("@/auth/authClient", () => ({ authClient: { $fetch: jest.fn() } }));
jest.mock("expo-secure-store", () => ({ getItem: jest.fn(() => null) }));
jest.mock("@/auth/authLanding", () => ({
  ...jest.requireActual("@/auth/authLanding"),
  takeAuthLanding: jest.fn()
}));

const landing = jest.mocked(takeAuthLanding);
const serverAnswer = jest.mocked(authClient.$fetch);
// No garbage-collection timer, so Jest can exit when the tests end.
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });

afterEach(async () => {
  // Lets the sign-in methods answer land inside act.
  await act(async () => undefined);
  queryClient.clear();
});

function renderSignedOut(from: AuthLanding, methods = { google: false, signUp: "open", email: true }) {
  landing.mockReturnValue(from);
  serverAnswer.mockResolvedValue({ data: methods, error: null });
  render(
    <QueryClientProvider client={queryClient}>
      <NavigationContainer>
        <SignedOutNavigator />
      </NavigationContainer>
    </QueryClientProvider>
  );
}

it("starts at Welcome and walks to the sign-up form", async () => {
  renderSignedOut({ kind: "none" });

  fireEvent.press(await screen.findByText("Create account"));

  expect(await screen.findByText("Create your account")).toBeTruthy();
  expect(serverAnswer).toHaveBeenCalledWith("/sign-in-methods");
});

it("opens the new-password step from a reset link", async () => {
  renderSignedOut({ kind: "reset", token: "link-token" });

  expect(await screen.findByText("Choose a new password")).toBeTruthy();
});

it("opens sign-in with the reason an email link failed", async () => {
  renderSignedOut({ kind: "message", message: "That confirmation link has expired or was already used. Sign in and we will send a new one." });

  expect(await screen.findByText("Welcome back.")).toBeTruthy();
  expect(screen.getByText("That confirmation link has expired or was already used. Sign in and we will send a new one.")).toBeTruthy();
});

it("goes from sign-in to recovery and tells the truth about a server without email", async () => {
  renderSignedOut({ kind: "none" }, { google: false, signUp: "closed", email: false });

  fireEvent.press(await screen.findByText("Sign in"));
  fireEvent.press(await screen.findByText("Forgot password?"));

  expect(
    await screen.findByText(
      "This server cannot send email, so it cannot send a reset link. Ask the person who runs it to reset your password."
    )
  ).toBeTruthy();
});
