import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import { useDayLog } from "@/hooks/useDayLog";
import { MealReading, aiRepository } from "@/repositories/aiRepository";
import { PhotoCheckScreen } from "@/screens/PhotoCheckScreen";
import { usePhotoQueue } from "@/store/usePhotoQueue";
import { usePhotoSession } from "@/store/usePhotoSession";
import {
  BROCCOLI,
  CHICKEN,
  COOKING_FATS,
  OLIVE_OIL,
  PHOTO_ID,
  PLATE_READING,
  RICE,
  apiError,
  fakeApi,
  ok,
  photoItem
} from "@/test-support/photoKit";

jest.mock("@/hooks/useDayLog", () => ({ useDayLog: jest.fn() }));
jest.mock("@/auth/authClient", () => ({
  authClient: { getCookie: jest.fn(), useSession: () => ({ data: { user: { id: "jo" } } }) }
}));

const DATE = "2026-11-24";
const createEntry = jest.fn();

async function readingFor(answer: unknown): Promise<MealReading> {
  fakeApi({ "POST /photos/read": () => ok({ reading: answer }) });
  const reading = await aiRepository.readPhoto({ clientId: "c", kind: "meal", mealType: "lunch", image: "A", thumbnail: "B" });
  if (reading.kind !== "meal") throw new Error("expected a meal");
  return reading;
}

async function startSession(answer: unknown = PLATE_READING, queuedClientId?: string) {
  const reading = await readingFor(answer);
  usePhotoSession.getState().start({
    clientId: "dddddddd-0000-4000-8000-000000000001",
    date: DATE,
    mealType: "lunch",
    ...(queuedClientId ? { queuedClientId } : {}),
    source: { type: "photo", kind: "meal", image: "A", thumbnail: "B", previewUri: "data:image/jpeg;base64,B" }
  });
  usePhotoSession.getState().setReading(reading);
}

function server(extra: Parameters<typeof fakeApi>[0] = {}) {
  return fakeApi({ "GET /foods/cooking-fats": () => ok(COOKING_FATS), ...extra });
}

function renderCheck() {
  const navigation = { navigate: jest.fn(), goBack: jest.fn(), replace: jest.fn() };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <QueryClientProvider client={client}>
      <PhotoCheckScreen navigation={navigation as never} route={{ key: "check", name: "PhotoCheck" } as never} />
    </QueryClientProvider>
  );
  return navigation;
}

/** The server's day after each create: every entry so far, with ids. */
function savingDay() {
  const saved: { id: string; clientId: string }[] = [];
  createEntry.mockImplementation(async (selection: { clientId: string }) => {
    saved.push({ id: `entry-${saved.length + 1}`, clientId: selection.clientId });
    return { queued: false, day: { localDate: DATE, entries: [...saved] } };
  });
  return saved;
}

beforeEach(() => {
  jest.clearAllMocks();
  usePhotoSession.getState().clear();
  usePhotoQueue.setState({ photosByUser: {} });
  jest.mocked(useDayLog).mockReturnValue({ createEntry } as unknown as ReturnType<typeof useDayLog>);
});

it("adds each food as its own diary entry from a photo, with the fat the AI thought likely", async () => {
  await startSession();
  const saved = savingDay();
  const api = server();
  const navigation = renderCheck();

  // 270 + 234 + 31.5 kcal, plus half a tablespoon of oil (59.67 kcal), is 595.
  fireEvent.press(await screen.findByRole("button", { name: "Add to lunch · 595 kcal" }));

  await waitFor(() => expect(navigation.navigate).toHaveBeenCalledWith("MainTabs", { screen: "Home" }));
  const sent = createEntry.mock.calls.map(([selection]) => selection);
  expect(sent).toEqual([
    { foodId: CHICKEN.id, servingId: `${CHICKEN.id}-100g`, quantity: 1.5, mealType: "lunch", clientId: expect.any(String), captureMethod: "photo", photoId: PHOTO_ID },
    { foodId: RICE.id, servingId: `${RICE.id}-100g`, quantity: 1.8, mealType: "lunch", clientId: expect.any(String), captureMethod: "photo", photoId: PHOTO_ID },
    { foodId: BROCCOLI.id, servingId: `${BROCCOLI.id}-100g`, quantity: 0.9, mealType: "lunch", clientId: expect.any(String), captureMethod: "photo", photoId: PHOTO_ID },
    { foodId: OLIVE_OIL.id, servingId: "oil-tbsp", quantity: 0.5, mealType: "lunch", clientId: expect.any(String), captureMethod: "photo", photoId: PHOTO_ID }
  ]);
  expect(new Set(sent.map((selection) => selection.clientId)).size).toBe(4);
  expect(api.to("PUT", "/ai/usual-portions")).toEqual([]);
  expect(usePhotoSession.getState().session).toBeUndefined();
  expect(usePhotoSession.getState().lastLogged).toEqual({
    date: DATE,
    mealType: "lunch",
    calories: expect.closeTo(595.17, 2),
    entryIds: saved.map((entry) => entry.id)
  });
});

