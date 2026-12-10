import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import { AssistantsOverview } from "@/repositories/assistantsRepository";
import { AssistantsScreen, lastUsedLabel } from "@/screens/AssistantsScreen";
import { useAppStore } from "@/store/useAppStore";

jest.mock("@/auth/authClient", () => ({ authClient: { getCookie: jest.fn(() => "") } }));

const API = "https://biteiq.test/api";
let server: AssistantsOverview;
let calls: { method: string; url: string; body?: unknown }[];

function reply(status: number, body: unknown) {
  return Promise.resolve({ ok: status < 300, status, json: () => Promise.resolve(body) });
}

beforeEach(() => {
  calls = [];
  server = {
    mcpUrl: "https://bite.example.test/api/mcp",
    allowedScopes: ["diary:read", "meals:write"],
    connections: [
      { id: "c1", name: "Claude", scopes: ["diary:read", "meals:write"], lastUsedAt: null, createdAt: "2026-11-24T04:00:00.000Z" }
    ]
  };
  useAppStore.setState({ serverStateUserId: "user-1" });
  global.fetch = jest.fn((url: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    const body = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ method, url, body });
    if (method === "GET" && url === `${API}/assistants`) return reply(200, server);
    if (method === "PUT" && url === `${API}/assistants/access`) {
      server = { ...server, allowedScopes: body.allowedScopes };
      return reply(200, { allowedScopes: body.allowedScopes });
    }
    if (method === "DELETE" && url === `${API}/assistants/connections/c1`) {
      server = { ...server, connections: [] };
      return reply(200, { removed: true });
    }
    return reply(404, { error: { code: "NOT_FOUND", message: "Not found." } });
  }) as unknown as typeof fetch;
});

function renderScreen() {
  const navigation = { navigate: jest.fn(), goBack: jest.fn() };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><AssistantsScreen navigation={navigation} /></QueryClientProvider>);
  return navigation;
}

it("shows the MCP address, the switches from the server, and the connected assistant", async () => {
  renderScreen();
  expect(await screen.findByText("https://bite.example.test/api/mcp")).toBeTruthy();
  expect(screen.getByRole("switch", { name: "Read my diary and trends" }).props.accessibilityState.checked).toBe(true);
  expect(screen.getByRole("switch", { name: "Add and edit meals" }).props.accessibilityState.checked).toBe(true);
  expect(screen.getByRole("switch", { name: "Change my goals" }).props.accessibilityState.checked).toBe(false);
  expect(screen.getByRole("switch", { name: "Read my weight" }).props.accessibilityState.checked).toBe(false);
  expect(screen.getByText("Claude")).toBeTruthy();
  expect(screen.getByText("Not used yet")).toBeTruthy();
});

it("saves a switch as the new most an assistant may do", async () => {
  renderScreen();
  fireEvent.press(await screen.findByRole("switch", { name: "Change my goals" }));
  await waitFor(() =>
    expect(calls).toContainEqual({
      method: "PUT",
      url: `${API}/assistants/access`,
      body: { allowedScopes: ["diary:read", "meals:write", "goals:write"] }
    })
  );
  await waitFor(() => expect(screen.getByRole("switch", { name: "Change my goals" }).props.accessibilityState.checked).toBe(true));
});

it("removes an assistant and opens the activity", async () => {
  const navigation = renderScreen();
  fireEvent.press(await screen.findByRole("button", { name: "Remove Claude" }));
  await waitFor(() => expect(calls).toContainEqual({ method: "DELETE", url: `${API}/assistants/connections/c1`, body: undefined }));
  expect(await screen.findByText(/No assistant is connected/)).toBeTruthy();

  fireEvent.press(screen.getByRole("button", { name: "See what assistants did" }));
  expect(navigation.navigate).toHaveBeenCalledWith("AssistantActivity");
});

it("says when an assistant was last used", () => {
  const now = new Date(2026, 10, 24, 18, 0);
  expect(lastUsedLabel(new Date(2026, 10, 24, 12, 41).toISOString(), now)).toBe("Last used today, 12:41");
  expect(lastUsedLabel(new Date(2026, 10, 23, 19, 5).toISOString(), now)).toBe("Last used yesterday, 19:05");
  expect(lastUsedLabel(new Date(2026, 10, 20, 9, 0).toISOString(), now)).toBe("Last used Nov 20");
});
