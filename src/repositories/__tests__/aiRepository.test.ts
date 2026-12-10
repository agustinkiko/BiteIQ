import { ApiError } from "@/api/contracts";
import { aiRepository } from "@/repositories/aiRepository";
import { diaryRepository } from "@/repositories/diaryRepository";
import { foodRepository } from "@/repositories/foodRepository";
import { PLATE_READING, RICE, apiError, canonicalFood, fakeApi, ok } from "@/test-support/photoKit";

jest.mock("@/auth/authClient", () => ({ authClient: { getCookie: jest.fn() } }));

const settings = {
  mode: "own_key",
  provider: "openrouter",
  baseUrl: null,
  model: "vision-model",
  keySaved: true,
  keyLast4: "abcd",
  photoRetention: "thumbnail",
  ready: true,
  connectionLabel: "OpenRouter, with your own key"
};

it("sends AI settings as given and keeps the saved key when none is typed", async () => {
  const api = fakeApi({ "PUT /ai/settings": () => ok({ settings }) });

  await aiRepository.saveSettings({ mode: "own_key", provider: "openrouter", model: "vision-model", photoRetention: "thumbnail" });

  expect(api.sent).toEqual([
    { method: "PUT", path: "/ai/settings", body: { mode: "own_key", provider: "openrouter", model: "vision-model", photoRetention: "thumbnail" } }
  ]);
});

it("sends a photo read with its clientId, and words only when there are some", async () => {
  const api = fakeApi({ "POST /photos/read": () => ok({ reading: PLATE_READING }) });

  const reading = await aiRepository.readPhoto({
    clientId: "cccccccc-0000-4000-8000-000000000001",
    kind: "meal",
    mealType: "lunch",
    image: "SU1BR0U=",
    thumbnail: "VEhVTUI=",
    words: "  chicken adobo  "
  });
  await aiRepository.readPhoto({ clientId: "cccccccc-0000-4000-8000-000000000002", kind: "label", mealType: "snack", image: "SU1BR0U=", thumbnail: "VEhVTUI=", words: " " });

  expect(api.sent[0].body).toEqual({
    clientId: "cccccccc-0000-4000-8000-000000000001",
    kind: "meal",
    mealType: "lunch",
    image: "SU1BR0U=",
    thumbnail: "VEhVTUI=",
    words: "chicken adobo"
  });
  expect(api.sent[1].body).not.toHaveProperty("words");
  expect(reading.kind).toBe("meal");
  if (reading.kind !== "meal") return;
  // Rice at 180 g: 1.8 of the 100 g serving, 234 kcal.
  expect(reading.items[1].match).toMatchObject({ servingId: `${RICE.id}-100g`, quantity: 1.8, calories: 234, grams: 180 });
  expect(reading.items[1].match?.food.per100g.calories).toBe(130);
  expect(reading.items[0].alternatives.map((food) => food.name)).toEqual(["Chicken thigh, grilled", "Chicken breast, grilled"]);
});

it("turns a server without AI into AI_NOT_SET_UP", async () => {
  fakeApi({ "POST /photos/words": () => apiError(409, "AI_NOT_SET_UP", "Photo logging is off. Set up an AI model in AI for photos.") });

  const failure = await aiRepository.readWords({ mealType: "dinner", text: "rice" }).catch((error: unknown) => error);

  expect(failure).toBeInstanceOf(ApiError);
  expect(failure).toMatchObject({ code: "AI_NOT_SET_UP", status: 409, message: "Photo logging is off. Set up an AI model in AI for photos." });
});

it("reads thumbnails, discards a photo and saves a usual portion on their routes", async () => {
  const api = fakeApi({
    "GET /photos/p1/thumbnail": () => ok({ thumbnail: "data:image/jpeg;base64,VEhVTUI=" }),
    "DELETE /photos/p1": () => ok({ discarded: true }),
    "PUT /ai/usual-portions": () => ok({ usualPortion: { foodId: RICE.id, foodName: RICE.name, grams: 180 } })
  });

  expect(await aiRepository.thumbnail("p1")).toBe("data:image/jpeg;base64,VEhVTUI=");
  expect(await aiRepository.discardPhoto("p1")).toBe(true);
  expect(await aiRepository.saveUsualPortion({ foodId: RICE.id, grams: 180 })).toEqual({ foodId: RICE.id, foodName: RICE.name, grams: 180 });
  expect(api.to("PUT", "/ai/usual-portions")[0].body).toEqual({ foodId: RICE.id, grams: 180 });
});

it("looks a barcode up and maps the per 100 ml food", async () => {
  const drink = canonicalFood("drink", "Oat drink, barista", { calories: 59, protein: 1, carbohydrate: 6.6, fat: 3 }, { provider: "openfoodfacts", basisUnit: "ml" });
  const api = fakeApi({ "GET /foods/barcode/7394376616228": () => ok({ food: drink }) });

  const food = await foodRepository.barcode("7394376616228");

  expect(api.sent).toEqual([{ method: "GET", path: "/foods/barcode/7394376616228", body: undefined }]);
  expect(food).toMatchObject({ name: "Oat drink, barista", source: "openfoodfacts", nutritionBasisUnit: "ml" });
});

it("sends the capture method and the photo with a diary entry, and leaves them out otherwise", async () => {
  const day = { localDate: "2026-11-24", entries: [], summary: { calorieTotal: "0", nutrientTotals: {}, goalSnapshot: {} } };
  const api = fakeApi({ "POST /diary/2026-11-24/entries": () => ok({ diary: day }) });
  const values = { foodId: RICE.id, servingId: "s", quantity: 1.8, mealType: "lunch" as const, consumedAt: "2026-11-24T04:00:00.000Z" };

  await diaryRepository.createEntry("2026-11-24", { ...values, clientId: "c1", captureMethod: "photo", photoId: "p1" });
  await diaryRepository.createEntry("2026-11-24", { ...values, clientId: "c2" });

  expect(api.sent[0].body).toEqual({ clientId: "c1", ...values, captureMethod: "photo", photoId: "p1" });
  expect(api.sent[1].body).toEqual({ clientId: "c2", ...values });
});
