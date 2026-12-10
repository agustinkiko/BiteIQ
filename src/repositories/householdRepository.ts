import { apiRequest } from "@/api/client";
import { ApiError } from "@/api/contracts";
import { DiaryNutrient } from "@/repositories/diaryRepository";

export type KitchenRole = "owner" | "member";

export type KitchenMember = {
  userId: string;
  name: string;
  role: KitchenRole;
  joinedAt: string;
  isYou: boolean;
};

/** A kitchen shares recipes and pots. Diaries, goals and weight stay private. */
export type Household = {
  id: string;
  name: string;
  role: KitchenRole;
  members: KitchenMember[];
  recipeCount: number;
  openPotCount: number;
};

export type InvitePreview = {
  kitchenName: string;
  inviterName: string;
  memberCount: number;
  recipeCount: number;
  expiresAt: string;
};

export type Person = { userId: string; name: string; isYou: boolean };

export type Recipe = {
  id: string;
  name: string;
  author: Person;
  /** The author is in a kitchen, so everyone there can use it. */
  shared: boolean;
  servings: string;
  totalGrams: string;
  calorieTotal: string;
  nutrientTotals: Record<string, DiaryNutrient>;
  ingredientCount: number;
  createdAt: string;
};

export type RecipeIngredient = {
  id: string;
  foodId: string | null;
  name: string;
  brand: string | null;
  servingName: string;
  quantity: string;
  consumedGrams: string | null;
  consumedMilliliters: string | null;
  calories: string;
};

export type RecipeDetail = Recipe & { ingredients: RecipeIngredient[] };

export type NewRecipe = {
  clientId: string;
  name: string;
  servings: number;
  totalGrams: number;
  ingredients: { foodId: string; servingId: string; quantity: number }[];
};

/** One person's grams from a pot. Never their calories. */
export type PotShare = Person & { grams: string };

export type Pot = {
  id: string;
  recipeId: string | null;
  name: string;
  cook: Person;
  cookedAt: string;
  servings: string;
  cookedGrams: string;
  calorieTotal: string;
  nutrientTotals: Record<string, DiaryNutrient>;
  takenGrams: string;
  leftGrams: string;
  shares: PotShare[];
  dismissed: boolean;
  suggestedGrams: string;
  open: boolean;
};

export const householdRepository = {
  async get(signal?: AbortSignal): Promise<Household | null> {
    return (await apiRequest<{ household: Household | null }>("/household", { signal })).household;
  },

  async create(clientId: string): Promise<Household> {
    return (
      await apiRequest<{ household: Household }>("/household", {
        method: "POST",
        body: JSON.stringify({ clientId })
      })
    ).household;
  },

  /** The token is shown once. The server keeps only its hash. */
  async createInvite(clientId: string): Promise<{ token: string; expiresAt: string }> {
    return (
      await apiRequest<{ invite: { token: string; expiresAt: string } }>("/household/invites", {
        method: "POST",
        body: JSON.stringify({ clientId })
      })
    ).invite;
  },

  async previewInvite(token: string): Promise<InvitePreview> {
    return (
      await apiRequest<{ invite: InvitePreview }>("/household/invites/preview", {
        method: "POST",
        body: JSON.stringify({ token })
      })
    ).invite;
  },

  async join(token: string): Promise<Household> {
    return (
      await apiRequest<{ household: Household }>("/household/join", {
        method: "POST",
        body: JSON.stringify({ token })
      })
    ).household;
  },

  async leave(): Promise<void> {
    await apiRequest("/household/leave", { method: "POST", body: "{}" });
  },

  async removeMember(userId: string): Promise<Household> {
    return (
      await apiRequest<{ household: Household }>(`/household/members/${encodeURIComponent(userId)}`, {
        method: "DELETE"
      })
    ).household;
  },

  async recipes(signal?: AbortSignal): Promise<Recipe[]> {
    return (await apiRequest<{ recipes: Recipe[] }>("/recipes", { signal })).recipes;
  },

  async recipe(id: string, signal?: AbortSignal): Promise<RecipeDetail | null> {
    try {
      return (await apiRequest<{ recipe: RecipeDetail }>(`/recipes/${encodeURIComponent(id)}`, { signal })).recipe;
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return null;
      throw error;
    }
  },

  async createRecipe(input: NewRecipe): Promise<RecipeDetail> {
    return (
      await apiRequest<{ recipe: RecipeDetail }>("/recipes", { method: "POST", body: JSON.stringify(input) })
    ).recipe;
  },

  async deleteRecipe(id: string): Promise<void> {
    await apiRequest(`/recipes/${encodeURIComponent(id)}`, { method: "DELETE" });
  },

  async pots(signal?: AbortSignal): Promise<Pot[]> {
    return (await apiRequest<{ pots: Pot[] }>("/pots", { signal })).pots;
  },

  async pot(id: string, signal?: AbortSignal): Promise<Pot | null> {
    try {
      return (await apiRequest<{ pot: Pot }>(`/pots/${encodeURIComponent(id)}`, { signal })).pot;
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return null;
      throw error;
    }
  },

  async createPot(input: { clientId: string; recipeId: string; cookedGrams: number }): Promise<Pot> {
    return (await apiRequest<{ pot: Pot }>("/pots", { method: "POST", body: JSON.stringify(input) })).pot;
  },

  /** "Not tonight". */
  async dismissPot(id: string): Promise<Pot> {
    return (
      await apiRequest<{ pot: Pot }>(`/pots/${encodeURIComponent(id)}/dismiss`, { method: "POST", body: "{}" })
    ).pot;
  }
};

/** kcal in 100 g of a cooked pot. */
export function potKcalPer100g(pot: Pick<Pot, "calorieTotal" | "cookedGrams">): number {
  const cooked = Number(pot.cookedGrams);
  return cooked > 0 ? (Number(pot.calorieTotal) / cooked) * 100 : 0;
}

/** "J" for "Jo", "MR" for "Mia Reyes". */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  return words
    .slice(0, 2)
    .map((word) => word[0]!.toUpperCase())
    .join("");
}
