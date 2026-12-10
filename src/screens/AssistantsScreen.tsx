import { Ionicons } from "@expo/vector-icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Switch, View } from "react-native";

import { AppText } from "@/components/AppText";
import { Card } from "@/components/Card";
import { Overline } from "@/components/Overline";
import { Screen } from "@/components/Screen";
import { ScreenTitle } from "@/components/ScreenTitle";
import { colors, radius, spacing } from "@/config/theme";
import {
  ASSISTANT_SCOPES,
  AssistantConnection,
  AssistantScope,
  AssistantsOverview,
  assistantsRepository,
  scopeCopy
} from "@/repositories/assistantsRepository";
import { useAppStore } from "@/store/useAppStore";

export function assistantsQueryKey(userId: string | undefined) {
  return ["assistants", userId] as const;
}

/** Assistants (M3): the MCP address, what any assistant may do, and who is connected. */
export function AssistantsScreen({ navigation }: { navigation: any }) {
  const userId = useAppStore((state) => state.serverStateUserId);
  const queryClient = useQueryClient();
  const queryKey = assistantsQueryKey(userId);
  const overview = useQuery({ queryKey, queryFn: assistantsRepository.overview, enabled: Boolean(userId) });
  const data: AssistantsOverview | undefined = overview.data;
  const [error, setError] = useState<string>();

  const access = useMutation({
    mutationFn: assistantsRepository.setAccess,
    onMutate: async (allowedScopes) => {
      setError(undefined);
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData<AssistantsOverview>(queryKey);
      if (previous) queryClient.setQueryData(queryKey, { ...previous, allowedScopes });
      return { previous };
    },
    onError: (_error, _scopes, context) => {
      if (context?.previous) queryClient.setQueryData(queryKey, context.previous);
      setError("Could not save that. Check your connection and try again.");
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey })
  });

  const remove = useMutation({
    mutationFn: assistantsRepository.remove,
    onMutate: () => setError(undefined),
    onError: () => setError("Could not remove that assistant. Try again."),
    onSettled: () => queryClient.invalidateQueries({ queryKey })
  });

  function toggle(scope: AssistantScope, on: boolean) {
    const current = data?.allowedScopes ?? [];
    const next = ASSISTANT_SCOPES.filter((candidate) => (candidate === scope ? on : current.includes(candidate)));
    access.mutate(next);
  }

  return (
    <Screen>
      <ScreenTitle title="Assistants" onBack={() => navigation.goBack()} />
      <AppText color={colors.muted}>
        Let an AI assistant read your diary and log meals for you. Works with any MCP client.
      </AppText>

      {overview.isPending ? (
        <ActivityIndicator color={colors.primary} />
      ) : overview.isError || !data ? (
        <AppText accessibilityRole="alert" color={colors.danger}>
          Could not load your assistants. Check your connection and try again.
        </AppText>
      ) : (
        <>
          <View style={styles.section}>
            <Overline>Your MCP address</Overline>
            <AddressCard address={data.mcpUrl} />
          </View>

          <View style={styles.section}>
            <Overline>What an assistant may do</Overline>
            <Card style={styles.list}>
              {ASSISTANT_SCOPES.map((scope, index) => (
                <View key={scope} style={[styles.row, index > 0 ? styles.divider : null]}>
                  <View style={styles.flex}>
                    <AppText weight="700">{scopeCopy[scope].mine}</AppText>
                    <AppText variant="small" color={colors.muted}>{scopeCopy[scope].detail}</AppText>
                  </View>
                  <Switch
                    accessibilityLabel={scopeCopy[scope].mine}
                    value={data.allowedScopes.includes(scope)}
                    onValueChange={(on) => toggle(scope, on)}
                    trackColor={{ false: colors.track, true: colors.primary }}
                    thumbColor={colors.onPrimary}
                  />
                </View>
              ))}
            </Card>
          </View>

          <View style={styles.section}>
            <Overline>Connected</Overline>
            {data.connections.length === 0 ? (
              <AppText variant="small" color={colors.muted}>
                No assistant is connected. Add the address above to your assistant, then approve it here.
              </AppText>
            ) : (
              data.connections.map((connection) => (
                <ConnectionCard
                  key={connection.id}
                  connection={connection}
                  removing={remove.isPending && remove.variables === connection.id}
                  onRemove={() => remove.mutate(connection.id)}
                />
              ))
            )}
          </View>
        </>
      )}

      {error ? <AppText accessibilityRole="alert" color={colors.danger}>{error}</AppText> : null}

      <Pressable
        accessibilityRole="button"
        onPress={() => navigation.navigate("AssistantActivity")}
        style={({ pressed }) => [styles.link, { opacity: pressed ? 0.7 : 1 }]}
      >
        <AppText weight="700" color={colors.primary}>See what assistants did</AppText>
        <Ionicons name="chevron-forward" size={18} color={colors.primary} />
      </Pressable>
    </Screen>
  );
}

