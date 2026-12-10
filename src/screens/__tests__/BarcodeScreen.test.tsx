import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import { BarcodeScreen } from "@/screens/BarcodeScreen";
import { apiError, canonicalFood, fakeApi, ok } from "@/test-support/photoKit";

jest.mock("@/auth/authClient", () => ({
  authClient: { getCookie: jest.fn(), useSession: () => ({ data: { user: { id: "jo" } } }) }
}));

const DATE = "2026-11-24";
const drink = canonicalFood("oat-drink", "Oat drink, barista", { calories: 59, protein: 1, carbohydrate: 6.6, fat: 3 }, { provider: "openfoodfacts", basisUnit: "ml" });
const ready = { mode: "own_key", provider: "openrouter", baseUrl: null, model: "m", keySaved: true, keyLast4: "abcd", photoRetention: "thumbnail", ready: true, connectionLabel: "x" };

function renderBarcode() {
  const navigation = { navigate: jest.fn(), goBack: jest.fn(), replace: jest.fn() };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <QueryClientProvider client={client}>
      <BarcodeScreen navigation={navigation as never} route={{ key: "barcode", name: "Barcode", params: { mealType: "snack", date: DATE } } as never} />
    </QueryClientProvider>
  );
  return navigation;
}

it("says this browser cannot read barcodes, and looks up typed numbers", async () => {
  const api = fakeApi({ "GET /ai/settings": () => ok({ settings: ready }), "GET /foods/barcode/7394376616228": () => ok({ food: drink }) });
  const navigation = renderBarcode();

  expect(screen.getByText("This browser cannot read barcodes from the camera. Type the numbers under the barcode.")).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText("Barcode number"), "7 394376 616228");
  fireEvent.press(screen.getByRole("button", { name: "Look it up" }));

  await waitFor(() =>
    expect(navigation.replace).toHaveBeenCalledWith("FoodDetail", { mode: "add", date: DATE, mealType: "snack", foodId: "oat-drink", capture: "barcode" })
  );
  expect(api.to("GET", "/foods/barcode/7394376616228")).toHaveLength(1);
  expect(await screen.findByRole("button", { name: "Look it up" })).toBeTruthy();
});

it("does not send a number that is not a barcode", async () => {
  const api = fakeApi({ "GET /ai/settings": () => ok({ settings: ready }) });
  renderBarcode();

  fireEvent.changeText(screen.getByLabelText("Barcode number"), "12345");
  fireEvent.press(screen.getByRole("button", { name: "Look it up" }));

  expect((await screen.findByRole("alert")).props.children).toBe("A barcode is 8 to 14 digits. Type every number under the bars.");
  expect(api.sent.filter((request) => request.path.startsWith("/foods/barcode"))).toEqual([]);
});

it("offers the label, search and quick add when Open Food Facts does not know the code", async () => {
  fakeApi({
    "GET /ai/settings": () => ok({ settings: ready }),
    "GET /foods/barcode/4800000000000": () => apiError(404, "BARCODE_NOT_FOUND", "Open Food Facts does not know this barcode.")
  });
  const navigation = renderBarcode();

  fireEvent.changeText(screen.getByLabelText("Barcode number"), "4800000000000");
  fireEvent.press(screen.getByRole("button", { name: "Look it up" }));

  expect((await screen.findByRole("alert")).props.children).toBe("Open Food Facts does not know this barcode.");
  fireEvent.press(await screen.findByRole("button", { name: "Scan the label" }));
  expect(navigation.replace).toHaveBeenCalledWith("PhotoCapture", { mealType: "snack", date: DATE, mode: "label" });
  fireEvent.press(screen.getByRole("button", { name: "Quick add calories" }));
  expect(navigation.replace).toHaveBeenCalledWith("QuickAdd", { mealType: "snack", date: DATE });
});

it("does not offer the label without AI", async () => {
  fakeApi({
    "GET /ai/settings": () => ok({ settings: { ...ready, mode: "off", ready: false } }),
    "GET /foods/barcode/4800000000000": () => apiError(404, "BARCODE_NOT_FOUND", "Open Food Facts does not know this barcode.")
  });
  renderBarcode();

  fireEvent.changeText(screen.getByLabelText("Barcode number"), "4800000000000");
  fireEvent.press(screen.getByRole("button", { name: "Look it up" }));

  await screen.findByRole("alert");
  expect(screen.queryByRole("button", { name: "Scan the label" })).toBeNull();
  expect(screen.getByRole("button", { name: "Search the food list" })).toBeTruthy();
});
