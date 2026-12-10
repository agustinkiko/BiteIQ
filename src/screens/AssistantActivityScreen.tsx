import { Ionicons } from "@expo/vector-icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";

import { ApiError } from "@/api/contracts";
import { AppText } from "@/components/AppText";
import { Card } from "@/components/Card";
import { Overline } from "@/components/Overline";
import { Screen } from "@/components/Screen";
import { ScreenTitle } from "@/components/ScreenTitle";
import { colors, radius, spacing } from "@/config/theme";
import { AssistantActivity, assistantsRepository } from "@/repositories/assistantsRepository";
import { assistantsQueryKey, clockTime } from "@/screens/AssistantsScreen";
import { useAppStore } from "@/store/useAppStore";

type Action = { kind: "undo" | "allow"; id: string };

/** Assistant activity (M5): what assistants read, changed and were refused, with Undo and Allow. */
export function AssistantActivityScreen({ navigation }: { navigation: any }) {
  const userId = useAppStore((state) => state.serverStateUserId);
  const queryClient = useQueryClient();
  const queryKey = [...assistantsQueryKey(userId), "activity"];
  const activity = useQuery({ queryKey, queryFn: assistantsRepository.activity, enabled: Boolean(userId) });
  const [errors, setErrors] = useState<Record<string, string>>({});

  const act = useMutation({
    mutationFn: ({ kind, id }: Action) => (kind === "undo" ? assistantsRepository.undo(id) : assistantsRepository.allow(id)),
    onMutate: ({ id }) => setErrors(({ [id]: _cleared, ...rest }) => rest),
    onSuccess: (updated, { kind }) => {
      queryClient.setQueryData<AssistantActivity[]>(queryKey, (rows: AssistantActivity[] | undefined) =>
        rows?.map((row: AssistantActivity) => (row.id === updated.id ? updated : row))
      );
      // An undo changes the diary or the goal; an allow changes what the assistant may do.
      if (kind === "undo") {
        void queryClient.invalidateQueries({ queryKey: ["diary", userId] });
        void queryClient.invalidateQueries({ queryKey: ["goal", userId] });
      }
      void queryClient.invalidateQueries({ queryKey });
      void queryClient.invalidateQueries({ queryKey: assistantsQueryKey(userId), exact: true });
    },
    onError: (error, { id }) => {
      const message = error instanceof ApiError && error.status !== 0 && error.status < 500
        ? error.message
        : "That did not work. Check your connection and try again.";
      setErrors((current) => ({ ...current, [id]: message }));
    }
  });

  const rows: AssistantActivity[] = activity.data ?? [];
  const names = new Set(rows.map((row) => row.assistantName));
  const groups = groupByDay(rows);

  return (
    <Screen>
      <ScreenTitle title="Activity" onBack={() => navigation.goBack()} />
      {activity.isPending ? (
        <ActivityIndicator color={colors.primary} />
      ) : activity.isError ? (
        <AppText accessibilityRole="alert" color={colors.danger}>
          Could not load the activity. Check your connection and try again.
        </AppText>
      ) : rows.length === 0 ? (
        <AppText color={colors.muted}>
          Nothing yet. When an assistant reads or changes your diary, it shows here.
        </AppText>
      ) : (
        groups.map((group) => (
          <View key={group.label} style={styles.group}>
            <Overline>{group.label}</Overline>
            {group.rows.map((row) => (
              <ActivityCard
                key={row.id}
                row={row}
                showName={names.size > 1}
                busy={act.isPending && act.variables?.id === row.id}
                error={errors[row.id]}
                onUndo={() => act.mutate({ kind: "undo", id: row.id })}
                onAllow={() => act.mutate({ kind: "allow", id: row.id })}
              />
            ))}
          </View>
        ))
      )}
    </Screen>
  );
}

function ActivityCard({
  row,
  showName,
  busy,
  error,
  onUndo,
  onAllow
}: {
  row: AssistantActivity;
  showName: boolean;
  busy: boolean;
  error?: string;
  onUndo: () => void;
  onAllow: () => void;
}) {
  const look = iconFor(row);
  const meta = [clockTime(new Date(row.createdAt)), showName ? row.assistantName : null, row.detail].filter(Boolean).join(" · ");
  return (
    <Card style={styles.card}>
      <View style={styles.row}>
        <View style={[styles.icon, { backgroundColor: look.background }]}>
          <Ionicons name={look.name} size={20} color={look.color} />
        </View>
        <View style={styles.copy}>
          <AppText weight="700" style={row.undoneAt ? styles.undone : null}>{row.summary}</AppText>
          <AppText variant="small" color={colors.muted}>{meta}</AppText>
        </View>
        <RowAction row={row} busy={busy} onUndo={onUndo} onAllow={onAllow} />
      </View>
      {error ? <AppText accessibilityRole="alert" variant="small" color={colors.danger}>{error}</AppText> : null}
    </Card>
  );
}

function RowAction({ row, busy, onUndo, onAllow }: { row: AssistantActivity; busy: boolean; onUndo: () => void; onAllow: () => void }) {
  if (busy) return <ActivityIndicator color={colors.primary} size="small" />;
  if (row.canUndo) return <TextAction label="Undo" accessibilityLabel={`Undo: ${row.summary}`} onPress={onUndo} />;
  if (row.undoneAt) return <AppText variant="small" weight="700" color={colors.subtle}>Undone</AppText>;
  if (row.outcome === "refused" && !row.allowedAt) {
    return <TextAction label="Allow" accessibilityLabel={`Allow: ${row.summary}`} onPress={onAllow} />;
  }
  if (row.allowedAt) return <AppText variant="small" weight="700" color={colors.successDeep}>Allowed</AppText>;
  return null;
}

function TextAction({ label, accessibilityLabel, onPress }: { label: string; accessibilityLabel: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel} hitSlop={10} onPress={onPress}>
      <AppText weight="700" color={colors.primary}>{label}</AppText>
    </Pressable>
  );
}

function iconFor(row: AssistantActivity): { name: keyof typeof Ionicons.glyphMap; color: string; background: string } {
  if (row.outcome === "refused") return { name: "ban-outline", color: colors.danger, background: colors.dangerSoft };
  if (row.outcome === "read") return { name: "eye-outline", color: colors.ink, background: colors.surfaceRaised };
  const changed = { color: colors.successDeep, background: colors.successSoft };
  if (row.tool === "edit_entry") return { name: "pencil", ...changed };
  if (row.tool === "delete_entry") return { name: "trash-outline", ...changed };
  if (row.tool === "set_calorie_target") return { name: "flag-outline", ...changed };
  return { name: "add", ...changed };
}

/** Newest first, under "Today", "Yesterday" or the date. */
export function groupByDay(rows: AssistantActivity[], now = new Date()) {
  const groups: { label: string; rows: AssistantActivity[] }[] = [];
  for (const row of rows) {
    const label = dayLabel(new Date(row.createdAt), now);
    const last = groups[groups.length - 1];
    if (last?.label === label) last.rows.push(row);
    else groups.push({ label, rows: [row] });
  }
  return groups;
}

function dayLabel(when: Date, now: Date): string {
  const day = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const days = Math.round((day(now) - day(when)) / 86_400_000);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  return when.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}

const styles = StyleSheet.create({
  group: { gap: spacing.sm },
  card: { gap: spacing.sm },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  icon: { width: 40, height: 40, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  copy: { flex: 1, minWidth: 0, gap: 2 },
  undone: { textDecorationLine: "line-through", color: colors.muted }
});
