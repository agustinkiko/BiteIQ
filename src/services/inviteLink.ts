import { Platform } from "react-native";
import { create } from "zustand";

/**
 * An invite link is `<app address>/join/<token>`. The web app reads the token
 * at start, keeps it until the person is signed in, then offers to join.
 */
const STORAGE_KEY = "openbowl-pending-invite";
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,64}$/;
const PATH_PATTERN = /\/join\/([A-Za-z0-9_-]{32,64})\/?$/;

type InviteState = {
  token?: string;
  setToken: (token: string | undefined) => void;
};

export const useInviteStore = create<InviteState>()((set) => ({
  token: readStored(),
  setToken: (token) => {
    writeStored(token);
    set({ token });
  }
}));

/** Takes a token from the address bar, then shows the app's own address instead. */
export function captureInviteFromUrl(): void {
  if (Platform.OS !== "web" || typeof window === "undefined") return;
  const match = PATH_PATTERN.exec(window.location.pathname);
  if (!match) return;
  useInviteStore.getState().setToken(match[1]);
  window.history.replaceState(null, "", "/");
}

/** Accepts a whole link or the token alone, as pasted. */
export function parseInviteToken(text: string): string | undefined {
  const trimmed = text.trim();
  if (TOKEN_PATTERN.test(trimmed)) return trimmed;
  return PATH_PATTERN.exec(trimmed.split(/[?#]/)[0] ?? "")?.[1];
}

export function inviteLinkFor(token: string): string {
  return `${appOrigin()}/join/${token}`;
}

function appOrigin(): string {
  if (Platform.OS === "web" && typeof window !== "undefined") return window.location.origin;
  // The web app and the API share one address; the API lives under /api.
  return (process.env.EXPO_PUBLIC_API_URL ?? "").replace(/\/+$/, "").replace(/\/api$/, "");
}

function readStored(): string | undefined {
  if (Platform.OS !== "web" || typeof window === "undefined") return undefined;
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    return value && TOKEN_PATTERN.test(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

function writeStored(token: string | undefined): void {
  if (Platform.OS !== "web" || typeof window === "undefined") return;
  try {
    if (token) window.localStorage.setItem(STORAGE_KEY, token);
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Private mode: the token still lives in memory for this visit.
  }
}
