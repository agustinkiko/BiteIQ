import { ApiError } from "@/api/contracts";
import { apiRequest } from "@/api/client";
import { MealType } from "@/types/domain";

export type DiaryNutrient = {
  amount: string;
  unit: string;
};

export type DiarySourceSnapshot = {
  provider: string | null;
  externalId: string | null;
  datasetType: string | null;
  providerUpdatedAt: string | null;
  importedAt: string | null;
  verificationState: string | null;
  attribution: string | null;
  licenseCategory: string | null;
};

export type DiaryServingSnapshot = {
  id: string;
  name: string;
  quantity: string;
  unit: "serving" | "g" | "ml";
  gramWeight: string | null;
  milliliterVolume: string | null;
  isDefault: boolean;
  source: string;
  sourceServingId: string | null;
};

/** How a food got into the diary, when it was not typed into search. */
export type CaptureMethod = "photo" | "words" | "barcode" | "label";

type DiaryEntryCommon = {
  id: string;
  clientId: string;
  userId: string;
  mealType: MealType;
  foodNameSnapshot: string;
  brandSnapshot: string | null;
  sourceSnapshot: DiarySourceSnapshot;
  quantity: string;
  calorieSnapshot: string;
  nutrientSnapshot: Record<string, DiaryNutrient>;
  consumedAt: string;
  createdAt: string;
  updatedAt: string;
  /** Days cached before photo logging have neither field. */
  captureMethod?: CaptureMethod | null;
  photoId?: string | null;
  /** The assistant that made or last changed this entry. Days cached before phase 9 have none. */
  assistant?: { connectionId: string; name: string } | null;
};

/** A food from the database, with the serving and weight that were eaten. */
export type FoodDiaryEntry = DiaryEntryCommon & {
  /** Days cached before quick add existed have no `kind`. They are all foods. */
  kind?: "food";
  foodId: string | null;
  servingSnapshot: DiaryServingSnapshot;
  consumedGrams: string | null;
  consumedMilliliters: string | null;
};

/** A typed-in calorie estimate. It has no food, serving or weight. */
export type QuickAddDiaryEntry = DiaryEntryCommon & {
  kind: "quick_add";
  foodId: null;
  servingSnapshot: null;
  consumedGrams: null;
  consumedMilliliters: null;
};

/** A portion of a saved recipe, in grams. `recipeId` is null once the recipe is deleted. */
export type RecipeDiaryEntry = DiaryEntryCommon & {
  kind: "recipe";
  foodId: null;
  recipeId: string | null;
  servingSnapshot: null;
  consumedGrams: string;
  consumedMilliliters: null;
};

/** A share of a shared pot, in grams. A copied share has no `potId`: it was not taken from the pot. */
export type PotDiaryEntry = DiaryEntryCommon & {
  kind: "pot";
  foodId: null;
  potId: string | null;
  recipeId: string | null;
  servingSnapshot: null;
  consumedGrams: string;
  consumedMilliliters: null;
};

export type DiaryEntry = FoodDiaryEntry | QuickAddDiaryEntry | RecipeDiaryEntry | PotDiaryEntry;

export type DiaryDay = {
  localDate: string;
  entries: DiaryEntry[];
  summary: {
    calorieTotal: string;
    nutrientTotals: Record<string, DiaryNutrient>;
    goalSnapshot: Record<string, unknown>;
  };
};

export type DiaryEntryValues = {
  foodId: string;
  servingId: string;
  quantity: number | string;
  mealType: MealType;
  consumedAt: string;
};

export type CreateDiaryEntry = DiaryEntryValues & {
  clientId?: string;
  captureMethod?: CaptureMethod;
  /** The checked photo this food came from. The server keeps the photo once it is logged. */
  photoId?: string;
};

export type QuickAddValues = {
  name?: string;
  calories: number;
  proteinGrams?: number;
  carbohydrateGrams?: number;
  fatGrams?: number;
  mealType: MealType;
  consumedAt: string;
};

export type CreateQuickAdd = QuickAddValues & {
  clientId?: string;
};

/** A recipe portion or a pot share, always in grams. */
export type PortionValues = {
  grams: number;
  mealType: MealType;
  consumedAt: string;
};

export type CreateRecipePortion = PortionValues & { clientId?: string; recipeId: string };
export type CreatePotShare = PortionValues & { clientId: string; potId: string };

export type CopyDiary = {
  clientId: string;
  fromDate: string;
  /** Copy this meal only. Leave it out to copy the whole day. */
  mealType?: MealType;
  consumedAt: string;
};

/** The latest earlier day that has entries in a meal. */
export type PreviousMeal = {
  mealType: MealType;
  localDate: string;
  entryCount: number;
  calorieTotal: string;
  names: string[];
};

type DiaryResponse = { diary: DiaryDay };

