import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { MealReading } from "@/repositories/aiRepository";
import { MealType } from "@/types/domain";

/** Photos stay on this device. Five keeps storage small: each one is about 150 KB. */
export const PHOTO_QUEUE_LIMIT = 5;

export type QueuedPhoto = {
  /** The read's clientId. Reading it twice returns the same answer. */
  clientId: string;
  userId: string;
  date: string;
  mealType: MealType;
  /** The shrunk photo. It is dropped once the server has read it. */
  image?: string;
  thumbnail: string;
  words?: string;
  createdAt: string;
  status: "waiting" | "ready" | "unsure" | "failed";
  reading?: MealReading;
  /** Why the read failed, in plain words. */
  error?: string;
};

type PhotoQueueState = {
  photosByUser: Record<string, QueuedPhoto[]>;
  /** False when the queue is full. */
  enqueue: (photo: Omit<QueuedPhoto, "status" | "createdAt">) => boolean;
  update: (userId: string, clientId: string, patch: Partial<QueuedPhoto>) => void;
  remove: (userId: string, clientId: string) => void;
  clearUser: (userId: string) => void;
  clearAllUsers: () => void;
};

export const usePhotoQueue = create<PhotoQueueState>()(
  persist(
    (set, get) => ({
      photosByUser: {},
      enqueue: (photo) => {
        const queued = get().photosByUser[photo.userId] ?? [];
        if (queued.some((item) => item.clientId === photo.clientId)) return true;
        if (queued.length >= PHOTO_QUEUE_LIMIT) return false;
        set((state) => ({
          photosByUser: {
            ...state.photosByUser,
            [photo.userId]: [...queued, { ...photo, status: "waiting", createdAt: new Date().toISOString() }]
          }
        }));
        return true;
      },
      update: (userId, clientId, patch) =>
        set((state) => ({
          photosByUser: {
            ...state.photosByUser,
            [userId]: (state.photosByUser[userId] ?? []).map((item) => (item.clientId === clientId ? { ...item, ...patch } : item))
          }
        })),
      remove: (userId, clientId) =>
        set((state) => ({
          photosByUser: {
            ...state.photosByUser,
            [userId]: (state.photosByUser[userId] ?? []).filter((item) => item.clientId !== clientId)
          }
        })),
      clearUser: (userId) =>
        set((state) => {
          const photosByUser = { ...state.photosByUser };
          delete photosByUser[userId];
          return { photosByUser };
        }),
      clearAllUsers: () => set({ photosByUser: {} })
    }),
    {
      name: "openbowl-photo-queue-v1",
      storage: createJSONStorage(() => AsyncStorage),
      partialize: ({ photosByUser }) => ({ photosByUser })
    }
  )
);
