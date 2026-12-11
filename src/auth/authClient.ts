import { expoClient } from "@better-auth/expo/client";
import { createAuthClient } from "better-auth/react";
import * as SecureStore from "expo-secure-store";

import { apiBaseUrl } from "@/config/serverAddress";

const STORAGE_PREFIX = "biteiq";
/** Where the native app keeps its session cookie (the expo client's `<prefix>_cookie`). */
export const SESSION_COOKIE_KEY = `${STORAGE_PREFIX}_cookie`;

export const authClient = createAuthClient({
  baseURL: `${apiBaseUrl()}/auth`,
  plugins: [
    expoClient({
      scheme: "biteiq",
      storagePrefix: STORAGE_PREFIX,
      storage: SecureStore
    })
  ]
});
