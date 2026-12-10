import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import { apiRequest } from "@/api/client";
import { WeighInScreen } from "@/screens/WeighInScreen";
import { todayKey } from "@/services/dates";

jest.mock("@/auth/authClient", () => ({
  authClient: { useSession: () => ({ data: { user: { id: "weigh-in-user" } } }) }
}));
jest.mock("@/api/client", () => ({ apiRequest: jest.fn() }));

const api = jest.mocked(apiRequest);

function serve(measurementSystem: "metric" | "imperial", save: () => Promise<unknown> = async () => ({ weighIn: {} })) {
  api.mockImplementation(async (path: string, options?: RequestInit) => {
    if (path === "/me") return { profile: { measurementSystem } } as never;
    if (path.startsWith("/weigh-ins")) return (await save()) as never;
    throw new Error(`Unexpected request ${path}`);
  });
}

function renderWeighIn(params?: { id: string; localDate: string; weightKg: number }) {
  const navigation = { goBack: jest.fn() };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
  render(
    <QueryClientProvider client={client}>
      <WeighInScreen navigation={navigation as never} route={{ key: "weigh-in", name: "WeighIn", params } as never} />
    </QueryClientProvider>
  );
  return navigation;
}

function sent(method: string) {
  return api.mock.calls
    .filter(([path, options]) => path.startsWith("/weigh-ins") && options?.method === method)
    .map(([path, options]) => ({ path, body: options?.body ? JSON.parse(String(options.body)) : undefined }));
}

describe("WeighInScreen", () => {
  beforeEach(() => api.mockReset());

  it("logs today's weight in kg", async () => {
    serve("metric");
    const navigation = renderWeighIn();
    await waitFor(() => expect(api).toHaveBeenCalledWith("/me"));

    fireEvent.changeText(screen.getByLabelText("Weight"), "78,4");
    fireEvent.press(screen.getByRole("button", { name: "Save weight" }));

    await waitFor(() => expect(navigation.goBack).toHaveBeenCalled());
    expect(sent("POST")).toEqual([
      { path: "/weigh-ins", body: { clientId: expect.stringMatching(/^[0-9a-f-]{36}$/), localDate: todayKey(), weightKg: 78.4 } }
    ]);
  });

  it("turns pounds into kg for an imperial profile", async () => {
    serve("imperial");
    renderWeighIn();
    await waitFor(() => expect(api).toHaveBeenCalledWith("/me"));

    fireEvent.changeText(screen.getByLabelText("Weight"), "165");
    fireEvent.press(screen.getByRole("button", { name: "Save weight" }));

    // 165 lb × 0.45359237 = 74.843 kg.
    await waitFor(() => expect(sent("POST")[0]?.body.weightKg).toBe(74.843));
  });

  it("sends the same clientId again when Save is pressed after a failure", async () => {
    let attempts = 0;
    serve("metric", async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("You're offline. Try again.");
      return { weighIn: {} };
    });
    const navigation = renderWeighIn();
    await waitFor(() => expect(api).toHaveBeenCalledWith("/me"));
    fireEvent.changeText(screen.getByLabelText("Weight"), "78.4");

    fireEvent.press(screen.getByRole("button", { name: "Save weight" }));
    expect(await screen.findByText("You're offline. Try again.")).toBeTruthy();
    fireEvent.press(screen.getByRole("button", { name: "Save weight" }));

    await waitFor(() => expect(navigation.goBack).toHaveBeenCalled());
    const [first, second] = sent("POST");
    expect(second?.body.clientId).toBe(first?.body.clientId);
  });

  it("refuses a weight that is not a number in range", async () => {
    serve("metric");
    renderWeighIn();
    await waitFor(() => expect(api).toHaveBeenCalledWith("/me"));

    fireEvent.changeText(screen.getByLabelText("Weight"), "7");
    fireEvent.press(screen.getByRole("button", { name: "Save weight" }));

    expect(screen.getByText("Enter your weight in kg, for example 75.2.")).toBeTruthy();
    expect(sent("POST")).toEqual([]);
  });

  it("edits a logged weigh-in, shown in the profile's unit", async () => {
    serve("imperial");
    renderWeighIn({ id: "w-1", localDate: "2026-12-08", weightKg: 80 });

    // 80 kg = 176.4 lb.
    expect(await screen.findByDisplayValue("176.4")).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText("Weight"), "175");
    fireEvent.press(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(sent("PATCH")).toEqual([{ path: "/weigh-ins/w-1", body: { localDate: "2026-12-08", weightKg: 79.379 } }]));
  });

  it("deletes a weigh-in after a second tap to confirm", async () => {
    serve("metric");
    const navigation = renderWeighIn({ id: "w-1", localDate: "2026-12-08", weightKg: 80 });

    fireEvent.press(await screen.findByRole("button", { name: "Delete weigh-in" }));
    expect(sent("DELETE")).toEqual([]);
    fireEvent.press(screen.getByRole("button", { name: "Confirm delete" }));

    await waitFor(() => expect(sent("DELETE")).toEqual([{ path: "/weigh-ins/w-1", body: undefined }]));
    await waitFor(() => expect(navigation.goBack).toHaveBeenCalled());
  });
});
