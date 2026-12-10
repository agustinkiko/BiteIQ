import { useQuery } from "@tanstack/react-query";
import * as Network from "expo-network";
import { useEffect } from "react";

import { ApiError } from "@/api/contracts";
import { authClient } from "@/auth/authClient";
import { isOfflineError } from "@/hooks/useServerDayLog";
import { AiSettings, aiKeys, aiRepository } from "@/repositories/aiRepository";
import { usePhotoQueue } from "@/store/usePhotoQueue";

export const PHOTO_QUEUE_INTERVAL_MS = 5_000;

/** The signed-in person's AI settings. Undefined while loading or offline. */
export function useAiSettings() {
  const userId = authClient.useSession().data?.user.id;
  return useQuery({
    queryKey: aiKeys.settings(userId),
    enabled: Boolean(userId),
    staleTime: 60_000,
    retry: false,
    queryFn: ({ signal }) => aiRepository.getSettings(signal)
  });
}

/**
 * Where Snap goes. Without AI, P9 lists what works without it. When the
 * settings did not load (offline), the camera opens: a photo then waits in
 * the queue.
 */
export function snapRoute(settings: AiSettings | undefined): "PhotoCapture" | "NoAi" {
  return settings && !settings.ready ? "NoAi" : "PhotoCapture";
}

/**
 * Reads queued photos once the phone is back online, one at a time. A read
 * never logs anything: the person still checks each photo first.
 */
export function usePhotoQueueLifecycle(userId: string | undefined) {
  useEffect(() => {
    if (!userId) return;
    const owner = userId;
    let active = true;
    let busy = false;

    async function readWaiting() {
      if (busy || !active) return;
      const waiting = (usePhotoQueue.getState().photosByUser[owner] ?? []).filter(
        (photo) => photo.status === "waiting" && photo.image
      );
      if (waiting.length === 0) return;
      busy = true;
      try {
        const network = await Network.getNetworkStateAsync();
        if (!active || network.isConnected !== true || network.isInternetReachable === false) return;
        for (const photo of waiting) {
          if (!photo.image) continue;
          try {
            const reading = await aiRepository.readPhoto({
              clientId: photo.clientId,
              kind: "meal",
              mealType: photo.mealType,
              image: photo.image,
              thumbnail: photo.thumbnail,
              ...(photo.words ? { words: photo.words } : {})
            });
            if (!active) return;
            if (reading.kind !== "meal") continue;
            usePhotoQueue.getState().update(owner, photo.clientId, {
              status: reading.status === "ready" ? "ready" : "unsure",
              reading,
              image: undefined,
              error: undefined
            });
          } catch (error) {
            if (!active || isOfflineError(error)) return;
            // Too many reads this minute: the next poll tries again.
            if (error instanceof ApiError && error.code === "RATE_LIMITED") return;
            usePhotoQueue.getState().update(owner, photo.clientId, {
              status: "failed",
              error: error instanceof Error ? error.message : "This photo was not read."
            });
          }
        }
      } catch {
        // A failed connectivity check waits for the next poll.
      } finally {
        busy = false;
      }
    }

    void readWaiting();
    const interval = setInterval(() => void readWaiting(), PHOTO_QUEUE_INTERVAL_MS);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [userId]);
}
