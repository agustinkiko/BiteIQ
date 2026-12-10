import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { ReactElement } from "react";

import { MealReading, aiRepository } from "@/repositories/aiRepository";
import { NoAiScreen } from "@/screens/NoAiScreen";
import { PhotoCaptureScreen } from "@/screens/PhotoCaptureScreen";
import { PhotoFixScreen } from "@/screens/PhotoFixScreen";
import { PhotoQueueScreen } from "@/screens/PhotoQueueScreen";
import { PhotoUnsureScreen } from "@/screens/PhotoUnsureScreen";
import { PhotoWordsScreen } from "@/screens/PhotoWordsScreen";
import { pickPhoto, preparePhoto } from "@/services/photoPrep";
import { usePhotoQueue } from "@/store/usePhotoQueue";
import { usePhotoSession } from "@/store/usePhotoSession";
import { CHICKEN, CHICKEN_BREAST, PLATE_READING, RICE, fakeApi, ok } from "@/test-support/photoKit";

jest.mock("@/auth/authClient", () => ({
  authClient: { getCookie: jest.fn(), useSession: () => ({ data: { user: { id: "jo" } } }) }
}));
jest.mock("@/services/photoPrep", () => ({
  ...jest.requireActual("@/services/photoPrep"),
  pickPhoto: jest.fn(),
  preparePhoto: jest.fn()
}));

const DATE = "2026-11-24";

function renderScreen(element: (navigation: Navigation) => ReactElement) {
  const navigation: Navigation = { navigate: jest.fn(), goBack: jest.fn(), replace: jest.fn() };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(<QueryClientProvider client={client}>{element(navigation)}</QueryClientProvider>);
  return navigation;
}

type Navigation = { navigate: jest.Mock; goBack: jest.Mock; replace: jest.Mock };

function route<T>(name: string, params?: T) {
  return { key: name, name, params } as never;
}

async function plateSession() {
  fakeApi({ "POST /photos/read": () => ok({ reading: PLATE_READING }) });
  const reading = (await aiRepository.readPhoto({ clientId: "c", kind: "meal", mealType: "lunch", image: "A", thumbnail: "B" })) as MealReading;
  usePhotoSession.getState().start({
    clientId: "ffffffff-0000-4000-8000-000000000001",
    date: DATE,
    mealType: "lunch",
    source: { type: "photo", kind: "meal", image: "A", thumbnail: "B", previewUri: "data:image/jpeg;base64,B" }
  });
  usePhotoSession.getState().setReading(reading);
}

beforeEach(() => {
  jest.clearAllMocks();
  usePhotoSession.getState().clear();
  usePhotoQueue.setState({ photosByUser: {} });
  fakeApi({});
});

