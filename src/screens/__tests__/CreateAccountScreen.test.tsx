import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import { SignInMethods } from "@/auth/signInMethods";
import { CreateAccountScreen } from "@/screens/CreateAccountScreen";

jest.mock("@/auth/authClient", () => ({ authClient: {} }));

const open: SignInMethods = { google: true, signUp: "open", email: true };

function renderScreen(props: Partial<Parameters<typeof CreateAccountScreen>[0]> = {}) {
  const callbacks = { onBack: jest.fn(), onSignIn: jest.fn(), onCheckEmail: jest.fn() };
  const createAccount = jest.fn().mockResolvedValue({ kind: "check-email" });
  render(<CreateAccountScreen methods={open} createAccount={createAccount} {...callbacks} {...props} />);
  return { ...callbacks, createAccount };
}

function fillForm(name: string, email: string, password: string) {
  fireEvent.changeText(screen.getByPlaceholderText("Your name"), name);
  fireEvent.changeText(screen.getByPlaceholderText("you@example.com"), email);
  fireEvent.changeText(screen.getByPlaceholderText("12 or more characters"), password);
}

it("creates the account and asks the person to check their email", async () => {
  const { createAccount, onCheckEmail } = renderScreen();

  fillForm(" Jo Rivera ", " jo@example.test ", "a long enough password");
  fireEvent.press(screen.getByRole("button", { name: "Create account" }));

  await waitFor(() =>
    expect(createAccount).toHaveBeenCalledWith({ name: "Jo Rivera", email: "jo@example.test", password: "a long enough password" })
  );
  expect(onCheckEmail).toHaveBeenCalledWith("jo@example.test");
});

it("stays put when the server signs the person in at once", async () => {
  const { onCheckEmail } = renderScreen({ createAccount: jest.fn().mockResolvedValue({ kind: "signed-in" }) });
  fillForm("Jo", "jo@example.test", "a long enough password");

  fireEvent.press(screen.getByRole("button", { name: "Create account" }));

  await waitFor(() => expect(screen.getByRole("button", { name: "Create account" })).toBeTruthy());
  expect(onCheckEmail).not.toHaveBeenCalled();
});

it("says what is wrong before asking the server", () => {
  const { createAccount } = renderScreen();

  fillForm("", "jo@", "short");
  fireEvent.press(screen.getByRole("button", { name: "Create account" }));

  expect(screen.getByText("Enter your name.")).toBeTruthy();
  expect(screen.getByText("Enter a full email address, like you@example.com.")).toBeTruthy();
  expect(screen.getByText("Use 12 or more characters.")).toBeTruthy();
  expect(createAccount).not.toHaveBeenCalled();
});

it("shows how close the password is to the rule", () => {
  renderScreen();

  fireEvent.changeText(screen.getByPlaceholderText("12 or more characters"), "abcdefghi");
  expect(screen.getByText("3 more characters. 12+ is all we ask.")).toBeTruthy();

  fireEvent.changeText(screen.getByPlaceholderText("12 or more characters"), "abcdefghijkl");
  expect(screen.getByText("Strong. 12+ characters is all we ask.")).toBeTruthy();
});

it("shows the server's refusal in plain words", async () => {
  renderScreen({
    createAccount: jest.fn().mockResolvedValue({ kind: "failed", message: "An account with this email already exists. Sign in instead." })
  });
  fillForm("Jo", "jo@example.test", "a long enough password");

  fireEvent.press(screen.getByRole("button", { name: "Create account" }));

  expect(await screen.findByText("An account with this email already exists. Sign in instead.")).toBeTruthy();
});

it("offers Google when the server has it", async () => {
  const googleSignIn = jest.fn().mockResolvedValue({ error: null });
  renderScreen({ googleSignIn });

  fireEvent.press(screen.getByText("Continue with Google"));

  await waitFor(() => expect(googleSignIn).toHaveBeenCalledTimes(1));
});

it("hides the form on a private server and says why", () => {
  renderScreen({ methods: { google: false, signUp: "closed", email: false } });

  expect(screen.getByText("This server is private.")).toBeTruthy();
  expect(screen.getByText("Ask the person who runs it for an account.")).toBeTruthy();
  expect(screen.queryByPlaceholderText("you@example.com")).toBeNull();
  expect(screen.queryByRole("button", { name: "Create account" })).toBeNull();
  expect(screen.queryByText("Continue with Google")).toBeNull();
});

it("keeps Google on a private server for the addresses its owner added", () => {
  renderScreen({ methods: { google: true, signUp: "closed", email: false } });

  expect(screen.getByText("Continue with Google")).toBeTruthy();
  expect(screen.getByText("Google works only for addresses the person who runs it has added. Ask them for an account.")).toBeTruthy();
  expect(screen.queryByPlaceholderText("you@example.com")).toBeNull();
});

it("fills the address the person wants to correct", () => {
  renderScreen({ initialEmail: "jo@exmaple.test" });

  expect(screen.getByDisplayValue("jo@exmaple.test")).toBeTruthy();
});
