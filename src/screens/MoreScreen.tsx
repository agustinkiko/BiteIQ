import { Ionicons } from "@expo/vector-icons";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { authClient } from "@/auth/authClient";
import { clearUserSessionData } from "@/auth/sessionCleanup";
import { AppText } from "@/components/AppText";
import { Card } from "@/components/Card";
import { Screen } from "@/components/Screen";
import { ScreenTitle } from "@/components/ScreenTitle";
import { DEVELOPMENT_PREVIEW, featureFlags } from "@/config/features";
import { colors, radius, spacing } from "@/config/theme";
import { EXPORT_FAILED_MESSAGE, EXPORT_SAVED_MESSAGE, ExportState, useExportData } from "@/hooks/useExportData";
import { useHousehold } from "@/hooks/useHousehold";
import { FoodSource, accountRepository } from "@/repositories/accountRepository";
import { profileRepository } from "@/repositories/profileRepository";
import { todayKey } from "@/services/dates";
import { canSaveFiles } from "@/services/download";
import { poundsFromKilograms } from "@/services/goalPresentation";
import { useAppStore } from "@/store/useAppStore";
import { Goal, MeasurementSystem } from "@/types/domain";

type Row = {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  detail: string;
  /** Rows without an action are read-only facts and show no chevron. */
  onPress?: () => void;
};

/** Me, after the Penpot board C5. */
export function MoreScreen({ navigation }: { navigation: any }) {
  const queryClient = useQueryClient();
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string>();
  const exportData = useExportData();
  const user = useAppStore((state) => state.user);
  const serverStateUserId = useAppStore((state) => state.serverStateUserId);
  const goal = useAppStore((state) => state.goal);
  const providerConfig = useAppStore((state) => state.providerConfig);
  const selectedDate = useAppStore((state) => state.selectedDate);
  const profileQuery = useQuery({
    queryKey: ["profile", serverStateUserId],
    queryFn: profileRepository.get,
    enabled: Boolean(serverStateUserId)
  });
  const sourcesQuery = useQuery({
    queryKey: ["foods", "sources"],
    queryFn: accountRepository.foodSources,
    enabled: Boolean(serverStateUserId)
  });
  const units = profileQuery.data?.measurementSystem;
  const { household, isError: householdError } = useHousehold();
  const capturePreviewEnabled =
    featureFlags.mealPhoto.enabled ||
    featureFlags.barcode.enabled ||
    featureFlags.label.enabled ||
    featureFlags.voice.enabled ||
    featureFlags.naturalLanguageAi.enabled;

  const tracking: Row[] = [
    {
      icon: "people-outline",
      title: "Household",
      detail: household
        ? `${household.name} · ${household.members.length} ${household.members.length === 1 ? "person" : "people"}`
        : householdError
          ? "Needs a connection"
          : "Share recipes and pots",
      onPress: () => navigation.navigate("Household")
    },
    { icon: "flag-outline", title: "Goals", detail: goalSummary(goal, units), onPress: () => navigation.navigate("Goals") },
    {
      icon: "pie-chart-outline",
      title: "Nutrition",
      detail: "Daily nutrients, macro split, and 7-day calories",
      onPress: () => navigation.navigate("Nutrition", { date: selectedDate || todayKey() })
    },
    {
      icon: "shield-checkmark-outline",
      title: "Food sources",
      detail: sourcesQuery.data ? sourcesSummary(sourcesQuery.data, Boolean(household)) : sourcesQuery.isError ? "Could not check" : "Checking…",
      onPress: () => navigation.navigate("FoodSources")
    },
    ...(units ? [{ icon: "resize-outline" as const, title: "Units", detail: units === "metric" ? "Metric" : "Imperial" }] : []),
    ...(featureFlags.exercise.enabled
      ? [{ icon: "barbell-outline" as const, title: "Exercise", detail: DEVELOPMENT_PREVIEW, onPress: () => navigation.navigate("Exercise", { date: selectedDate || todayKey() }) }]
      : [])
  ];

  const data: Row[] = [
    {
      icon: "download-outline",
      title: "Export my data",
      detail: exportDetail(exportData.state),
      ...(canSaveFiles ? { onPress: () => void exportData.start() } : {})
    },
    { icon: "trash-outline", title: "Delete account", detail: "Removes everything, right away", onPress: () => navigation.navigate("DeleteAccount") }
  ];

  const previews: Row[] = [
    ...(featureFlags.naturalLanguageAi.enabled
      ? [{ icon: "sparkles-outline" as const, title: "Assistant", detail: DEVELOPMENT_PREVIEW, onPress: () => navigation.navigate("Assistant") }]
      : []),
    ...(capturePreviewEnabled
      ? [{ icon: "camera-outline" as const, title: "AI capture", detail: DEVELOPMENT_PREVIEW, onPress: () => navigation.navigate("AddMeal") }]
      : []),
    ...(featureFlags.aiProviderConfig.enabled
      ? [{ icon: "settings-outline" as const, title: "AI provider", detail: `${DEVELOPMENT_PREVIEW} • ${providerConfig.label} • ${providerConfig.modelName}`, onPress: () => navigation.navigate("Settings") }]
      : [])
  ];

  async function handleSignOut() {
    if (isSigningOut) return;
    setIsSigningOut(true);
    setSignOutError(undefined);
    try {
      const result = await authClient.signOut();
      if (result.error) {
        setSignOutError("Could not sign out. Check your connection and try again.");
        return;
      }
      const userId = serverStateUserId ?? user.id;
      clearUserSessionData(queryClient, userId);
    } catch {
      setSignOutError("Could not sign out. Check your connection and try again.");
    } finally {
      setIsSigningOut(false);
    }
  }

  return (
    <Screen contentStyle={styles.screen}>
      <ScreenTitle
        overline="Account"
        title="Me"
        right={
          <View style={styles.avatar} accessibilityLabel={user.name}>
            <AppText variant="h2" weight="700" color={colors.onPrimary}>
              {user.name.slice(0, 1).toUpperCase()}
            </AppText>
          </View>
        }
      />

      <RowCard rows={tracking} />
      <RowCard rows={data} />
      {exportData.state.kind === "failed" ? <AppText accessibilityRole="alert" color={colors.danger}>{EXPORT_FAILED_MESSAGE}</AppText> : null}
      {previews.length ? <RowCard rows={previews} /> : null}

      <View style={styles.footer}>
        <AppText weight="700">No ads. No data selling.</AppText>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Sign out"
          disabled={isSigningOut}
          hitSlop={10}
          onPress={() => void handleSignOut()}
          style={({ pressed }) => ({ opacity: pressed || isSigningOut ? 0.7 : 1 })}
        >
          <AppText weight="700" color={colors.primary}>{isSigningOut ? "Signing out…" : "Sign out"}</AppText>
        </Pressable>
        {signOutError ? <AppText accessibilityRole="alert" color={colors.danger}>{signOutError}</AppText> : null}
      </View>
    </Screen>
  );
}

