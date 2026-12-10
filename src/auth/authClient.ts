import { expoClient } from "@better-auth/expo/client";
import { createAuthClient } from "better-auth/react";
import * as SecureStore from "expo-secure-store";

import { apiBaseUrl } from "@/config/serverAddress";

export const authClient = createAuthClient({
  baseURL: `${apiBaseUrl()}/auth`,
  plugins: [
    expoClient({
      scheme: "biteiq",
      storagePrefix: "biteiq",
      storage: SecureStore
    })
  ]
});
