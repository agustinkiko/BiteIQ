import { act, fireEvent, render, screen } from "@testing-library/react-native";

import { CheckEmailScreen, webmailFor } from "@/screens/CheckEmailScreen";

jest.mock("@/auth/authClient", () => ({ authClient: {} }));

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

function renderScreen(props: Partial<Parameters<typeof CheckEmailScreen>[0]> = {}) {
  const callbacks = {
    resend: jest.fn().mockResolvedValue({ ok: true }),
    openUrl: jest.fn().mockResolvedValue(undefined),
    onBack: jest.fn(),
    onChangeAddress: jest.fn()
  };
  render(<CheckEmailScreen email="jo@gmail.com" {...callbacks} {...props} />);
  return callbacks;
}

it("names the address the link went to", () => {
  renderScreen();

  expect(screen.getByText("Check your email")).toBeTruthy();
  expect(screen.getByText("We sent a link to jo@gmail.com. Tap it to confirm, then you'll land right back here.")).toBeTruthy();
  expect(screen.getByText("Check spam, or resend. The link works for 24 hours.")).toBeTruthy();
});

it("lets the person resend only after a minute, then waits again", async () => {
  const { resend } = renderScreen();

  expect(screen.getByText("Resend link in 1:00")).toBeTruthy();
  fireEvent.press(screen.getByText("Resend link in 1:00"));
  expect(resend).not.toHaveBeenCalled();

  for (let second = 0; second < 18; second += 1) {
    act(() => jest.advanceTimersByTime(1000));
  }
  expect(screen.getByText("Resend link in 0:42")).toBeTruthy();
  for (let second = 0; second < 42; second += 1) {
    act(() => jest.advanceTimersByTime(1000));
  }

  await act(async () => {
    fireEvent.press(screen.getByText("Resend link"));
  });

  expect(resend).toHaveBeenCalledWith("jo@gmail.com");
  expect(screen.getByText("We sent a new link. Check your inbox again.")).toBeTruthy();
  expect(screen.getByText("Resend link in 1:00")).toBeTruthy();
});

it("says why the link was sent again after a sign-in", () => {
  renderScreen({ resent: true });

  expect(screen.getByText("Your email is not confirmed yet. We sent a new link.")).toBeTruthy();
});

it("opens the inbox of a known mail service", () => {
  const { openUrl } = renderScreen();

  fireEvent.press(screen.getByText("Open Gmail"));

  expect(openUrl).toHaveBeenCalledWith("https://mail.google.com/");
});

it("shows no inbox button for an address it cannot open", () => {
  renderScreen({ email: "jo@example.test" });

  expect(screen.queryByText(/^Open /)).toBeNull();
});

it("goes back to fix a mistyped address", () => {
  const { onChangeAddress } = renderScreen();

  fireEvent.press(screen.getByText("Wrong address? Change it"));

  expect(onChangeAddress).toHaveBeenCalledTimes(1);
});

it.each([
  ["jo@googlemail.com", "Gmail"],
  ["jo@outlook.com", "Outlook"],
  ["jo@proton.me", "Proton Mail"]
])("knows the inbox for %s", (email, name) => {
  expect(webmailFor(email)?.name).toBe(name);
});
