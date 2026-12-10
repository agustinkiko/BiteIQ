import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import { ForgotPasswordScreen, NO_EMAIL_ON_SERVER } from "@/screens/ForgotPasswordScreen";
import { ResetPasswordScreen } from "@/screens/ResetPasswordScreen";

jest.mock("@/auth/authClient", () => ({ authClient: {} }));

describe("forgot password", () => {
  it("sends a reset link and says it went out without saying whether the account exists", async () => {
    const requestReset = jest.fn().mockResolvedValue({ ok: true });
    render(<ForgotPasswordScreen methods={{ google: false, signUp: "open", email: true }} requestReset={requestReset} onBack={jest.fn()} />);

    fireEvent.changeText(screen.getByPlaceholderText("you@example.com"), " jo@example.test ");
    fireEvent.press(screen.getByText("Send reset link"));

    await waitFor(() => expect(requestReset).toHaveBeenCalledWith("jo@example.test"));
    expect(
      await screen.findByText("If an account uses jo@example.test, we sent it a link to choose a new password. The link works for 1 hour.")
    ).toBeTruthy();
  });

  it("asks for a full address first", () => {
    const requestReset = jest.fn();
    render(<ForgotPasswordScreen methods={{ google: false, signUp: "open", email: true }} requestReset={requestReset} onBack={jest.fn()} />);

    fireEvent.changeText(screen.getByPlaceholderText("you@example.com"), "jo");
    fireEvent.press(screen.getByText("Send reset link"));

    expect(screen.getByText("Enter a full email address, like you@example.com.")).toBeTruthy();
    expect(requestReset).not.toHaveBeenCalled();
  });

  it("says plainly that a server without email cannot send a link", () => {
    const onBack = jest.fn();
    render(<ForgotPasswordScreen methods={{ google: false, signUp: "closed", email: false }} onBack={onBack} />);

    expect(screen.getByText(NO_EMAIL_ON_SERVER)).toBeTruthy();
    expect(screen.queryByPlaceholderText("you@example.com")).toBeNull();
    fireEvent.press(screen.getByText("Back to sign in"));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("shows why the person is back, such as an expired link", () => {
    render(
      <ForgotPasswordScreen
        methods={{ google: false, signUp: "open", email: true }}
        initialMessage="That reset link has expired or was already used. Ask for a new one."
        onBack={jest.fn()}
      />
    );

    expect(screen.getByText("That reset link has expired or was already used. Ask for a new one.")).toBeTruthy();
  });
});

describe("new password", () => {
  function renderReset(resetPassword: jest.Mock) {
    const callbacks = { onSignIn: jest.fn(), onRequestNewLink: jest.fn() };
    render(<ResetPasswordScreen token="link-token" resetPassword={resetPassword} {...callbacks} />);
    return callbacks;
  }

  it("saves the new password with the link's token, then offers sign-in", async () => {
    const resetPassword = jest.fn().mockResolvedValue({ kind: "done" });
    const { onSignIn } = renderReset(resetPassword);

    fireEvent.changeText(screen.getByPlaceholderText("12 or more characters"), "a new long password");
    fireEvent.press(screen.getByText("Save new password"));

    await waitFor(() => expect(resetPassword).toHaveBeenCalledWith("link-token", "a new long password"));
    expect(await screen.findByText("Password changed")).toBeTruthy();
    fireEvent.press(screen.getByText("Sign in"));
    expect(onSignIn).toHaveBeenCalledTimes(1);
  });

  it("refuses a short password before asking the server", () => {
    const resetPassword = jest.fn();
    renderReset(resetPassword);

    fireEvent.changeText(screen.getByPlaceholderText("12 or more characters"), "short");
    fireEvent.press(screen.getByText("Save new password"));

    expect(screen.getByText("Use 12 or more characters.")).toBeTruthy();
    expect(resetPassword).not.toHaveBeenCalled();
  });

  it("offers a new link when this one no longer works", async () => {
    const { onRequestNewLink } = renderReset(jest.fn().mockResolvedValue({ kind: "link-expired" }));

    fireEvent.changeText(screen.getByPlaceholderText("12 or more characters"), "a new long password");
    fireEvent.press(screen.getByText("Save new password"));

    fireEvent.press(await screen.findByText("Send a new link"));
    expect(onRequestNewLink).toHaveBeenCalledTimes(1);
  });
});