describe("Camera (P2)", () => {
  it("shrinks the photo, keeps the words and the meal, then reads it", async () => {
    jest.mocked(pickPhoto).mockResolvedValue("blob:plate");
    jest.mocked(preparePhoto).mockResolvedValue({ image: "SMALL", thumbnail: "THUMB", previewUri: "data:image/jpeg;base64,SMALL" });
    const navigation = renderScreen((nav) => <PhotoCaptureScreen navigation={nav as never} route={route("PhotoCapture", { mealType: "breakfast", date: DATE })} />);

    fireEvent.press(screen.getByRole("button", { name: "Meal: Breakfast" }));
    fireEvent.press(screen.getByRole("button", { name: "Lunch" }));
    fireEvent.press(screen.getByRole("button", { name: "Add words" }));
    fireEvent.changeText(screen.getByLabelText("Words about the meal"), "chicken adobo, one cup rice");
    fireEvent.press(screen.getByRole("button", { name: "Take a photo" }));

    await waitFor(() => expect(navigation.navigate).toHaveBeenCalledWith("PhotoReading"));
    expect(pickPhoto).toHaveBeenCalledWith("camera");
    expect(preparePhoto).toHaveBeenCalledWith("blob:plate");
    expect(usePhotoSession.getState().session).toMatchObject({
      date: DATE,
      mealType: "lunch",
      source: { type: "photo", kind: "meal", image: "SMALL", thumbnail: "THUMB", words: "chicken adobo, one cup rice" }
    });
  });

  it("reads a label photo as a label, from the library too", async () => {
    jest.mocked(pickPhoto).mockResolvedValue("blob:label");
    jest.mocked(preparePhoto).mockResolvedValue({ image: "L", thumbnail: "T", previewUri: "data:image/jpeg;base64,L" });
    const navigation = renderScreen((nav) => <PhotoCaptureScreen navigation={nav as never} route={route("PhotoCapture", { mealType: "snack", date: DATE })} />);

    fireEvent.press(screen.getByRole("button", { name: "Label" }));
    expect(screen.queryByRole("button", { name: "Add words" })).toBeNull();
    fireEvent.press(screen.getByRole("button", { name: "Choose a photo" }));

    await waitFor(() => expect(navigation.navigate).toHaveBeenCalledWith("PhotoReading"));
    expect(pickPhoto).toHaveBeenCalledWith("library");
    expect(usePhotoSession.getState().session?.source).toMatchObject({ type: "photo", kind: "label" });
  });

  it("does nothing when the person cancels, and says why a photo did not open", async () => {
    jest.mocked(pickPhoto).mockResolvedValueOnce(null).mockResolvedValueOnce("file:native");
    jest.mocked(preparePhoto).mockRejectedValue(new Error("This version of the app cannot shrink photos yet."));
    const navigation = renderScreen((nav) => <PhotoCaptureScreen navigation={nav as never} route={route("PhotoCapture", { mealType: "lunch", date: DATE })} />);

    fireEvent.press(screen.getByRole("button", { name: "Take a photo" }));
    await waitFor(() => expect(pickPhoto).toHaveBeenCalledTimes(1));
    expect(preparePhoto).not.toHaveBeenCalled();

    fireEvent.press(screen.getByRole("button", { name: "Take a photo" }));
    expect((await screen.findByRole("alert")).props.children).toBe("This version of the app cannot shrink photos yet.");
    expect(navigation.navigate).not.toHaveBeenCalled();
    expect(usePhotoSession.getState().session).toBeUndefined();
  });

  it("switches to the barcode and words screens for the same meal", () => {
    const navigation = renderScreen((nav) => <PhotoCaptureScreen navigation={nav as never} route={route("PhotoCapture", { mealType: "dinner", date: DATE })} />);

    fireEvent.press(screen.getByRole("button", { name: "Barcode" }));
    expect(navigation.replace).toHaveBeenCalledWith("Barcode", { mealType: "dinner", date: DATE });
    fireEvent.press(screen.getByRole("button", { name: "Type" }));
    expect(navigation.replace).toHaveBeenCalledWith("PhotoWords", { mealType: "dinner", date: DATE });
    expect(screen.queryByRole("button", { name: "Voice" })).toBeNull();
  });
});

