import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import { authClient } from "@/auth/authClient";
import { defaultUser } from "@/config/defaults";
import { DeleteAccountScreen } from "@/screens/DeleteAccountScreen";
import { saveJsonFile } from "@/services/download";
import { useAppStore } from "@/store/useAppStore";
import { useOfflineStore } from "@/store/useOfflineStore";

jest.mock("@/auth/authClient", () => ({
  authClient: {
    useSession: jest.fn(),
    signOut: jest.fn(),
    getCookie: jest.fn(() => ""),
    $store: { notify: jest.fn() }
  }
}));
jest.mock("@/services/download", () => ({ canSaveFiles: true, saveJsonFile: jest.fn() }));

const userId = "delete-screen-user";
const email = "alice@example.test";
const date = "2026-12-01";
const fetchMock = jest.fn();

function reply(status: number, body?: unknown) {
  return { ok: status >= 200 && status < 300, status, json: jest.fn().mockResolvedValue(body) };
}

function renderScreen() {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  client.setQueryData(["diary", userId, date], { private: true });
  const goBack = jest.fn();
  render(<QueryClientProvider client={client}><DeleteAccountScreen navigation={{ goBack }} /></QueryClientProvider>);
  return { client, goBack };
}

function deleteButton() {
  return screen.getByRole("button", { name: "Delete my account" });
}

beforeEach(() => {
  jest.clearAllMocks();
  global.fetch = fetchMock as unknown as typeof fetch;
  jest.mocked(authClient.useSession).mockReturnValue({ data: { user: { id: userId, email } }, isPending: false } as never);
  jest.mocked(authClient.signOut).mockResolvedValue({ data: {}, error: null } as never);
  useAppStore.setState({
    hasCompletedOnboarding: true,
    serverStateUserId: userId,
    user: { ...defaultUser, id: userId, name: "Alice" }
  });
  useOfflineStore.setState({
    cachedDays: { [userId]: { [date]: { localDate: date, entries: [], summary: { calorieTotal: "0", nutrientTotals: {}, goalSnapshot: {} } } } },
    createsByUser: { [userId]: [{ kind: "quick_add", clientId: "c1", userId, date, createdAt: date, input: { clientId: "c1", calories: 100, mealType: "lunch", consumedAt: date } }] }
  });
});

it("says what goes, that it cannot be undone, and suggests an export first", () => {
  renderScreen();
  expect(screen.getByText("Every diary day and every food you logged")).toBeTruthy();
  expect(screen.getByText("Your weigh-ins and weekly check-ins")).toBeTruthy();
  expect(screen.getByText("Recipes and pots you made, and your place in a kitchen")).toBeTruthy();
  expect(screen.getByText("Assistants you connected, and what they did. Their access stops at once")).toBeTruthy();
  expect(screen.getByText("Your meal photos and AI settings, with your key")).toBeTruthy();
  expect(screen.getByText("It happens right away and cannot be undone.")).toBeTruthy();
  expect(screen.getByText("Want a copy first? Export your data as one JSON file.")).toBeTruthy();
});

it.each([
  ["nothing", "", true],
  ["a lowercase word", "delete", true],
  ["another email", "bob@example.test", true],
  ["DELETE", "DELETE", false],
  ["the email in capitals", "ALICE@EXAMPLE.TEST", false]
])("with %s typed (%s), disables delete: %s", (_label, typed, disabled) => {
  renderScreen();
  fireEvent.changeText(screen.getByLabelText("Type DELETE or your email to confirm"), typed);
  expect(deleteButton().props.accessibilityState?.disabled).toBe(disabled);
});

it("sends the confirmation, clears this device's data for the person, and signs out", async () => {
  fetchMock.mockResolvedValueOnce(reply(204));
  const { client } = renderScreen();

  fireEvent.changeText(screen.getByLabelText("Type DELETE or your email to confirm"), " DELETE ");
  fireEvent.press(deleteButton());

  await waitFor(() => expect(authClient.signOut).toHaveBeenCalledTimes(1));
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe("https://biteiq.test/api/me");
  expect(init.method).toBe("DELETE");
  expect(JSON.parse(init.body)).toEqual({ confirmation: "DELETE" });
  expect(client.getQueryData(["diary", userId, date])).toBeUndefined();
  expect(useOfflineStore.getState().cachedDays[userId]).toBeUndefined();
  expect(useOfflineStore.getState().createsByUser[userId]).toBeUndefined();
  expect(useAppStore.getState().serverStateUserId).toBeUndefined();
  expect(authClient.$store.notify).not.toHaveBeenCalled();
});

it("refreshes the session when sign-out fails after the delete, so the app still leaves the account", async () => {
  fetchMock.mockResolvedValueOnce(reply(204));
  jest.mocked(authClient.signOut).mockRejectedValueOnce(new TypeError("Failed to fetch"));
  renderScreen();

  fireEvent.changeText(screen.getByLabelText("Type DELETE or your email to confirm"), email);
  fireEvent.press(deleteButton());

  await waitFor(() => expect(authClient.$store.notify).toHaveBeenCalledWith("$sessionSignal"));
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ confirmation: email });
  expect(useOfflineStore.getState().cachedDays[userId]).toBeUndefined();
});

it("keeps everything and says so when the server refuses", async () => {
  fetchMock.mockResolvedValueOnce(reply(503, { error: { code: "DATABASE_UNAVAILABLE", message: "down" } }));
  const { client } = renderScreen();

  fireEvent.changeText(screen.getByLabelText("Type DELETE or your email to confirm"), "DELETE");
  fireEvent.press(deleteButton());

  expect((await screen.findByRole("alert")).props.children).toBe(
    "Could not delete your account. Nothing was removed. Check your connection and try again."
  );
  expect(authClient.signOut).not.toHaveBeenCalled();
  expect(client.getQueryData(["diary", userId, date])).toEqual({ private: true });
  expect(useOfflineStore.getState().createsByUser[userId]).toHaveLength(1);
  expect(useAppStore.getState().serverStateUserId).toBe(userId);
  expect(deleteButton().props.accessibilityState?.disabled).toBe(false);
});

it("exports first from the same screen", async () => {
  const file = { format: "openbowl-export", formatVersion: 1, exportedAt: "2026-12-10T08:00:00.000Z", sections: {} };
  fetchMock.mockResolvedValueOnce(reply(200, file));
  renderScreen();

  fireEvent.press(screen.getByRole("button", { name: "Export my data" }));

  expect(await screen.findByRole("button", { name: "File ready. Check your downloads." })).toBeTruthy();
  expect(fetchMock.mock.calls[0][0]).toBe("https://biteiq.test/api/me/export");
  expect(saveJsonFile).toHaveBeenCalledWith("openbowl-export-2026-12-10.json", file);
});

it("goes back without deleting", () => {
  const { goBack } = renderScreen();
  fireEvent.press(screen.getByRole("button", { name: "Keep my account" }));
  expect(goBack).toHaveBeenCalled();
  expect(fetchMock).not.toHaveBeenCalled();
});
