import { MealType } from "@/types/domain";
import { NavigatorScreenParams } from "@react-navigation/native";

export type RootStackParamList = {
  Onboarding: undefined;
  MainTabs: NavigatorScreenParams<MainTabParamList> | undefined;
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
    /** The food came from a scanned barcode or a read label. The diary entry records it. */
    capture?: "barcode" | "label";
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
  /** P2: the camera, with photo, barcode, label and type modes. */
  PhotoCapture: { mealType?: MealType; date?: string; mode?: "photo" | "label" } | undefined;
  /** P3: reads the photo or words in the photo session. */
  PhotoReading: undefined;
  /** P4: check what the AI found, then add it. */
  PhotoCheck: undefined;
  /** P5: fix one item. Without `itemKey` it adds something the AI missed. */
  PhotoFix: { itemKey?: string } | undefined;
  /** P7: the AI was not sure. */
  PhotoUnsure: undefined;
  /** Describe the meal in words. */
  PhotoWords: { mealType: MealType; date: string; text?: string };
  /** P8: photos waiting for a connection. */
  PhotoQueue: { mealType: MealType; date: string };
  /** P9: photo logging is off. */
  NoAi: { mealType: MealType; date: string };
  /** M2: AI for photos. */
  AiSettings: undefined;
  /** P10: look a barcode up in Open Food Facts. */
  Barcode: { mealType: MealType; date: string };
};

export type MainTabParamList = {
  Home: undefined;
  Diary: undefined;
  Snap: undefined;
  Progress: undefined;
  More: undefined;
};