describe("Fix an item (P5)", () => {
  it("picks another food and a typed weight, and marks the amount as the person's own", async () => {
    await plateSession();
    const chicken = usePhotoSession.getState().session!.items[0];
    const navigation = renderScreen((nav) => <PhotoFixScreen navigation={nav as never} route={route("PhotoFix", { itemKey: chicken.key })} />);

    expect(screen.getByText("AI guess: 120 to 180 g")).toBeTruthy();
    expect(screen.getByRole("radio", { name: CHICKEN.name }).props.accessibilityState).toMatchObject({ checked: true });
    fireEvent.press(screen.getByRole("radio", { name: CHICKEN_BREAST.name }));
    fireEvent.press(screen.getByRole("button", { name: "I weighed it. Type the grams." }));
    fireEvent.changeText(screen.getByLabelText("Grams"), "142");
    // 142 g of chicken breast at 165 kcal per 100 g.
    expect(screen.getByText("234 kcal")).toBeTruthy();
    fireEvent.press(screen.getByRole("button", { name: "Update" }));

    expect(navigation.goBack).toHaveBeenCalled();
    expect(usePhotoSession.getState().session!.items[0]).toMatchObject({ grams: 142, fixed: true, aiGrams: 150 });
    expect(usePhotoSession.getState().session!.items[0].food?.id).toBe(CHICKEN_BREAST.id);
  });

  it("refuses a weight that is not a number", async () => {
    await plateSession();
    const rice = usePhotoSession.getState().session!.items[1];
    renderScreen((nav) => <PhotoFixScreen navigation={nav as never} route={route("PhotoFix", { itemKey: rice.key })} />);

    fireEvent.press(screen.getByRole("button", { name: "I weighed it. Type the grams." }));
    fireEvent.changeText(screen.getByLabelText("Grams"), "lots");
    fireEvent.press(screen.getByRole("button", { name: "Update" }));

    expect((await screen.findByRole("alert")).props.children).toBe("Enter the grams, as a number from 1 to 5,000.");
    expect(usePhotoSession.getState().session!.items[1].grams).toBe(180);
  });

  it("adds something the AI missed from a search", async () => {
    await plateSession();
    const api = fakeApi({ "GET /foods/search?q=rice&limit=40": () => ok({ foods: [RICE], warnings: [] }) });
    const navigation = renderScreen((nav) => <PhotoFixScreen navigation={nav as never} route={route("PhotoFix")} />);

    fireEvent.changeText(screen.getByLabelText("Search foods"), "rice");
    fireEvent.press(await screen.findByRole("radio", { name: RICE.name }));
    fireEvent.press(screen.getByRole("button", { name: "150 g" }));
    fireEvent.press(screen.getByRole("button", { name: "Add it" }));

    expect(navigation.goBack).toHaveBeenCalled();
    expect(api.to("GET", "/foods/search?q=rice&limit=40")).toHaveLength(1);
    const items = usePhotoSession.getState().session!.items;
    expect(items).toHaveLength(4);
    expect(items[3]).toMatchObject({ name: RICE.name, grams: 150, fixed: true });
  });

  it("removes an item", async () => {
    await plateSession();
    const broccoli = usePhotoSession.getState().session!.items[2];
    renderScreen((nav) => <PhotoFixScreen navigation={nav as never} route={route("PhotoFix", { itemKey: broccoli.key })} />);

    fireEvent.press(screen.getByRole("button", { name: "Remove this item" }));

    expect(usePhotoSession.getState().session!.items.map((item) => item.name)).toEqual(["Chicken thigh", "White rice"]);
  });
});

describe("Not sure (P7) and words", () => {
  it("offers words, a retake, search and quick add, and keeps nothing", async () => {
    usePhotoSession.getState().start({ clientId: "c", date: DATE, mealType: "dinner", source: { type: "photo", kind: "meal", image: "A", thumbnail: "B", previewUri: "data:,", words: "stew" } });
    const navigation = renderScreen((nav) => <PhotoUnsureScreen navigation={nav as never} route={route("PhotoUnsure")} />);

    expect(screen.getByText("I can't tell what this is")).toBeTruthy();
    expect(screen.getByText("Your photo was not saved.")).toBeTruthy();
    fireEvent.press(screen.getByRole("button", { name: "Tell me in words" }));
    expect(navigation.replace).toHaveBeenCalledWith("PhotoWords", { mealType: "dinner", date: DATE, text: "stew" });
    expect(usePhotoSession.getState().session).toBeUndefined();
  });

  it("reads typed words for the meal", () => {
    const navigation = renderScreen((nav) => <PhotoWordsScreen navigation={nav as never} route={route("PhotoWords", { mealType: "dinner", date: DATE })} />);

    fireEvent.press(screen.getByRole("button", { name: "Read it for dinner" }));
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(navigation.navigate).not.toHaveBeenCalled();

    fireEvent.changeText(screen.getByLabelText("What did you eat?"), " beef stew, about two cups ");
    fireEvent.press(screen.getByRole("button", { name: "Read it for dinner" }));

    expect(navigation.navigate).toHaveBeenCalledWith("PhotoReading");
    expect(usePhotoSession.getState().session).toMatchObject({ mealType: "dinner", date: DATE, source: { type: "words", text: "beef stew, about two cups" } });
  });
});

