import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import { LoginScreen } from "@/screens/LoginScreen";

jest.mock("@/auth/authClient", () => ({ authClient: { signIn: { email: jest.fn() } } }));

function googleStub(overrides: Partial<Parameters<typeof LoginScreen>[0]["google"] & object> = {}) {
  return {
    isEnabled: jest.fn().mockResolvedValue(true),
    signIn: jest.fn().mockResolvedValue({ error: null }),
    takeError: jest.fn().mockReturnValue(undefined),
    ...overrides
  };
}

it("starts Google sign-in when the server offers it", async () => {
  const google = googleStub();
  render(<LoginScreen google={google} />);

  fireEvent.press(await screen.findByText("Continue with Google"));

  await waitFor(() => expect(google.signIn).toHaveBeenCalledTimes(1));
});

it.each([
  ["the server does not offer it", { isEnabled: jest.fn().mockResolvedValue(false) }],
  ["the server cannot be reached", { isEnabled: jest.fn().mockRejectedValue(new TypeError("Failed to fetch")) }]
])("shows no Google button when %s", async (_case, overrides) => {
  const google = googleStub(overrides);
  render(<LoginScreen google={google} />);

  await waitFor(() => expect(google.isEnabled).toHaveBeenCalled());

  expect(screen.queryByText("Continue with Google")).toBeNull();
  expect(screen.getByText("Sign in")).toBeTruthy();
});

it("shows why a returning Google sign-in was refused", async () => {
  const google = googleStub({
    takeError: jest.fn().mockReturnValue("This Google account is not allowed to sign in.")
  });
  render(<LoginScreen google={google} />);

  expect(await screen.findByText("This Google account is not allowed to sign in.")).toBeTruthy();
});

it("reports a Google sign-in that did not finish", async () => {
  const google = googleStub({ signIn: jest.fn().mockResolvedValue({ error: { status: 500 } }) });
  render(<LoginScreen google={google} />);

  fireEvent.press(await screen.findByText("Continue with Google"));

  expect(await screen.findByText("Google sign-in did not finish. Please try again.")).toBeTruthy();
});

it("greets a returning user and signs in with email and password", async () => {
  const signIn = jest.fn().mockResolvedValue({ error: { status: 401 } });
  render(<LoginScreen signIn={signIn} google={googleStub({ isEnabled: jest.fn().mockResolvedValue(false) })} />);

  expect(screen.getByText("Welcome back.")).toBeTruthy();
  expect(screen.getByText("Your kitchen kept your seat warm.")).toBeTruthy();
  expect(screen.queryByText(/forgot password/i)).toBeNull();
  expect(screen.queryByText(/invite code/i)).toBeNull();

  fireEvent.changeText(screen.getByPlaceholderText("you@example.com"), "  cook@example.test ");
  fireEvent.changeText(screen.getByPlaceholderText("Password"), "secret");
  fireEvent.press(screen.getByText("Sign in"));

  await waitFor(() => expect(signIn).toHaveBeenCalledWith({ email: "cook@example.test", password: "secret" }));
  expect(await screen.findByText("Email or password is incorrect.")).toBeTruthy();
});
