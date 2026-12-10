import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import { SignInMethods } from "@/auth/signInMethods";
import { LoginScreen } from "@/screens/LoginScreen";

jest.mock("@/auth/authClient", () => ({ authClient: { signIn: { email: jest.fn() } } }));

const open: SignInMethods = { google: true, signUp: "open", email: true };

function renderLogin(props: Partial<Parameters<typeof LoginScreen>[0]> = {}) {
  const callbacks = {
    onForgotPassword: jest.fn(),
    onCreateAccount: jest.fn(),
    onChangeServer: jest.fn(),
    onConfirmEmail: jest.fn()
  };
  render(<LoginScreen methods={open} {...callbacks} {...props} />);
  return callbacks;
}

function typeCredentials(email: string, password: string) {
  fireEvent.changeText(screen.getByPlaceholderText("you@example.com"), email);
  fireEvent.changeText(screen.getByPlaceholderText("Password"), password);
}

it("starts Google sign-in when the server offers it", async () => {
  const googleSignIn = jest.fn().mockResolvedValue({ error: null });
  renderLogin({ googleSignIn });

  fireEvent.press(screen.getByText("Continue with Google"));

  await waitFor(() => expect(googleSignIn).toHaveBeenCalledTimes(1));
});

it.each([
  ["the server does not offer it", { ...open, google: false }],
  ["the server cannot be reached", undefined]
])("shows no Google button when %s", (_case, methods) => {
  renderLogin({ methods });

  expect(screen.queryByText("Continue with Google")).toBeNull();
  expect(screen.getByText("Sign in")).toBeTruthy();
});

it("shows the reason an email link or Google sent the person back", () => {
  renderLogin({ initialMessage: "This Google account is not allowed to sign in." });

  expect(screen.getByText("This Google account is not allowed to sign in.")).toBeTruthy();
});

it("reports a Google sign-in that did not finish", async () => {
  renderLogin({ googleSignIn: jest.fn().mockResolvedValue({ error: { status: 500 } }) });

  fireEvent.press(screen.getByText("Continue with Google"));

  expect(await screen.findByText("Google sign-in did not finish. Please try again.")).toBeTruthy();
});

it("greets a returning user and signs in with email and password", async () => {
  const signIn = jest.fn().mockResolvedValue({ error: { status: 401 } });
  renderLogin({ signIn });

  expect(screen.getByText("Welcome back.")).toBeTruthy();
  expect(screen.getByText("Your kitchen kept your seat warm.")).toBeTruthy();

  typeCredentials("  cook@example.test ", "secret");
  fireEvent.press(screen.getByText("Sign in"));

  await waitFor(() => expect(signIn).toHaveBeenCalledWith({ email: "cook@example.test", password: "secret" }));
  expect(await screen.findByText("Email or password is incorrect.")).toBeTruthy();
});

it("sends a person whose address is not confirmed to check their email", async () => {
  const signIn = jest.fn().mockResolvedValue({ error: { status: 403, code: "EMAIL_NOT_VERIFIED" } });
  const callbacks = renderLogin({ signIn });

  typeCredentials("cook@example.test", "a long enough password");
  fireEvent.press(screen.getByText("Sign in"));

  await waitFor(() => expect(callbacks.onConfirmEmail).toHaveBeenCalledWith("cook@example.test"));
  expect(screen.queryByText("Email or password is incorrect.")).toBeNull();
});

it("opens recovery, sign-up and the server choice", () => {
  const callbacks = renderLogin();

  fireEvent.press(screen.getByText("Forgot password?"));
  fireEvent.press(screen.getByText("New here? Create an account"));
  fireEvent.press(screen.getByText("Change server"));

  expect(callbacks.onForgotPassword).toHaveBeenCalledTimes(1);
  expect(callbacks.onCreateAccount).toHaveBeenCalledTimes(1);
  expect(callbacks.onChangeServer).toHaveBeenCalledTimes(1);
});

it("explains a private server in place of the sign-up link", () => {
  renderLogin({ methods: { google: false, signUp: "closed", email: false } });

  expect(screen.queryByText("New here? Create an account")).toBeNull();
  expect(screen.getByText("This server is private. Ask the person who runs it for an account.")).toBeTruthy();
});

it("keeps the sign-up link on a private server where allowed Google addresses may join", () => {
  renderLogin({ methods: { google: true, signUp: "closed", email: false } });

  expect(screen.getByText("New here? Create an account")).toBeTruthy();
});
