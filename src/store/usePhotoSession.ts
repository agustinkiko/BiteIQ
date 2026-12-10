import { create } from "zustand";

import { MealReading } from "@/repositories/aiRepository";
import { CheckItem, FatChoice, checkItems } from "@/services/photoMeal";
import { MealType } from "@/types/domain";

/** What is being read: a shrunk photo, or the person's own words. */
export type PhotoSource =
  | { type: "photo"; kind: "meal" | "label"; image: string; thumbnail: string; previewUri: string; words?: string }
  | { type: "words"; text: string };

/** One photo or description, from the camera to "Add to lunch". It lives in memory only. */
export type PhotoSession = {
  /** Sent with the read, so a retry returns the same reading. */
  clientId: string;
  date: string;
  mealType: MealType;
  source: PhotoSource;
  /** Set when the reading came from the offline queue. Logging it removes it from the queue. */
  queuedClientId?: string;
  photoId: string | null;
  items: CheckItem[];
  fat: FatChoice;
  /** Why the AI was not sure, for "I can't tell what this is". */
  unsureReason?: string | null;
};

/** What Today shows after "Add to lunch": the toast with Undo and the "Noted" card. */
export type LastLogged = {
  date: string;
  mealType: MealType;
  calories: number;
  entryIds: string[];
  noted?: { name: string; grams: number };
};

type PhotoSessionState = {
  session?: PhotoSession;
  lastLogged?: LastLogged;
  start: (session: Omit<PhotoSession, "photoId" | "items" | "fat">) => void;
  setReading: (reading: MealReading) => void;
  updateItem: (key: string, patch: Partial<CheckItem>) => void;
  removeItem: (key: string) => void;
  addItem: (item: CheckItem) => void;
  setFat: (fat: FatChoice) => void;
  setLastLogged: (logged: LastLogged | undefined) => void;
  /** Ends the session but keeps the Undo toast. */
  finish: () => void;
  clear: () => void;
};

export const usePhotoSession = create<PhotoSessionState>()((set) => ({
  session: undefined,
  lastLogged: undefined,
  start: (session) => set({ session: { ...session, photoId: null, items: [], fat: "none" } }),
  setReading: (reading) =>
    set((state) =>
      state.session
        ? {
            session: {
              ...state.session,
              photoId: reading.photoId,
              items: checkItems(reading),
              fat: reading.cookingFat === "likely" ? "little" : "none",
              unsureReason: reading.status === "unsure" ? reading.reason : undefined
            }
          }
        : state
    ),
  updateItem: (key, patch) =>
    set((state) =>
      state.session
        ? { session: { ...state.session, items: state.session.items.map((item) => (item.key === key ? { ...item, ...patch } : item)) } }
        : state
    ),
  removeItem: (key) =>
    set((state) =>
      state.session ? { session: { ...state.session, items: state.session.items.filter((item) => item.key !== key) } } : state
    ),
  addItem: (item) =>
    set((state) => (state.session ? { session: { ...state.session, items: [...state.session.items, item] } } : state)),
  setFat: (fat) => set((state) => (state.session ? { session: { ...state.session, fat } } : state)),
  setLastLogged: (lastLogged) => set({ lastLogged }),
  finish: () => set({ session: undefined }),
  clear: () => set({ session: undefined, lastLogged: undefined })
}));