export const diaryRepository = {
  async getDay(date: string, signal?: AbortSignal): Promise<DiaryDay> {
    const response = await apiRequest<DiaryResponse>(`/diary/${encodeURIComponent(date)}`, {
      signal
    });
    return response.diary;
  },

  async createEntry(date: string, input: CreateDiaryEntry): Promise<DiaryDay> {
    const response = await apiRequest<DiaryResponse>(
      `/diary/${encodeURIComponent(date)}/entries`,
      {
        method: "POST",
        body: JSON.stringify({
          clientId: input.clientId ?? createClientId(),
          foodId: input.foodId,
          servingId: input.servingId,
          quantity: input.quantity,
          mealType: input.mealType,
          consumedAt: input.consumedAt,
          ...(input.captureMethod ? { captureMethod: input.captureMethod } : {}),
          ...(input.photoId ? { photoId: input.photoId } : {})
        })
      }
    );
    return response.diary;
  },

  async updateEntry(entryId: string, input: DiaryEntryValues): Promise<DiaryDay | null> {
    try {
      const response = await apiRequest<DiaryResponse>(
        `/diary/entries/${encodeURIComponent(entryId)}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            foodId: input.foodId,
            servingId: input.servingId,
            quantity: input.quantity,
            mealType: input.mealType,
            consumedAt: input.consumedAt
          })
        }
      );
      return response.diary;
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
  },

  async createQuickAdd(date: string, input: CreateQuickAdd): Promise<DiaryDay> {
    const response = await apiRequest<DiaryResponse>(
      `/diary/${encodeURIComponent(date)}/quick-add`,
      {
        method: "POST",
        body: JSON.stringify({
          clientId: input.clientId ?? createClientId(),
          ...quickAddBody(input)
        })
      }
    );
    return response.diary;
  },

  async updateQuickAdd(entryId: string, input: QuickAddValues): Promise<DiaryDay | null> {
    try {
      const response = await apiRequest<DiaryResponse>(
        `/diary/quick-add/${encodeURIComponent(entryId)}`,
        { method: "PATCH", body: JSON.stringify(quickAddBody(input)) }
      );
      return response.diary;
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
  },

  async createRecipePortion(date: string, input: CreateRecipePortion): Promise<DiaryDay> {
    const response = await apiRequest<DiaryResponse>(
      `/diary/${encodeURIComponent(date)}/recipe-portions`,
      {
        method: "POST",
        body: JSON.stringify({
          clientId: input.clientId ?? createClientId(),
          recipeId: input.recipeId,
          grams: input.grams,
          mealType: input.mealType,
          consumedAt: input.consumedAt
        })
      }
    );
    return response.diary;
  },

  /** Takes grams from a pot. The server refuses more than is left. */
  async createPotShare(date: string, input: CreatePotShare): Promise<DiaryDay> {
    const response = await apiRequest<DiaryResponse>(
      `/diary/${encodeURIComponent(date)}/pot-shares`,
      {
        method: "POST",
        body: JSON.stringify({
          clientId: input.clientId,
          potId: input.potId,
          grams: input.grams,
          mealType: input.mealType,
          consumedAt: input.consumedAt
        })
      }
    );
    return response.diary;
  },

  /** Changes the grams or meal of a recipe portion or a pot share. */
  async updatePortion(entryId: string, input: PortionValues): Promise<DiaryDay | null> {
    try {
      const response = await apiRequest<DiaryResponse>(
        `/diary/portions/${encodeURIComponent(entryId)}`,
        {
          method: "PATCH",
          body: JSON.stringify({ grams: input.grams, mealType: input.mealType, consumedAt: input.consumedAt })
        }
      );
      return response.diary;
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
  },

  /** Copies a day, or one meal of it, onto `date`. The same `clientId` copies nothing twice. */
  async copyDay(date: string, input: CopyDiary): Promise<{ diary: DiaryDay; copied: number }> {
    return apiRequest<{ diary: DiaryDay; copied: number }>(
      `/diary/${encodeURIComponent(date)}/copy`,
      {
        method: "POST",
        body: JSON.stringify({
          clientId: input.clientId,
          fromDate: input.fromDate,
          ...(input.mealType ? { mealType: input.mealType } : {}),
          consumedAt: input.consumedAt
        })
      }
    );
  },

  async previousMeals(date: string, signal?: AbortSignal): Promise<PreviousMeal[]> {
    const response = await apiRequest<{ meals: PreviousMeal[] }>(
      `/diary/${encodeURIComponent(date)}/previous-meals`,
      { signal }
    );
    return response.meals;
  },

  async deleteEntry(entryId: string): Promise<DiaryDay | null> {
    try {
      const response = await apiRequest<DiaryResponse>(
        `/diary/entries/${encodeURIComponent(entryId)}`,
        { method: "DELETE" }
      );
      return response.diary;
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
  }
};

/** Only the fields the server accepts. A blank macro is left out, not sent as zero. */
function quickAddBody(input: QuickAddValues) {
  return {
    ...(input.name ? { name: input.name } : {}),
    calories: input.calories,
    ...(input.proteinGrams === undefined ? {} : { proteinGrams: input.proteinGrams }),
    ...(input.carbohydrateGrams === undefined ? {} : { carbohydrateGrams: input.carbohydrateGrams }),
    ...(input.fatGrams === undefined ? {} : { fatGrams: input.fatGrams }),
    mealType: input.mealType,
    consumedAt: input.consumedAt
  };
}

export function createClientId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }

  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (character) => {
    const random = Math.floor(Math.random() * 16);
    const value = character === "x" ? random : (random & 0x3) | 0x8;
    return value.toString(16);
  });
}

function isNotFound(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404;
}
