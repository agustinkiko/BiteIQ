import { renderHook, waitFor } from "@testing-library/react-native";
import * as Network from "expo-network";

import { snapRoute, usePhotoQueueLifecycle } from "@/hooks/usePhotoLogging";
import { AiSettings } from "@/repositories/aiRepository";
import { QueuedPhoto, usePhotoQueue } from "@/store/usePhotoQueue";
import { PLATE_READING, apiError, fakeApi, ok } from "@/test-support/photoKit";

jest.mock("@/auth/authClient", () => ({ authClient: { getCookie: jest.fn() } }));
jest.mock("expo-network", () => ({ getNetworkStateAsync: jest.fn() }));

const waiting: QueuedPhoto = {
  clientId: "11111111-0000-4000-8000-000000000001",
  userId: "jo",
  date: "2026-11-24",
  mealType: "lunch",
  image: "SMALL",
  thumbnail: "THUMB",
  words: "adobo",
  createdAt: "2026-11-24T04:41:00.000Z",
  status: "waiting"
};

function online(connected: boolean) {
  jest.mocked(Network.getNetworkStateAsync).mockResolvedValue({ isConnected: connected, isInternetReachable: connected } as never);
}

beforeEach(() => {
  usePhotoQueue.setState({ photosByUser: { jo: [waiting] } });
});

it("reads a waiting photo once online, with its own clientId, and drops the big image", async () => {
  online(true);
  const api = fakeApi({ "POST /photos/read": () => ok({ reading: PLATE_READING }) });

  const hook = renderHook(() => usePhotoQueueLifecycle("jo"));

  await waitFor(() => expect(usePhotoQueue.getState().photosByUser.jo[0].status).toBe("ready"));
  expect(api.to("POST", "/photos/read").map((request) => request.body)).toEqual([
    { clientId: waiting.clientId, kind: "meal", mealType: "lunch", image: "SMALL", thumbnail: "THUMB", words: "adobo" }
  ]);
  expect(usePhotoQueue.getState().photosByUser.jo[0].image).toBeUndefined();
  expect(usePhotoQueue.getState().photosByUser.jo[0].reading?.items).toHaveLength(3);
  hook.unmount();
});

it("sends nothing while offline", async () => {
  online(false);
  const api = fakeApi({});

  const hook = renderHook(() => usePhotoQueueLifecycle("jo"));

  await waitFor(() => expect(Network.getNetworkStateAsync).toHaveBeenCalled());
  expect(api.sent).toEqual([]);
  expect(usePhotoQueue.getState().photosByUser.jo[0].status).toBe("waiting");
  hook.unmount();
});

it("marks a photo the server refused, and keeps it to try again", async () => {
  online(true);
  fakeApi({ "POST /photos/read": () => apiError(409, "AI_NOT_SET_UP", "Photo logging is off. Set up an AI model in AI for photos.") });

  const hook = renderHook(() => usePhotoQueueLifecycle("jo"));

  await waitFor(() => expect(usePhotoQueue.getState().photosByUser.jo[0].status).toBe("failed"));
  expect(usePhotoQueue.getState().photosByUser.jo[0]).toMatchObject({
    error: "Photo logging is off. Set up an AI model in AI for photos.",
    image: "SMALL"
  });
  hook.unmount();
});

it("opens the camera unless the settings say photo logging is not ready", () => {
  const settings = { ready: true } as AiSettings;
  expect(snapRoute(settings)).toBe("PhotoCapture");
  expect(snapRoute({ ...settings, ready: false })).toBe("NoAi");
  // Offline, the settings did not load: the camera opens and a photo waits in the queue.
  expect(snapRoute(undefined)).toBe("PhotoCapture");
});

it("keeps at most five photos waiting", () => {
  usePhotoQueue.setState({ photosByUser: {} });
  const added = Array.from({ length: 6 }, (_, index) =>
    usePhotoQueue.getState().enqueue({ clientId: `c-${index}`, userId: "jo", date: "2026-11-24", mealType: "lunch", image: "I", thumbnail: "T" })
  );

  expect(added).toEqual([true, true, true, true, true, false]);
  expect(usePhotoQueue.getState().photosByUser.jo).toHaveLength(5);
});