describe("No AI (P9)", () => {
  it("links to AI for photos and to everything that works without AI", () => {
    const navigation = renderScreen((nav) => <NoAiScreen navigation={nav as never} route={route("NoAi", { mealType: "lunch", date: DATE })} />);

    expect(screen.getByText("Add to lunch")).toBeTruthy();
    expect(screen.queryByText(/Not the admin/)).toBeNull();
    fireEvent.press(screen.getByRole("button", { name: "Set up AI" }));
    expect(navigation.navigate).toHaveBeenCalledWith("AiSettings");
    fireEvent.press(screen.getByRole("button", { name: "Barcode" }));
    expect(navigation.replace).toHaveBeenCalledWith("Barcode", { mealType: "lunch", date: DATE });
    fireEvent.press(screen.getByRole("button", { name: "Quick add" }));
    expect(navigation.replace).toHaveBeenCalledWith("QuickAdd", { mealType: "lunch", date: DATE });
    fireEvent.press(screen.getByRole("button", { name: "Search" }));
    expect(navigation.replace).toHaveBeenCalledWith("FoodSearch", { mealType: "lunch", date: DATE });
  });
});

describe("No AI, then set up (P9)", () => {
  it("moves on to the camera once AI is ready", async () => {
    fakeApi({ "GET /ai/settings": () => ok({ settings: { mode: "own_key", provider: "openrouter", baseUrl: null, model: "m", keySaved: true, keyLast4: "abcd", photoRetention: "thumbnail", ready: true, connectionLabel: "OpenRouter" } }) });
    let focused = false;
    const addListener = jest.fn((_event: string, _listener: () => void) => () => {});
    const navigation = renderScreen((nav) => (
      <NoAiScreen navigation={{ ...nav, isFocused: () => focused, addListener } as never} route={route("NoAi", { mealType: "dinner", date: DATE })} />
    ));

    // Still under M2 while the settings save: stay put until Back.
    await waitFor(() => expect(addListener).toHaveBeenCalledWith("focus", expect.any(Function)));
    expect(navigation.replace).not.toHaveBeenCalled();
    focused = true;
    addListener.mock.calls[0]![1]();
    expect(navigation.replace).toHaveBeenCalledWith("PhotoCapture", { mealType: "dinner", date: DATE });
  });
});

describe("Offline photos (P8)", () => {
  it("lists waiting photos honestly and opens a read one to check", async () => {
    fakeApi({ "POST /photos/read": () => ok({ reading: PLATE_READING }) });
    const reading = (await aiRepository.readPhoto({ clientId: "c", kind: "meal", mealType: "lunch", image: "A", thumbnail: "B" })) as MealReading;
    usePhotoQueue.setState({
      photosByUser: {
        jo: [
          { clientId: "q-1", userId: "jo", date: DATE, mealType: "lunch", image: "IMG", thumbnail: "T1", createdAt: "2026-11-24T04:41:00.000Z", status: "waiting" },
          { clientId: "q-2", userId: "jo", date: DATE, mealType: "snack", thumbnail: "T2", createdAt: "2026-11-24T07:10:00.000Z", status: "ready", reading }
        ]
      }
    });
    const navigation = renderScreen((nav) => <PhotoQueueScreen navigation={nav as never} route={route("PhotoQueue", { mealType: "lunch", date: DATE })} />);

    expect(screen.getByText("You're offline")).toBeTruthy();
    expect(screen.getByText("Waiting · 2 photos")).toBeTruthy();
    expect(screen.getByText("Will be read when online")).toBeTruthy();
    fireEvent.press(screen.getByText("Read. Tap to check it"));

    expect(navigation.navigate).toHaveBeenCalledWith("PhotoCheck");
    expect(usePhotoSession.getState().session).toMatchObject({ queuedClientId: "q-2", mealType: "snack", photoId: PLATE_READING.photoId });
    expect(usePhotoSession.getState().session?.items).toHaveLength(3);
  });
});
