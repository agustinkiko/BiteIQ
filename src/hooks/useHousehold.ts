import { QueryClient, useQuery, useQueryClient } from "@tanstack/react-query";

import { authClient } from "@/auth/authClient";
import { Household, Pot, Recipe, householdRepository } from "@/repositories/householdRepository";

/**
 * Query keys start with "household" and the user id, so sign-out clears them
 * (see sessionCleanup). Everything a kitchen shares lives under this root.
 */
export const householdKeys = {
  root: (userId: string | undefined) => ["household", userId] as const,
  kitchen: (userId: string | undefined) => ["household", userId, "kitchen"] as const,
  recipes: (userId: string | undefined) => ["household", userId, "recipes"] as const,
  recipe: (userId: string | undefined, id: string) => ["household", userId, "recipe", id] as const,
  pots: (userId: string | undefined) => ["household", userId, "pots"] as const,
  pot: (userId: string | undefined, id: string) => ["household", userId, "pot", id] as const
};

const POTS_REFRESH_MS = 60_000;

export function useHousehold() {
  const userId = authClient.useSession().data?.user.id;
  const query = useQuery<Household | null>({
    queryKey: householdKeys.kitchen(userId),
    enabled: Boolean(userId),
    queryFn: ({ signal }) => householdRepository.get(signal)
  });
  const household: Household | null = query.data ?? null;
  return { ...query, userId, household };
}

export function useRecipes() {
  const userId = authClient.useSession().data?.user.id;
  return useQuery<Recipe[]>({
    queryKey: householdKeys.recipes(userId),
    enabled: Boolean(userId),
    queryFn: ({ signal }) => householdRepository.recipes(signal)
  });
}

/** Pots cooked in the last 48 hours. Refreshed every minute, so a new pot reaches Today. */
export function usePots(enabled = true) {
  const userId = authClient.useSession().data?.user.id;
  return useQuery<Pot[]>({
    queryKey: householdKeys.pots(userId),
    enabled: Boolean(userId) && enabled,
    refetchInterval: POTS_REFRESH_MS,
    queryFn: ({ signal }) => householdRepository.pots(signal)
  });
}

export function usePot(id: string | undefined) {
  const userId = authClient.useSession().data?.user.id;
  return useQuery<Pot | null>({
    queryKey: householdKeys.pot(userId, id ?? "none"),
    enabled: Boolean(userId && id),
    queryFn: ({ signal }) => householdRepository.pot(id!, signal)
  });
}

/** After a join, leave, recipe or pot change, everything shared may differ. */
export function refreshHousehold(queryClient: QueryClient, userId: string | undefined) {
  return queryClient.invalidateQueries({ queryKey: householdKeys.root(userId) });
}

export function useRefreshHousehold() {
  const queryClient = useQueryClient();
  const userId = authClient.useSession().data?.user.id;
  return () => refreshHousehold(queryClient, userId);
}