function AddressCard({ address }: { address: string }) {
  const [copied, setCopied] = useState(false);
  const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : undefined;

  async function copy() {
    try {
      await clipboard?.writeText(address);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <Card style={styles.address}>
      <View style={styles.flex}>
        <AppText weight="700" selectable numberOfLines={1}>{address}</AppText>
      </View>
      {clipboard ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Copy MCP address" hitSlop={10} onPress={() => void copy()}>
          {copied ? (
            <AppText variant="small" weight="700" color={colors.successDeep}>Copied</AppText>
          ) : (
            <Ionicons name="copy-outline" size={20} color={colors.primary} />
          )}
        </Pressable>
      ) : null}
    </Card>
  );
}

function ConnectionCard({
  connection,
  removing,
  onRemove
}: {
  connection: AssistantConnection;
  removing: boolean;
  onRemove: () => void;
}) {
  return (
    <Card style={styles.connection}>
      <View style={styles.avatar}>
        <Ionicons name="sparkles-outline" size={18} color={colors.primaryDeep} />
      </View>
      <View style={styles.flex}>
        <AppText weight="700">{connection.name}</AppText>
        <AppText variant="small" color={colors.muted}>{lastUsedLabel(connection.lastUsedAt)}</AppText>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Remove ${connection.name}`}
        disabled={removing}
        hitSlop={10}
        onPress={onRemove}
      >
        <AppText weight="700" color={removing ? colors.subtle : colors.primary}>{removing ? "Removing…" : "Remove"}</AppText>
      </Pressable>
    </Card>
  );
}

/** "Last used today, 12:41", "Last used yesterday, 19:05" or "Last used Nov 20". */
export function lastUsedLabel(lastUsedAt: string | null, now = new Date()): string {
  if (!lastUsedAt) return "Not used yet";
  return `Last used ${dayAndTime(new Date(lastUsedAt), now)}`;
}

export function dayAndTime(when: Date, now = new Date()): string {
  const time = clockTime(when);
  const days = Math.round((startOfDay(now) - startOfDay(when)) / 86_400_000);
  if (days === 0) return `today, ${time}`;
  if (days === 1) return `yesterday, ${time}`;
  return when.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export function clockTime(when: Date): string {
  return `${String(when.getHours()).padStart(2, "0")}:${String(when.getMinutes()).padStart(2, "0")}`;
}

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

const styles = StyleSheet.create({
  section: { gap: spacing.sm },
  list: { paddingVertical: 0 },
  row: { minHeight: 64, flexDirection: "row", alignItems: "center", gap: spacing.md, paddingVertical: spacing.sm },
  divider: { borderTopWidth: 1, borderTopColor: colors.border },
  flex: { flex: 1, minWidth: 0, gap: 2 },
  address: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingVertical: spacing.md, borderRadius: radius.pill },
  connection: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.primarySoft
  },
  link: { flexDirection: "row", alignItems: "center", gap: spacing.xs, paddingVertical: spacing.sm }
});
