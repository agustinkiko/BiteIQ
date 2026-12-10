import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import { AssistantActivity } from "@/repositories/assistantsRepository";
import { AssistantActivityScreen } from "@/screens/AssistantActivityScreen";
import { useAppStore } from "@/store/useAppStore";

jest.mock("@/auth/authClient", () => ({ authClient: { getCookie: jest.fn(() => "") } }));

const API = "https://biteiq.test/api";
let rows: AssistantActivity[];
let calls: { method: string; url: string }[];
let allowAnswer: { status: number; body: unknown } | undefined;

function row(overrides: Partial<AssistantActivity>): AssistantActivity {
  return {
    id: "a1",
    assistantName: "Claude",
    tool: "log_food",
    outcome: "changed",
    summary: "Added lunch · 595 kcal",
    detail: "chicken, rice, broccoli",
    missingScope: null,
    createdAt: new Date().toISOString(),
    undoneAt: null,
    allowedAt: null,
    canUndo: true,
    ...overrides
  };
}

function reply(status: number, body: unknown) {
  return Promise.resolve({ ok: status < 300, status, json: () => Promise.resolve(body) });
}

beforeEach(() => {
  calls = [];
  allowAnswer = undefined;
  rows = [
    row({}),
    row({ id: "a2", tool: "read_diary_day", outcome: "read", summary: "Read the diary for Tue, Nov 24", detail: "3 meals", canUndo: false }),
    row({ id: "a3", tool: "set_calorie_target", outcome: "refused", summary: "Refused: change goal", detail: "that access is off", missingScope: "goals:write", canUndo: false })
  ];
  useAppStore.setState({ serverStateUserId: "user-1" });
  global.fetch = jest.fn((url: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    calls.push({ method, url });
    if (method === "GET" && url === `${API}/assistants/activity`) return reply(200, { activity: rows });
    const match = /\/assistants\/activity\/(a\d)\/(undo|allow)$/.exec(url);
    if (method === "POST" && match) {
      if (match[2] === "allow" && allowAnswer) return reply(allowAnswer.status, allowAnswer.body);
      const now = new Date().toISOString();
      rows = rows.map((item) =>
        item.id !== match[1] ? item : match[2] === "undo" ? { ...item, undoneAt: now, canUndo: false } : { ...item, allowedAt: now }
      );
      return reply(200, { activity: rows.find((item) => item.id === match[1]) });
    }
    return reply(404, { error: { code: "NOT_FOUND", message: "Not found." } });
  }) as unknown as typeof fetch;
});

function renderScreen() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidate = jest.spyOn(client, "invalidateQueries");
  render(<QueryClientProvider client={client}><AssistantActivityScreen navigation={{ goBack: jest.fn() }} /></QueryClientProvider>);
  return { invalidate };
}

it("lists today's activity with Undo on changes and Allow on refusals", async () => {
  renderScreen();
  expect(await screen.findByText("Added lunch · 595 kcal")).toBeTruthy();
  expect(screen.getByText("Today")).toBeTruthy();
  expect(screen.getByText("Read the diary for Tue, Nov 24")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Undo: Added lunch · 595 kcal" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Allow: Refused: change goal" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Read the diary/ })).toBeNull();
});

it("undoes a change on the server and refreshes the diary", async () => {
  const { invalidate } = renderScreen();
  fireEvent.press(await screen.findByRole("button", { name: "Undo: Added lunch · 595 kcal" }));
  expect(await screen.findByText("Undone")).toBeTruthy();
  expect(calls).toContainEqual({ method: "POST", url: `${API}/assistants/activity/a1/undo` });
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ["diary", "user-1"] });
});

it("allows a refused action, or says why it cannot", async () => {
  allowAnswer = {
    status: 409,
    body: { error: { code: "SCOPE_TURNED_OFF", message: 'Turn on "Change my goals" on Assistants first.' } }
  };
  renderScreen();
  fireEvent.press(await screen.findByRole("button", { name: "Allow: Refused: change goal" }));
  expect(await screen.findByText('Turn on "Change my goals" on Assistants first.')).toBeTruthy();

  allowAnswer = undefined;
  fireEvent.press(screen.getByRole("button", { name: "Allow: Refused: change goal" }));
  expect(await screen.findByText("Allowed")).toBeTruthy();
  await waitFor(() => expect(calls.filter((call) => call.url.endsWith("/a3/allow"))).toHaveLength(2));
});
