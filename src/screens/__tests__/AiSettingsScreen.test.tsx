import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import { AiSettingsScreen } from "@/screens/AiSettingsScreen";
import { apiError, fakeApi, ok } from "@/test-support/photoKit";

jest.mock("@/auth/authClient", () => ({
  authClient: { getCookie: jest.fn(), useSession: () => ({ data: { user: { id: "jo" } } }) }
}));

const off = {
  mode: "off", provider: null, baseUrl: null, model: null, keySaved: false, keyLast4: null,
  photoRetention: "thumbnail", ready: false, connectionLabel: null
};
const openRouter = {
  mode: "own_key", provider: "openrouter", baseUrl: null, model: "vision-model", keySaved: true, keyLast4: "abcd",
  photoRetention: "thumbnail", ready: true, connectionLabel: "OpenRouter, with your own key"
};
const KEY = "sk-or-test-not-a-real-key-1234abcd";

function renderSettings() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  render(
    <QueryClientProvider client={client}>
      <AiSettingsScreen navigation={{ goBack: jest.fn() } as never} route={{ key: "ai", name: "AiSettings" } as never} />
    </QueryClientProvider>
  );
}

it("saves OpenRouter with a key, then shows only the last 4 characters", async () => {
  const api = fakeApi({ "GET /ai/settings": () => ok({ settings: off }), "PUT /ai/settings": () => ok({ settings: openRouter }) });
  renderSettings();

  fireEvent.press(await screen.findByRole("radio", { name: "My own API key" }));
  expect(screen.getByText("Photos go to https://openrouter.ai/api/v1")).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText("Model"), " vision-model ");
  fireEvent.changeText(screen.getByLabelText("API key"), KEY);
  fireEvent.press(screen.getByRole("button", { name: "Save" }));

  expect(await screen.findByText("Saved. Test it with the sample photo.")).toBeTruthy();
  expect(api.to("PUT", "/ai/settings").map((request) => request.body)).toEqual([
    { mode: "own_key", provider: "openrouter", model: "vision-model", apiKey: KEY, photoRetention: "thumbnail" }
  ]);
  expect(screen.getByLabelText("API key").props.value).toBe("");
  expect(screen.getByText("Key saved, ends in …abcd. Leave empty to keep it.")).toBeTruthy();
  expect(screen.queryByDisplayValue(KEY)).toBeNull();
});

it("sends a base URL for another OpenAI-compatible server", async () => {
  const api = fakeApi({ "GET /ai/settings": () => ok({ settings: off }), "PUT /ai/settings": () => ok({ settings: { ...openRouter, provider: "openai_compatible", baseUrl: "http://127.0.0.1:4705/v1" } }) });
  renderSettings();

  fireEvent.press(await screen.findByRole("radio", { name: "My own API key" }));
  fireEvent.press(screen.getByRole("button", { name: "Other OpenAI-compatible" }));
  fireEvent.changeText(screen.getByLabelText("Base URL"), "http://127.0.0.1:4705/v1");
  fireEvent.changeText(screen.getByLabelText("Model"), "fake-vision");
  fireEvent.press(screen.getByRole("button", { name: "Save" }));

  await waitFor(() => expect(api.to("PUT", "/ai/settings")).toHaveLength(1));
  expect(api.to("PUT", "/ai/settings")[0].body).toEqual({
    mode: "own_key", provider: "openai_compatible", baseUrl: "http://127.0.0.1:4705/v1", model: "fake-vision", photoRetention: "thumbnail"
  });
});

it("shows the server's plain message when the settings are refused", async () => {
  fakeApi({ "GET /ai/settings": () => ok({ settings: off }), "PUT /ai/settings": () => apiError(400, "INVALID_INPUT", "Enter your API key.") });
  renderSettings();

  fireEvent.press(await screen.findByRole("radio", { name: "My own API key" }));
  fireEvent.changeText(screen.getByLabelText("Model"), "vision-model");
  fireEvent.press(screen.getByRole("button", { name: "Save" }));

  expect((await screen.findByRole("alert")).props.children).toBe("Enter your API key.");
});

it("reads the sample photo and reports the time and the matches", async () => {
  fakeApi({ "GET /ai/settings": () => ok({ settings: openRouter }), "POST /ai/test": () => ok({ test: { seconds: 8, found: 3, matched: 3, allUsda: true } }) });
  renderSettings();

  fireEvent.press(await screen.findByRole("button", { name: "Test with a sample photo" }));

  expect(await screen.findByText("Test photo read in 8 s")).toBeTruthy();
  expect(screen.getByText("3 foods found, all matched to USDA")).toBeTruthy();
});

it("shows a failed test as a plain error", async () => {
  fakeApi({ "GET /ai/settings": () => ok({ settings: openRouter }), "POST /ai/test": () => apiError(502, "AI_PROVIDER_FAILED", "Your AI provider did not accept the API key.") });
  renderSettings();

  fireEvent.press(await screen.findByRole("button", { name: "Test with a sample photo" }));

  expect((await screen.findByRole("alert")).props.children).toBe("Your AI provider did not accept the API key.");
});

it("saves how long photos are kept at once, without resending any key", async () => {
  const api = fakeApi({
    "GET /ai/settings": () => ok({ settings: openRouter }),
    "PUT /ai/settings": () => ok({ settings: { ...openRouter, photoRetention: "30_days" } })
  });
  renderSettings();

  fireEvent.press(await screen.findByRole("button", { name: "30 days" }));

  await waitFor(() => expect(screen.getByRole("button", { name: "30 days" }).props.accessibilityState).toMatchObject({ selected: true }));
  expect(api.to("PUT", "/ai/settings").map((request) => request.body)).toEqual([
    { mode: "own_key", provider: "openrouter", model: "vision-model", photoRetention: "30_days" }
  ]);
});

it("offers hosted AI as later, and does not let it be picked", async () => {
  fakeApi({ "GET /ai/settings": () => ok({ settings: off }) });
  renderSettings();

  const hosted = await screen.findByRole("radio", { name: "Included with hosted" });
  expect(hosted.props.accessibilityState).toMatchObject({ disabled: true });
  expect(screen.getByText("Later")).toBeTruthy();
  expect(screen.getByText("Never your name, weight, goals or diary")).toBeTruthy();
});
