import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react-native";

import { householdRepository } from "@/repositories/householdRepository";
import { FoodSourcesScreen } from "@/screens/FoodSourcesScreen";

jest.mock("@/auth/authClient", () => ({ authClient: { getCookie: jest.fn(() => ""), useSession: () => ({ data: { user: { id: "sources-user" } } }) } }));

jest.mock("@/repositories/householdRepository", () => ({ householdRepository: { get: jest.fn() } }));

const fetchMock = jest.fn();
function reply(status: number, body: unknown) {
  return { ok: status >= 200 && status < 300, status, json: jest.fn().mockResolvedValue(body) };
}

function renderScreen() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><FoodSourcesScreen navigation={{ goBack: jest.fn() }} /></QueryClientProvider>);
}

beforeEach(() => {
  jest.mocked(householdRepository.get).mockResolvedValue(null);
  fetchMock.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
});

it("shows USDA with its attribution when the server searches it", async () => {
  fetchMock.mockResolvedValueOnce(reply(200, { sources: [
    { id: "usda", name: "USDA FoodData Central", attribution: "U.S. Department of Agriculture, Agricultural Research Service", testData: false }
  ] }));
  renderScreen();
  expect(await screen.findByText("USDA FoodData Central")).toBeTruthy();
  expect(screen.getByText("U.S. Department of Agriculture, Agricultural Research Service")).toBeTruthy();
  expect(fetchMock.mock.calls[0][0]).toBe("https://biteiq.test/api/foods/sources");
});

it("marks the development foods as test data", async () => {
  fetchMock.mockResolvedValueOnce(reply(200, { sources: [
    { id: "development", name: "Development nutrition fixtures", attribution: "x", testData: true }
  ] }));
  renderScreen();
  expect(await screen.findByText("Development test foods")).toBeTruthy();
  expect(screen.getByText("Sample foods for development. Not for real tracking.")).toBeTruthy();
});

it("says when the server has no food database", async () => {
  fetchMock.mockResolvedValueOnce(reply(200, { sources: [] }));
  renderScreen();
  expect(await screen.findByText("No food database on this server")).toBeTruthy();
});

it("offers a retry when the check fails", async () => {
  fetchMock.mockResolvedValueOnce(reply(503, { error: { code: "DATABASE_UNAVAILABLE", message: "down" } }));
  renderScreen();
  expect(await screen.findByText("Could not check the food sources.")).toBeTruthy();

  fetchMock.mockResolvedValueOnce(reply(200, { sources: [] }));
  fireEvent.press(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText("No food database on this server")).toBeTruthy();
});

it("names recipes as a source: your own, or the kitchen's when you have one", async () => {
  fetchMock.mockResolvedValueOnce(reply(200, { sources: [] }));
  renderScreen();
  expect(await screen.findByText("Your recipes")).toBeTruthy();
});

it("names the kitchen's shared recipes", async () => {
  jest.mocked(householdRepository.get).mockResolvedValue({ id: "k1", name: "Our kitchen", role: "owner", members: [], recipeCount: 0, openPotCount: 0 } as never);
  fetchMock.mockResolvedValueOnce(reply(200, { sources: [] }));
  renderScreen();
  expect(await screen.findByText("Recipes saved in Our kitchen")).toBeTruthy();
  expect(screen.getByText("Shared recipes")).toBeTruthy();
});
