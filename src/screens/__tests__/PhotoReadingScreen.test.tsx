import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import { PhotoReadingScreen } from "@/screens/PhotoReadingScreen";
import { PHOTO_QUEUE_LIMIT, usePhotoQueue } from "@/store/usePhotoQueue";
import { PhotoSource, usePhotoSession } from "@/store/usePhotoSession";
import { PLATE_READING, apiError, canonicalFood, fakeApi, ok } from "@/test-support/photoKit";

jest.mock("@/auth/authClient", () => ({
  authClient: { getCookie: jest.fn(), useSession: () => ({ data: { user: { id: "jo" } } }) }
}));

const DATE = "2026-11-24";
const CLIENT_ID = "eeeeeeee-0000-4000-8000-000000000001";
const photo: PhotoSource = { type: "photo", kind: "meal", image: "SU1BR0U=", thumbnail: "VEhVTUI=", previewUri: "data:image/jpeg;base64,SU1BR0U=", words: "chicken adobo" };
const settings = { mode: "own_key", provider: "openrouter", baseUrl: null, model: "m", keySaved: true, keyLast4: "abcd", photoRetention: "thumbnail", ready: true, connectionLabel: "OpenRouter, with your own key" };

function start(source: PhotoSource = photo) {
  usePhotoSession.getState().start({ clientId: CLIENT_ID, date: DATE, mealType: "lunch", source });
}

function renderReading() {
  const navigation = { navigate: jest.fn(), goBack: jest.fn(), replace: jest.fn() };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <QueryClientProvider client={client}>
      <PhotoReadingScreen navigation={navigation as never} route={{ key: "reading", name: "PhotoReading" } as never} />
    </QueryClientProvider>
  );
  return navigation;
}

beforeEach(() => {
  usePhotoSession.getState().clear();
  usePhotoQueue.setState({ photosByUser: {} });
});

it("sends the shrunk photo, the words and its clientId, then opens Check it", async () => {
  start();
  const api = fakeApi({ "GET /ai/settings": () => ok({ settings }), "POST /photos/read": () => ok({ reading: PLATE_READING }) });
  const navigation = renderReading();

  expect(screen.getByText("Reading your plate")).toBeTruthy();
  expect(screen.getByText("Photo shrunk, location removed")).toBeTruthy();
  expect(await screen.findByText("OpenRouter, with your own key")).toBeTruthy();
  expect(screen.getByText("Nothing is saved until you say so.")).toBeTruthy();

  await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("PhotoCheck"));
  expect(api.to("POST", "/photos/read").map((request) => request.body)).toEqual([
    { clientId: CLIENT_ID, kind: "meal", mealType: "lunch", image: "SU1BR0U=", thumbnail: "VEhVTUI=", words: "chicken adobo" }
  ]);
  expect(usePhotoSession.getState().session?.items.map((item) => item.name)).toEqual(["Chicken thigh", "White rice", "Broccoli"]);
});

it("opens Not sure when the AI is not sure", async () => {
  start();
  fakeApi({ "POST /photos/read": () => ok({ reading: { kind: "meal", photoId: null, status: "unsure", reason: "The photo is too dark.", items: [], cookingFat: "unknown" } }) });
  const navigation = renderReading();

  await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("PhotoUnsure"));
  expect(usePhotoSession.getState().session?.unsureReason).toBe("The photo is too dark.");
});

it("sends words without a photo to the words route", async () => {
  start({ type: "words", text: "rice and broccoli" });
  const api = fakeApi({ "POST /photos/words": () => ok({ reading: { ...PLATE_READING, photoId: null } }) });
  const navigation = renderReading();

  expect(screen.getByText("Reading your words")).toBeTruthy();
  expect(screen.queryByText("Photo shrunk, location removed")).toBeNull();
  await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("PhotoCheck"));
  expect(api.to("POST", "/photos/words")[0].body).toEqual({ mealType: "lunch", text: "rice and broccoli" });
});

it("opens the new label food on the portion screen, marked as a label", async () => {
  start({ ...photo, kind: "label", words: undefined });
  const label = canonicalFood("label-food", "Oat drink, barista", { calories: 59, protein: 1, carbohydrate: 6.6, fat: 3 }, { provider: "openbowl_label", basisUnit: "ml" });
  fakeApi({ "POST /photos/read": () => ok({ reading: { kind: "label", photoId: null, status: "ready", reason: null, food: label } }) });
  const navigation = renderReading();

  expect(screen.getByText("Reading the label")).toBeTruthy();
  await waitFor(() =>
    expect(navigation.replace).toHaveBeenCalledWith("FoodDetail", { mode: "add", date: DATE, mealType: "lunch", foodId: "label-food", capture: "label" })
  );
});

