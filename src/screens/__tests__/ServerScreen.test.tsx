import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import { ServerScreen } from "@/screens/ServerScreen";

jest.mock("expo-secure-store", () => ({ getItem: jest.fn(() => null) }));

function renderScreen(platform: "web" | "native", overrides: Partial<Parameters<typeof ServerScreen>[0]> = {}) {
  const props = {
    platform,
    currentOrigin: "https://openbowl.example.test",
    checkServer: jest.fn().mockResolvedValue({ ok: true }),
    saveServer: jest.fn().mockResolvedValue(undefined),
    openSite: jest.fn(),
    onBack: jest.fn(),
    ...overrides
  };
  render(<ServerScreen {...props} />);
  return props;
}

it("keeps the phone and hosted choices greyed as later", () => {
  renderScreen("web");

  expect(screen.getByText("On this phone")).toBeTruthy();
  expect(screen.getByText("OpenBowl hosted")).toBeTruthy();
  expect(screen.getAllByText("Later")).toHaveLength(2);
  expect(screen.getByText("Free · open source")).toBeTruthy();
});

it("names what your own server does, and promises export but no import", () => {
  renderScreen("web");

  expect(screen.getByText("Sync, households, MCP and your own AI model.")).toBeTruthy();
  expect(screen.getByText("Export your data to one file at any time.")).toBeTruthy();
  expect(screen.queryByText(/Move later/)).toBeNull();
});

describe("on the web", () => {
  it("names this page's server and sends the person to their own server's page", () => {
    const props = renderScreen("web");

    expect(
      screen.getByText(
        "This page is the OpenBowl server at openbowl.example.test. Each server has its own web address, so to use yours, open its address."
      )
    ).toBeTruthy();
    fireEvent.changeText(screen.getByPlaceholderText("diary.example.com"), "diary.example.test");
    fireEvent.press(screen.getByText("Go to my server"));

    expect(props.openSite).toHaveBeenCalledWith("https://diary.example.test");
    expect(props.saveServer).not.toHaveBeenCalled();
  });
});

describe("in the native app", () => {
  it("checks the server, then saves it for the next start", async () => {
    const props = renderScreen("native");

    fireEvent.changeText(screen.getByPlaceholderText("diary.example.com"), "diary.example.test");
    fireEvent.press(screen.getByText("Connect to my server"));

    await waitFor(() => expect(props.saveServer).toHaveBeenCalledWith("https://diary.example.test"));
    expect(props.checkServer).toHaveBeenCalledWith("https://diary.example.test");
    expect(screen.getByText("Connected to diary.example.test")).toBeTruthy();
    expect(
      screen.getByText("Close OpenBowl and open it again, then sign in there. Your account on openbowl.example.test stays as it is.")
    ).toBeTruthy();
  });

  it("does not switch to a server that is not ready", async () => {
    const props = renderScreen("native", {
      checkServer: jest.fn().mockResolvedValue({ ok: false, message: "Could not reach that address. Check it and your connection." })
    });

    fireEvent.changeText(screen.getByPlaceholderText("diary.example.com"), "diary.example.test");
    fireEvent.press(screen.getByText("Connect to my server"));

    expect(await screen.findByText("Could not reach that address. Check it and your connection.")).toBeTruthy();
    expect(props.saveServer).not.toHaveBeenCalled();
  });

  it("refuses an unencrypted address outside a home network before checking it", () => {
    const props = renderScreen("native");

    fireEvent.changeText(screen.getByPlaceholderText("diary.example.com"), "http://diary.example.test");
    fireEvent.press(screen.getByText("Connect to my server"));

    expect(screen.getByText("Use https:// for a server outside your home network.")).toBeTruthy();
    expect(props.checkServer).not.toHaveBeenCalled();
  });
});
