import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import { useDayLog } from "@/hooks/useDayLog";
import { HomeScreen } from "@/screens/HomeScreen";
import { todayKey } from "@/services/dates";
import { emptyNutrition } from "@/services/nutritionMath";
import { mealTypeForNow } from "@/services/photoMeal";
import { usePhotoQueue } from "@/store/usePhotoQueue";
import { usePhotoSession } from "@/store/usePhotoSession";
import { fakeApi, ok } from "@/test-support/photoKit";
import { Meal, MealType } from "@/types/domain";

jest.mock("@/hooks/useDayLog", () => ({ useDayLog: jest.fn() }));
jest.mock("@/auth/authClient", () => ({
  authClient: { getCookie: jest.fn(), useSession: () => ({ data: { user: { id: "jo" } } }) }
}));

const deleteEntry = jest.fn();
const ready = { mode: "own_key", provider: "openrouter", baseUrl: null, model: "m", keySaved: true, keyLast4: "abcd", photoRetention: "thumbnail", ready: true, connectionLabel: "OpenRouter, with your own key" };
const off = { ...ready, mode: "off", ready: false, connectionLabel: null };

function meal(mealType: MealType, name: string, calories: number, photoId?: string): Meal {
  return {
    id: `entry-${name}`,
    title: name,
    mealType,
    capturedWith: photoId ? "photo" : "search",
    capturedAt: "2026-11-24T04:00:00.000Z",
    ...(photoId ? { photoId } : {}),
    entries: [{ id: `entry-${name}`, userEdited: false, foodItem: { id: name, name, servingSize: "100 g", quantity: 1, nutrition: { ...emptyNutrition(), calories }, confidence: 1, provenance: [] } }]
  };
}

function setDay(meals: Meal[]) {
  jest.mocked(useDayLog).mockReturnValue({
    date: todayKey(),
    log: { date: todayKey(), meals, waterMl: 0, exercises: [] },
    totals: { ...emptyNutrition(), calories: meals.reduce((sum, item) => sum + item.entries[0].foodItem.nutrition.calories, 0) },
    isLoading: false,
    isError: false,
    isOffline: false,
    pendingCount: 0,
    copyFrom: jest.fn(),
    deleteEntry
  } as unknown as ReturnType<typeof useDayLog>);
}

function server(settings: unknown) {
  return fakeApi({
    [`GET /diary/${todayKey()}/previous-meals`]: () => ok({ meals: [] }),
    "GET /ai/settings": () => ok({ settings }),
    "GET /photos/photo-1/thumbnail": () => ok({ thumbnail: "data:image/jpeg;base64,VEhVTUI=" })
  });
}

function renderHome() {
  const navigation = { navigate: jest.fn(), addListener: jest.fn(() => () => undefined) };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <QueryClientProvider client={client}>
      <HomeScreen navigation={navigation} />
    </QueryClientProvider>
  );
  return navigation;
}

beforeEach(() => {
  jest.clearAllMocks();
  usePhotoSession.getState().clear();
  usePhotoQueue.setState({ photosByUser: {} });
  deleteEntry.mockResolvedValue({});
});

it("asks to snap the meal for this time of day when AI is set up", async () => {
  server(ready);
  setDay([]);
  const navigation = renderHome();
  const now = mealTypeForNow();

  const card = await screen.findByText(/\. Snap it\?$/);
  expect(screen.getByText("Photo, barcode or label. You check it before it is saved.")).toBeTruthy();
  fireEvent.press(card);
  expect(navigation.navigate).toHaveBeenCalledWith("PhotoCapture", { mealType: now, date: todayKey() });
});

it("does not ask to snap without AI", async () => {
  const api = server(off);
  setDay([]);
  renderHome();

  await waitFor(() => expect(api.to("GET", "/ai/settings")).toHaveLength(1));
  expect(screen.queryByText(/Snap it\?/)).toBeNull();
});

it("marks a meal logged from a photo and shows its photo", async () => {
  const api = server(ready);
  setDay([meal("lunch", "Chicken thigh, grilled", 270, "photo-1"), meal("breakfast", "Oats", 300)]);
  renderHome();

  expect(screen.getByText("Photo · you checked it")).toBeTruthy();
  expect(await screen.findByLabelText("Meal photo")).toBeTruthy();
  expect(api.to("GET", "/photos/photo-1/thumbnail")).toHaveLength(1);
});

it("shows Lunch saved with Undo, and Undo deletes exactly the entries it added", async () => {
  server(ready);
  setDay([meal("lunch", "Chicken thigh, grilled", 270, "photo-1")]);
  usePhotoSession.getState().setLastLogged({ date: todayKey(), mealType: "lunch", calories: 595.17, entryIds: ["e-1", "e-2", "e-3", "e-4"], noted: { name: "white rice", grams: 180 } });
  renderHome();

  expect(await screen.findByText("Lunch saved · 595 kcal")).toBeTruthy();
  expect(screen.getByText("Noted: your white rice is usually 180 g")).toBeTruthy();
  expect(screen.getByText("Next time I start from that.")).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "Undo" }));

  expect(await screen.findByText("Lunch removed.")).toBeTruthy();
  expect(deleteEntry.mock.calls.map(([id]) => id)).toEqual(["e-1", "e-2", "e-3", "e-4"]);
  expect(screen.queryByText("Lunch saved · 595 kcal")).toBeNull();
  expect(usePhotoSession.getState().lastLogged).toBeUndefined();
});

it("offers no Undo for a meal that is still waiting to sync", async () => {
  server(ready);
  setDay([]);
  usePhotoSession.getState().setLastLogged({ date: todayKey(), mealType: "dinner", calories: 400, entryIds: [] });
  renderHome();

  expect(await screen.findByText("Dinner saved · 400 kcal")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
});

it("shows photos waiting on this phone", async () => {
  server(ready);
  setDay([]);
  usePhotoQueue.setState({
    photosByUser: { jo: [{ clientId: "q", userId: "jo", date: todayKey(), mealType: "lunch", image: "I", thumbnail: "T", createdAt: "2026-11-24T04:00:00.000Z", status: "waiting" }] }
  });
  const navigation = renderHome();

  fireEvent.press(await screen.findByRole("button", { name: "1 photo waiting" }));
  expect(screen.getByText("Read when you're back online")).toBeTruthy();
  expect(navigation.navigate).toHaveBeenCalledWith("PhotoQueue", { mealType: mealTypeForNow(), date: todayKey() });
});
