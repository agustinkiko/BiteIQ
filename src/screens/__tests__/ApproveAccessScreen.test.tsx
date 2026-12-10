import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import { approvalRequestId } from "@/auth/approvalLink";
import { ApproveAccessScreen } from "@/screens/ApproveAccessScreen";

jest.mock("@/auth/authClient", () => ({ authClient: { getCookie: jest.fn(() => "") } }));

const API = "https://biteiq.test/api";
const REQUEST = "5b1f0a9e-1c2d-4e5f-8a9b-0c1d2e3f4a5b";
let calls: { method: string; url: string; body?: unknown }[];
let requestAnswer: { status: number; body: unknown };

function reply(status: number, body: unknown) {
  return Promise.resolve({ ok: status < 300, status, json: () => Promise.resolve(body) });
}

beforeEach(() => {
  calls = [];
  requestAnswer = {
    status: 200,
    body: {
      request: {
        id: REQUEST,
        clientName: "Claude",
        redirectHost: "claude.ai",
        requestedScopes: ["diary:read", "meals:write", "goals:write", "weight:read"],
        allowedScopes: ["diary:read", "meals:write"],
        expiresAt: "2026-11-24T05:00:00.000Z"
      },
      signedInAs: "jo@example.test"
    }
  };
  global.fetch = jest.fn((url: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    const body = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ method, url, body });
    if (method === "GET" && url === `${API}/oauth/requests/${REQUEST}`) return reply(requestAnswer.status, requestAnswer.body);
    if (method === "POST" && url === `${API}/oauth/requests/${REQUEST}/decision`) {
      return reply(200, {
        redirectTo: body.decision === "approve"
          ? "https://claude.ai/api/mcp/auth_callback?code=obac_x&state=s"
          : "https://claude.ai/api/mcp/auth_callback?error=access_denied&state=s"
      });
    }
    return reply(404, {});
  }) as unknown as typeof fetch;
});

function renderScreen() {
  const goTo = jest.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><ApproveAccessScreen requestId={REQUEST} goTo={goTo} /></QueryClientProvider>);
  return goTo;
}

it("names the assistant, ticks what it asked for within the switches, and locks the rest", async () => {
  renderScreen();
  expect(await screen.findByText("Claude wants to use your OpenBowl")).toBeTruthy();
  expect(screen.getByText("Signed in as jo@example.test")).toBeTruthy();
  expect(screen.getByRole("checkbox", { name: "Read your diary and trends" }).props.accessibilityState).toEqual({ checked: true, disabled: false });
  expect(screen.getByRole("checkbox", { name: "Add and edit meals" }).props.accessibilityState).toEqual({ checked: true, disabled: false });
  expect(screen.getByRole("checkbox", { name: "Change your goals" }).props.accessibilityState).toEqual({ checked: false, disabled: true });
  expect(screen.getByRole("checkbox", { name: "Read your weight" }).props.accessibilityState).toEqual({ checked: false, disabled: true });
  expect(screen.getByText("You will go back to claude.ai.")).toBeTruthy();
});

it("approves only what stays ticked and sends the browser back with the code", async () => {
  const goTo = renderScreen();
  fireEvent.press(await screen.findByRole("checkbox", { name: "Read your diary and trends" }));
  fireEvent.press(screen.getByRole("checkbox", { name: "Change your goals" }));
  fireEvent.press(screen.getByRole("button", { name: "Approve" }));
  await waitFor(() => expect(goTo).toHaveBeenCalledWith("https://claude.ai/api/mcp/auth_callback?code=obac_x&state=s"));
  expect(calls).toContainEqual({
    method: "POST",
    url: `${API}/oauth/requests/${REQUEST}/decision`,
    body: { decision: "approve", scopes: ["meals:write"] }
  });
  expect(screen.getByText("Returning you to claude.ai…")).toBeTruthy();
});

it("cannot approve with nothing ticked, and Deny sends access_denied back", async () => {
  const goTo = renderScreen();
  fireEvent.press(await screen.findByRole("checkbox", { name: "Read your diary and trends" }));
  fireEvent.press(screen.getByRole("checkbox", { name: "Add and edit meals" }));
  expect(screen.getByRole("button", { name: "Approve" }).props.accessibilityState).toMatchObject({ disabled: true });

  fireEvent.press(screen.getByRole("button", { name: "Deny" }));
  await waitFor(() => expect(goTo).toHaveBeenCalledWith("https://claude.ai/api/mcp/auth_callback?error=access_denied&state=s"));
  expect(calls).toContainEqual({ method: "POST", url: `${API}/oauth/requests/${REQUEST}/decision`, body: { decision: "deny" } });
});

it("says when the request has ended", async () => {
  requestAnswer = {
    status: 410,
    body: { error: { code: "REQUEST_EXPIRED", message: "This request has expired or was already answered. Start again from your assistant." } }
  };
  renderScreen();
  expect(await screen.findByText("This request has ended")).toBeTruthy();
  expect(screen.getByText("This request has expired or was already answered. Start again from your assistant.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
});

it("reads the request id from the approve address only", () => {
  expect(approvalRequestId({ pathname: "/connect/approve", search: `?request=${REQUEST}` })).toBe(REQUEST);
  expect(approvalRequestId({ pathname: "/connect/approve/", search: `?request=${REQUEST}` })).toBe(REQUEST);
  expect(approvalRequestId({ pathname: "/", search: `?request=${REQUEST}` })).toBeNull();
  expect(approvalRequestId({ pathname: "/connect/approve", search: "?request=<script>" })).toBeNull();
});
