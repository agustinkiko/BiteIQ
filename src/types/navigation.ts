import { CaptureMode, Meal, MealType } from "@/types/domain";
import { NavigatorScreenParams } from "@react-navigation/native";

export type RootStackParamList = {
  Onboarding: undefined;
  MainTabs: NavigatorScreenParams<MainTabParamList> | undefined;
  AddMeal: {
    preferredMode?: CaptureMode;
    mealType?: MealType;
    date?: string;
  } | undefined;
  AIReview: {
    draftId: string;
  };
  MealDetail: {
    mealId: string;
    date: string;
  };
  FoodSearch: {
    mealType: MealType;
    date: string;
  };
  /**
   * The portion screen. `add` needs a `foodId` from the database; `edit`
   * needs the diary coordinates of an already-logged entry.
   */
  FoodDetail: {
    mode: "add" | "edit";
    date: string;
    mealType: MealType;
    foodId?: string;
    mealId?: string;
    entryId?: string;
    /** In `add` mode, start from a usual portion in place of one default serving. */
    servingId?: string;
    quantity?: number;
  };
  /** Calories typed in by hand. With `mealId` and `entryId` it edits a logged quick add. */
  QuickAdd: {
    date: string;
    mealType: MealType;
    /** Starts the name field, for example with a search that found nothing. */
    name?: string;
    mealId?: string;
    entryId?: string;
  };
  Nutrition: {
    date: string;
  };
  Exercise: {
    date: string;
  };
  Goals: undefined;
  /** Household (H1): the kitchen, its members and invites. */
  Household: undefined;
  /** Opened from an invite link, or a link pasted on Household. */
  JoinKitchen: { token?: string } | undefined;
  /** "log" adds a portion to a meal; "pot" picks the recipe for a shared pot. */
  Recipes:
    | { mode: "browse" }
    | { mode: "log"; date: string; mealType: MealType }
    | { mode: "pot" };
  /** `name` starts the name field, e.g. from a search that found nothing. */
  NewRecipe: { name?: string; date?: string; mealType?: MealType } | undefined;
  /** Log a portion of `recipeId`. With `mealId` and `entryId` it edits a logged portion or pot share. */
  RecipePortion: {
    date: string;
    mealType: MealType;
    recipeId?: string;
    mealId?: string;
    entryId?: string;
  };
  /** New shared pot (H2). */
  NewPot: { recipeId: string };
  /** Log your share (H4). */
  PotShare: { potId: string; date?: string; mealType?: MealType };
  /** Log a weight. With a logged weigh-in's values it edits that one. */
  WeighIn: { id: string; localDate: string; weightKg: number } | undefined;
  CheckIn: undefined;
  Assistant: undefined;
  Settings: undefined;
};

/** Screens for someone who is signed out (Flow 1 start and Flow 2). */
export type SignedOutStackParamList = {
  Welcome: undefined;
  SignIn: { message?: string } | undefined;
  CreateAccount: { email?: string } | undefined;
  CheckEmail: { email: string; resent?: boolean };
  ForgotPassword: { message?: string } | undefined;
  ResetPassword: { token: string };
  ChooseServer: undefined;
};

export type MainTabParamList = {
  Home: undefined;
  Diary: undefined;
  AddCapture: undefined;
  Progress: undefined;
  More: undefined;
};

export type MealDraft = Pick<Meal, "title" | "mealType" | "capturedWith" | "entries" | "inference" | "photoUri" | "notes"> & {
  draftId: string;
};