it("shows P9 when photo logging is off on the server", async () => {
  start();
  fakeApi({ "POST /photos/read": () => apiError(409, "AI_NOT_SET_UP", "Photo logging is off. Set up an AI model in AI for photos.") });
  const navigation = renderReading();

  await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("NoAi", { mealType: "lunch", date: DATE }));
});

it("says plainly when the provider fails, and search and quick add still work", async () => {
  start();
  let calls = 0;
  const api = fakeApi({
    "POST /photos/read": () => {
      calls += 1;
      return calls === 1 ? apiError(502, "AI_PROVIDER_FAILED", "Your AI model took too long to answer.") : ok({ reading: PLATE_READING });
    }
  });
  const navigation = renderReading();

  expect((await screen.findByRole("alert")).props.children).toBe("Your AI model took too long to answer.");
  fireEvent.press(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("PhotoCheck"));
  // The retry is the same read: the server answers a repeated clientId from what it stored.
  expect(api.to("POST", "/photos/read").map((request) => (request.body as { clientId: string }).clientId)).toEqual([CLIENT_ID, CLIENT_ID]);
});

it("offers search and quick add after a failure", async () => {
  start();
  fakeApi({ "POST /photos/read": () => apiError(429, "RATE_LIMITED", "That is a lot of photos in a minute. Wait a moment and try again.") });
  const navigation = renderReading();

  await screen.findByRole("alert");
  fireEvent.press(screen.getByRole("button", { name: "Search the food list" }));
  expect(navigation.replace).toHaveBeenCalledWith("FoodSearch", { mealType: "lunch", date: DATE });
  expect(usePhotoSession.getState().session).toBeUndefined();
});

it("keeps the photo on this phone when offline, and opens the waiting list", async () => {
  start();
  fakeApi({ "POST /photos/read": () => new TypeError("Network request failed") });
  const navigation = renderReading();

  await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("PhotoQueue", { mealType: "lunch", date: DATE }));
  expect(usePhotoQueue.getState().photosByUser.jo).toEqual([
    expect.objectContaining({ clientId: CLIENT_ID, mealType: "lunch", date: DATE, image: "SU1BR0U=", thumbnail: "VEhVTUI=", words: "chicken adobo", status: "waiting" })
  ]);
});

it("says so when the waiting list is full", async () => {
  usePhotoQueue.setState({
    photosByUser: {
      jo: Array.from({ length: PHOTO_QUEUE_LIMIT }, (_, index) => ({
        clientId: `queued-${index}`, userId: "jo", date: DATE, mealType: "lunch" as const, thumbnail: "T", createdAt: "2026-11-24T04:00:00.000Z", status: "waiting" as const
      }))
    }
  });
  start();
  fakeApi({ "POST /photos/read": () => new TypeError("Network request failed") });
  const navigation = renderReading();

  expect((await screen.findByRole("alert")).props.children).toBe("You're offline, and 5 photos are already waiting. Log this one with search or quick add.");
  expect(navigation.replace).not.toHaveBeenCalled();
  expect(usePhotoQueue.getState().photosByUser.jo).toHaveLength(PHOTO_QUEUE_LIMIT);
});

it("cancels the read and goes back", async () => {
  start();
  let aborted = false;
  fakeApi({ "POST /photos/read": () => new Promise(() => undefined) });
  const realFetch = global.fetch;
  global.fetch = jest.fn((input: RequestInfo | URL, init?: RequestInit) => {
    init?.signal?.addEventListener("abort", () => {
      aborted = true;
    });
    return realFetch(input, init);
  }) as typeof fetch;
  const navigation = renderReading();

  // The X on the photo and the link under the steps both cancel.
  const [, cancelLink] = await screen.findAllByRole("button", { name: "Cancel" });
  fireEvent.press(cancelLink);

  expect(navigation.goBack).toHaveBeenCalled();
  expect(aborted).toBe(true);
  expect(navigation.replace).not.toHaveBeenCalled();
});
