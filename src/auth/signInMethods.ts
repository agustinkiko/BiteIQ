import { useQuery } from "@tanstack/react-query";
import { Platform } from "react-native";

import { authClient } from "@/auth/authClient";

/** What this server offers, from `GET /api/auth/sign-in-methods`. */
export type SignInMethods = {
  /** Web only: the native auth client opens Google without the state cookie the server needs. */
  google: boolean;
  /** `closed`: only the person who runs the server makes accounts (and allowed Google addresses join). */
  signUp: "open" | "closed";
  /** The server can send email, so it confirms addresses and sends reset links. */
  email: boolean;
};

type ServerAnswer = { google?: unknown; signUp?: unknown; email?: unknown };

/** An older server sends only `google`; it is closed and sends no email. */
export async function fetchSignInMethods(): Promise<SignInMethods> {
  const result = await authClient.$fetch<ServerAnswer>("/sign-in-methods");
  if (result.error || !result.data) throw new Error("Could not read the sign-in methods.");
  return {
    google: Platform.OS === "web" && result.data.google === true,
    signUp: result.data.signUp === "open" ? "open" : "closed",
    email: result.data.email === true
  };
}

/** Not user data: it describes the server, so it stays across sign-outs. */
export function useSignInMethods() {
  return useQuery({ queryKey: ["sign-in-methods"], queryFn: fetchSignInMethods, staleTime: 60_000, retry: 1 });
}

/** Sign-up is possible here in some form: open, or Google for allowed addresses. */
export function canCreateAccount(methods: SignInMethods): boolean {
  return methods.signUp === "open" || methods.google;
}