it("leaves the fat out on No, and adds a whole tablespoon on A lot", async () => {
  await startSession();
  savingDay();
  server();
  renderCheck();

  fireEvent.press(await screen.findByRole("button", { name: "No" }));
  expect(screen.getByRole("button", { name: "Add to lunch · 536 kcal" })).toBeTruthy();
  fireEvent.press(screen.getByRole("button", { name: "A lot +119" }));
  fireEvent.press(screen.getByRole("button", { name: "Add to lunch · 655 kcal" }));

  await waitFor(() => expect(createEntry).toHaveBeenCalledTimes(4));
  expect(createEntry.mock.calls[3][0]).toMatchObject({ foodId: OLIVE_OIL.id, quantity: 1 });
});

it("remembers an amount the person changed and says so on Today", async () => {
  await startSession();
  const rice = usePhotoSession.getState().session!.items[1];
  usePhotoSession.getState().updateItem(rice.key, { grams: 200, fixed: true });
  savingDay();
  const api = server({ "PUT /ai/usual-portions": () => ok({ usualPortion: { foodId: RICE.id, foodName: RICE.name, grams: 200 } }) });
  renderCheck();

  fireEvent.press(await screen.findByRole("button", { name: /^Add to lunch/ }));

  await waitFor(() => expect(usePhotoSession.getState().lastLogged).toBeDefined());
  expect(api.to("PUT", "/ai/usual-portions").map((request) => request.body)).toEqual([{ foodId: RICE.id, grams: 200 }]);
  expect(usePhotoSession.getState().lastLogged?.noted).toEqual({ name: "white rice", grams: 200 });
});

it("will not add the meal while a food is not in the database", async () => {
  await startSession({ ...PLATE_READING, items: [PLATE_READING.items[0], photoItem("Kare-kare", null, 200, 150, 250)] });
  server();
  renderCheck();

  expect(await screen.findByText("Not in the food database")).toBeTruthy();
  expect(screen.getByText("Item 2 is not in the food database. Fix it or remove it before you add the meal.")).toBeTruthy();
  const add = screen.getByRole("button", { name: /^Add to lunch/ });
  expect(add.props.accessibilityState).toMatchObject({ disabled: true });
  fireEvent.press(add);
  expect(createEntry).not.toHaveBeenCalled();
});

it("sends the same ids again on a retry, so nothing is logged twice", async () => {
  await startSession();
  server();
  createEntry
    .mockResolvedValueOnce({ queued: false, day: { entries: [] } })
    .mockRejectedValueOnce(new Error("The server did not answer."));
  renderCheck();

  fireEvent.press(await screen.findByRole("button", { name: /^Add to lunch/ }));
  expect((await screen.findByRole("alert")).props.children).toBe("The server did not answer.");
  const firstIds = createEntry.mock.calls.map(([selection]) => selection.clientId);

  savingDay();
  fireEvent.press(screen.getByRole("button", { name: /^Add to lunch/ }));
  await waitFor(() => expect(createEntry).toHaveBeenCalledTimes(6));
  const retryIds = createEntry.mock.calls.slice(2).map(([selection]) => selection.clientId);
  expect(retryIds.slice(0, 2)).toEqual(firstIds);
});

it("removes a checked offline photo from the queue once it is logged", async () => {
  usePhotoQueue.setState({
    photosByUser: { jo: [{ clientId: "queued-1", userId: "jo", date: DATE, mealType: "lunch", thumbnail: "B", createdAt: "2026-11-24T04:00:00.000Z", status: "ready" }] }
  });
  await startSession(PLATE_READING, "queued-1");
  savingDay();
  server();
  renderCheck();

  fireEvent.press(await screen.findByRole("button", { name: /^Add to lunch/ }));

  await waitFor(() => expect(usePhotoQueue.getState().photosByUser.jo).toEqual([]));
});

it("deletes the unlogged photo on the server when the person retakes it", async () => {
  await startSession();
  const api = server({ [`DELETE /photos/${PHOTO_ID}`]: () => ok({ discarded: true }) });
  const navigation = renderCheck();

  fireEvent.press(await screen.findByRole("button", { name: "Retake photo" }));

  expect(navigation.replace).toHaveBeenCalledWith("PhotoCapture", { mealType: "lunch", date: DATE });
  await waitFor(() => expect(api.to("DELETE", `/photos/${PHOTO_ID}`)).toHaveLength(1));
  expect(createEntry).not.toHaveBeenCalled();
});

it("still offers the meal when the cooking fats did not load", async () => {
  await startSession();
  fakeApi({ "GET /foods/cooking-fats": () => apiError(503, "NUTRITION_PROVIDER_UNAVAILABLE", "down") });
  renderCheck();

  expect(await screen.findByRole("button", { name: "Add to lunch · 536 kcal" })).toBeTruthy();
  expect(screen.queryByText("Cooked with oil or butter?")).toBeNull();
});
