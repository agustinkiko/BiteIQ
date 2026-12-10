import { apiRequest } from "@/api/client";
import {
  CanonicalFood,
  CanonicalPortion,
  FoodPortion,
  mapCanonicalFood,
  mapPortion
} from "@/repositories/foodRepository";
import { DatabaseFood, MealType } from "@/types/domain";

export type AiMode = "off" | "server_model" | "own_key";
export type AiProvider = "openrouter" | "anthropic" | "openai" | "openai_compatible";
export type PhotoRetention = "thumbnail" | "30_days" | "forever";

/** The person's AI settings as the server shows them. The API key itself never comes back. */
export type AiSettings = {
  mode: AiMode;
  provider: AiProvider | null;
  baseUrl: string | null;
  model: string | null;
  keySaved: boolean;
  keyLast4: string | null;
  photoRetention: PhotoRetention;
  /** True when a photo can be read now. */
  ready: boolean;
  /** "OpenRouter, with your own key". */
  connectionLabel: string | null;
};

export type SaveAiSettings =
  | { mode: "off"; photoRetention: PhotoRetention }
  | { mode: "server_model"; baseUrl: string; model: string; photoRetention: PhotoRetention }
  | {
      mode: "own_key";
      provider: AiProvider;
      baseUrl?: string;
      model: string;
      /** Leave it out to keep the saved key. */
      apiKey?: string;
      photoRetention: PhotoRetention;
    };

export type AiTestResult = { seconds: number; found: number; matched: number; allUsda: boolean };

/** One food the AI named, with the database food it was matched to. */
export type PhotoItem = {
  name: string;
  grams: number;
  lowGrams: number;
  highGrams: number;
  confidence: number | null;
  /** The matched food at the guessed grams. Null when the food database has no match. */
  match: FoodPortion | null;
  /** Up to three foods to choose from when fixing the item, the match first. */
  alternatives: DatabaseFood[];
};

export type MealReading = {
  kind: "meal";
  /** Null when nothing was kept: an unsure reading, or words with no photo. */
  photoId: string | null;
  status: "ready" | "unsure";
  reason: string | null;
  items: PhotoItem[];
  cookingFat: "likely" | "unlikely" | "unknown";
};

export type LabelReading = {
  kind: "label";
  photoId: string | null;
  status: "ready" | "unsure";
  reason: string | null;
  food: DatabaseFood | null;
};

export type PhotoReading = MealReading | LabelReading;

export type ReadPhotoInput = {
  clientId: string;
  kind: "meal" | "label";
  mealType: MealType;
  /** Base64 JPEG, shrunk on this device. */
  image: string;
  thumbnail: string;
  words?: string;
};

export type UsualPortion = { foodId: string; foodName: string; grams: number };

type CanonicalPhotoItem = Omit<PhotoItem, "match" | "alternatives"> & {
  match: CanonicalPortion | null;
  alternatives: CanonicalFood[];
};

type CanonicalReading =
  | (Omit<MealReading, "items"> & { items: CanonicalPhotoItem[] })
  | (Omit<LabelReading, "food"> & { food: CanonicalFood | null });

/** Query keys under "ai" and the user id, so sign-out clears them. */
export const aiKeys = {
  settings: (userId: string | undefined) => ["ai", userId, "settings"] as const,
  thumbnail: (userId: string | undefined, photoId: string) => ["ai", userId, "thumbnail", photoId] as const
};

export const aiRepository = {
  async getSettings(signal?: AbortSignal): Promise<AiSettings> {
    const response = await apiRequest<{ settings: AiSettings }>("/ai/settings", { signal });
    return response.settings;
  },

  async saveSettings(input: SaveAiSettings): Promise<AiSettings> {
    const response = await apiRequest<{ settings: AiSettings }>("/ai/settings", {
      method: "PUT",
      body: JSON.stringify(input)
    });
    return response.settings;
  },

  /** Reads the sample plate that ships with the server, with the saved settings. */
  async test(): Promise<AiTestResult> {
    const response = await apiRequest<{ test: AiTestResult }>("/ai/test", { method: "POST" });
    return response.test;
  },

  async readPhoto(input: ReadPhotoInput, signal?: AbortSignal): Promise<PhotoReading> {
    const response = await apiRequest<{ reading: CanonicalReading }>("/photos/read", {
      method: "POST",
      body: JSON.stringify({
        clientId: input.clientId,
        kind: input.kind,
        mealType: input.mealType,
        image: input.image,
        thumbnail: input.thumbnail,
        ...(input.words?.trim() ? { words: input.words.trim() } : {})
      }),
      signal
    });
    return mapReading(response.reading);
  },

  async readWords(input: { mealType: MealType; text: string }, signal?: AbortSignal): Promise<PhotoReading> {
    const response = await apiRequest<{ reading: CanonicalReading }>("/photos/words", {
      method: "POST",
      body: JSON.stringify({ mealType: input.mealType, text: input.text.trim() }),
      signal
    });
    return mapReading(response.reading);
  },

  /** A data URL of the small photo the server keeps for a logged meal. */
  async thumbnail(photoId: string, signal?: AbortSignal): Promise<string> {
    const response = await apiRequest<{ thumbnail: string }>(
      `/photos/${encodeURIComponent(photoId)}/thumbnail`,
      { signal }
    );
    return response.thumbnail;
  },

  /** Deletes a photo that was read but never logged. A logged photo stays. */
  async discardPhoto(photoId: string): Promise<boolean> {
    const response = await apiRequest<{ discarded: boolean }>(`/photos/${encodeURIComponent(photoId)}`, {
      method: "DELETE"
    });
    return response.discarded;
  },

  /** Remembers how much of a food this person usually has. The next photo starts from it. */
  async saveUsualPortion(input: { foodId: string; grams: number }): Promise<UsualPortion> {
    const response = await apiRequest<{ usualPortion: UsualPortion }>("/ai/usual-portions", {
      method: "PUT",
      body: JSON.stringify({ foodId: input.foodId, grams: input.grams })
    });
    return response.usualPortion;
  }
};

function mapReading(reading: CanonicalReading): PhotoReading {
  if (reading.kind === "label") {
    return { ...reading, food: reading.food ? mapCanonicalFood(reading.food) : null };
  }
  return {
    ...reading,
    items: reading.items.map((item) => ({
      ...item,
      match: item.match ? mapPortion(item.match) : null,
      alternatives: item.alternatives.map(mapCanonicalFood)
    }))
  };
}
