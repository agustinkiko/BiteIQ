import { Ionicons } from "@expo/vector-icons";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";

import { authClient } from "@/auth/authClient";
import { AppText } from "@/components/AppText";
import { Button } from "@/components/Button";
import { Card } from "@/components/Card";
import { Overline } from "@/components/Overline";
import { Screen } from "@/components/Screen";
import { ScreenTitle } from "@/components/ScreenTitle";
import { Segmented } from "@/components/Segmented";
import { TrendChip, WeightChart } from "@/components/WeightChart";
import { colors, spacing } from "@/config/theme";
import { profileRepository } from "@/repositories/profileRepository";
import { CheckIn, WeighIn, weightRepository } from "@/repositories/weightRepository";
import { shiftDateKey, todayKey } from "@/services/dates";
import {
  WeightUnit,
  formatDay,
  formatKcal,
  formatWeight,
  missingDataLines,
  weightUnit
} from "@/services/weightPresentation";

type Range = "30" | "90";

/** Progress: weigh-ins, the trend line and the real burn. */
export function ProgressScreen({ navigation }: any) {
  const userId = authClient.useSession().data?.user.id;
  const [range, setRange] = useState<Range>("30");
  const to = todayKey();
  const from = shiftDateKey(to, -(Number(range) - 1));

  const profile = useQuery({ queryKey: ["profile", userId], queryFn: profileRepository.get, enabled: Boolean(userId) });
  const trend = useQuery({
    queryKey: ["weight", userId, "trend", from, to],
    queryFn: () => weightRepository.trend(from, to),
    enabled: Boolean(userId)
  });
  const weighIns = useQuery({
    queryKey: ["weight", userId, "weigh-ins", from, to],
    queryFn: () => weightRepository.listWeighIns(from, to),
    enabled: Boolean(userId)
  });
  const checkIn = useQuery({
    queryKey: ["weight", userId, "check-in"],
    queryFn: weightRepository.currentCheckIn,
    enabled: Boolean(userId)
  });
  // Tabs stay mounted. Food or weight logged elsewhere changes what this tab shows.
  const queryClient = useQueryClient();
  useEffect(
    () => navigation.addListener("focus", () => void queryClient.invalidateQueries({ queryKey: ["weight", userId] })),
    [navigation, queryClient, userId]
  );

  const unit = weightUnit(profile.data?.measurementSystem);
  const latest = trend.data?.latest ?? null;
  const recent = [...(weighIns.data ?? [])].reverse().slice(0, 10);
  const loading = trend.isPending || weighIns.isPending;

  return (
    <Screen contentStyle={styles.screen}>
      <ScreenTitle title="Progress" />

      <Card style={styles.card}>
        <AppText color={colors.muted}>Trend weight</AppText>
        <View style={styles.trendRow}>
          <AppText variant="title">{latest ? formatWeight(latest.trendKg, unit) : "—"}</AppText>
          {latest && latest.changeKg7d !== null ? <TrendChip changeKg={latest.changeKg7d} goalType={checkIn.data?.goalType} unit={unit} /> : null}
        </View>
        <Segmented value={range} onChange={setRange} options={[{ value: "30", label: "30 days" }, { value: "90", label: "90 days" }]} />
        {loading ? (
          <View style={styles.loading}><ActivityIndicator color={colors.primary} /></View>
        ) : trend.isError ? (
          <View style={styles.loading}>
            <AppText color={colors.muted}>Your weight didn't load.</AppText>
            <Button label="Try again" variant="secondary" onPress={() => { void trend.refetch(); void weighIns.refetch(); }} style={styles.inCard} />
          </View>
        ) : (
          <WeightChart points={trend.data?.points ?? []} from={from} to={to} unit={unit} height={140} />
        )}
        <AppText variant="tiny" color={colors.muted}>Dots: daily scale · Line: smoothed trend</AppText>
      </Card>

      <Button label="Log weight" icon="add" onPress={() => navigation.navigate("WeighIn")} style={styles.main} />

      <BurnCard checkIn={checkIn.data ?? null} onOpen={() => navigation.navigate("CheckIn")} />

      <View style={styles.section}>
        <Overline>Recent weigh-ins</Overline>
        {recent.length ? (
          <Card style={styles.list}>
            {recent.map((weighIn, index) => (
              <WeighInRow key={weighIn.id} weighIn={weighIn} unit={unit} first={index === 0} onPress={() => navigation.navigate("WeighIn", { id: weighIn.id, localDate: weighIn.localDate, weightKg: weighIn.weightKg })} />
            ))}
          </Card>
        ) : !loading ? (
          <AppText color={colors.muted}>No weigh-ins in the last {range} days. Log one to start your trend.</AppText>
        ) : null}
      </View>
    </Screen>
  );
}

function BurnCard({ checkIn, onOpen }: { checkIn: CheckIn | null; onOpen: () => void }) {
  if (!checkIn) return null;
  const { estimate } = checkIn;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="Weekly check-in" onPress={onOpen}>
      <Card style={styles.burnCard}>
        <View style={styles.flex}>
          <AppText color={colors.muted}>Your real burn</AppText>
          {estimate.status === "ready" ? (
            <>
              <AppText variant="h1">{formatKcal(estimate.burnKcal)} kcal/day</AppText>
              <AppText variant="small" color={colors.muted}>From {estimate.loggedDays} days of logs and your weight trend.</AppText>
            </>
          ) : (
            <>
              <AppText variant="h3" weight="700">Not enough data yet</AppText>
              {missingDataLines(estimate.missing).map((line) => (
                <AppText key={line} variant="small" color={colors.muted}>{line}</AppText>
              ))}
            </>
          )}
          {checkIn.due ? <AppText variant="small" weight="700" color={colors.primary}>This week's check-in is ready</AppText> : null}
        </View>
        <Ionicons name="chevron-forward" size={18} color={colors.subtle} />
      </Card>
    </Pressable>
  );
}

function WeighInRow({ weighIn, unit, first, onPress }: { weighIn: WeighIn; unit: WeightUnit; first: boolean; onPress: () => void }) {
  const label = `${formatDay(weighIn.localDate)}, ${formatWeight(weighIn.weightKg, unit)}`;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`Edit weigh-in ${label}`} onPress={onPress} style={({ pressed }) => [styles.row, first ? null : styles.rowLine, { opacity: pressed ? 0.7 : 1 }]}>
      <AppText style={styles.flex}>{formatDay(weighIn.localDate)}</AppText>
      <AppText weight="700">{formatWeight(weighIn.weightKg, unit)}</AppText>
      <Ionicons name="chevron-forward" size={18} color={colors.subtle} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { gap: spacing.lg },
  card: { gap: spacing.md },
  flex: { flex: 1, minWidth: 0 },
  trendRow: { flexDirection: "row", alignItems: "center", gap: spacing.md, flexWrap: "wrap" },
  loading: { height: 140, alignItems: "center", justifyContent: "center", gap: spacing.md },
  main: { minHeight: 56 },
  inCard: { minHeight: 44 },
  burnCard: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  section: { gap: spacing.sm },
  list: { paddingVertical: 0 },
  row: { minHeight: 52, flexDirection: "row", alignItems: "center", gap: spacing.md },
  rowLine: { borderTopWidth: 1, borderTopColor: colors.border }
});