function exportDetail(state: ExportState): string {
  if (!canSaveFiles) return "Download it from OpenBowl on the web";
  switch (state.kind) {
    case "idle":
    case "failed":
      return "One JSON file, anytime";
    case "working":
      return "Preparing your file…";
    case "saved":
      return EXPORT_SAVED_MESSAGE;
    default: {
      const exhaustive: never = state;
      return exhaustive;
    }
  }
}

/** "USDA + shared recipes", as on the board. Recipes are always searched; the databases come from the server. */
function sourcesSummary(sources: FoodSource[], hasKitchen: boolean): string {
  const recipes = hasKitchen ? "shared recipes" : "your recipes";
  if (sources.length === 0) return `No food database · ${recipes}`;
  return [...sources.map(shortSourceName), recipes].join(" + ");
}

function shortSourceName(source: FoodSource): string {
  if (source.testData) return "Test foods";
  return source.id === "usda" ? "USDA" : source.name;
}

/** "2,100 kcal · lose 0.5 kg/wk", in the person's units. */
function goalSummary(goal: Goal, units: MeasurementSystem | undefined): string {
  const kcal = `${Math.round(goal.calories).toLocaleString("en-US")} kcal`;
  const rate = goal.weeklyRateKg;
  if (rate === undefined || Number.isNaN(rate)) return kcal;
  if (rate === 0) return `${kcal} · maintain`;
  const amount = units === "imperial" ? `${round1(poundsFromKilograms(Math.abs(rate)))} lb/wk` : `${round1(Math.abs(rate))} kg/wk`;
  return `${kcal} · ${rate < 0 ? "lose" : "gain"} ${amount}`;
}

function round1(value: number) {
  return Math.round(value * 10) / 10;
}

function RowCard({ rows }: { rows: Row[] }) {
  return (
    <Card style={styles.card}>
      {rows.map((row, index) => {
        const content = (
          <>
            <View style={styles.icon}>
              <Ionicons name={row.icon} size={20} color={colors.ink} />
            </View>
            <View style={styles.rowCopy}>
              <AppText weight="700">{row.title}</AppText>
              <AppText variant="small" color={colors.muted} numberOfLines={1}>{row.detail}</AppText>
            </View>
            {row.onPress ? <Ionicons name="chevron-forward" size={18} color={colors.subtle} /> : null}
          </>
        );
        const style = [styles.row, index > 0 ? styles.rowDivider : null];
        return row.onPress ? (
          <Pressable key={row.title} accessibilityRole="button" onPress={row.onPress} style={({ pressed }) => [style, { opacity: pressed ? 0.7 : 1 }]}>
            {content}
          </Pressable>
        ) : (
          <View key={row.title} style={style}>{content}</View>
        );
      })}
    </Card>
  );
}

const styles = StyleSheet.create({
  screen: { gap: spacing.lg },
  avatar: { width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center", backgroundColor: colors.accent },
  card: { paddingVertical: 0 },
  row: { minHeight: 64, flexDirection: "row", alignItems: "center", gap: spacing.md },
  rowDivider: { borderTopWidth: 1, borderTopColor: colors.border },
  icon: { width: 40, height: 40, borderRadius: radius.pill, alignItems: "center", justifyContent: "center", backgroundColor: colors.surfaceRaised },
  rowCopy: { flex: 1, gap: 2 },
  footer: { alignItems: "center", gap: spacing.sm, paddingVertical: spacing.md }
});
