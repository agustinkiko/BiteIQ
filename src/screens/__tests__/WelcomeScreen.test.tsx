import { fireEvent, render, screen } from "@testing-library/react-native";

import { WelcomeScreen } from "@/screens/WelcomeScreen";

it("offers to create an account or sign in", () => {
  const onCreateAccount = jest.fn();
  const onSignIn = jest.fn();
  render(<WelcomeScreen methods={{ google: false, signUp: "open", email: false }} onCreateAccount={onCreateAccount} onSignIn={onSignIn} />);

  fireEvent.press(screen.getByText("Create account"));
  fireEvent.press(screen.getByText("I already have an account"));

  expect(onCreateAccount).toHaveBeenCalledTimes(1);
  expect(onSignIn).toHaveBeenCalledTimes(1);
});

it("says a private server takes no sign-ups and offers only sign-in", () => {
  const onSignIn = jest.fn();
  render(<WelcomeScreen methods={{ google: false, signUp: "closed", email: true }} onCreateAccount={jest.fn()} onSignIn={onSignIn} />);

  expect(screen.queryByText("Create account")).toBeNull();
  expect(screen.getByText("This server is private. Ask the person who runs it for an account.")).toBeTruthy();
  fireEvent.press(screen.getByText("Sign in"));
  expect(onSignIn).toHaveBeenCalledTimes(1);
});

it("shows the board's promises, which all work now", () => {
  render(<WelcomeScreen onCreateAccount={jest.fn()} onSignIn={jest.fn()} />);

  expect(screen.getByText("Share recipes and pots with your household. Everyone keeps their own goals and a private diary.")).toBeTruthy();
  expect(screen.getByText("Log your share of a shared pot")).toBeTruthy();
  expect(screen.getByText("Targets that learn your real burn")).toBeTruthy();
  expect(screen.getByText("No ads, no data selling")).toBeTruthy();
});
