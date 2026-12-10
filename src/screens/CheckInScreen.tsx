import { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ActivityIndicator, StyleSheet, View } from "react-native";

import { authClient } from "@/auth/authClient";
import { AppText } from "@/components/AppText";
import { Button } from "@/components/Button";
import { Card } from "@/components/Card";
import { Overline } from "@/components/Overline";
import { Screen } from "@/components/Screen";
import { ScreenTitle } from "@/components/ScreenTitle";
import { TrendChip, WeightChart } from "@/components/WeightChart";
import { colors, spacing } from "@/config/theme";
import { profileRepository } from "@/repositories/profileRepository";
import { CheckIn, weightRepository } from "@/repositories/weightRepository";
import { shiftDateKey } from "@/services/dates";
import {
  WeightUnit,
  checkInExplanation,
  formatDay,
  formatKcal,
  formatMonthDay,
  formatWeight,
  missingDataLines,
  weightUnit
} from "@/services/weightPresentation";
import { useAppStore } from "@/store/useAppStore";
import { RootStackParamList } from "@/types/navigation";

type Props = NativeStackScreenProps<RootStackParamList, "CheckIn">;

/** B5: this week's trend, the real burn and one calm suggestion. */
export function CheckInScreen({ navigation }: Props) {
  const userId = authClient.useSession().data?.user.id;
  const queryClient = useQueryClient();
  const syncServerGoal = useAppStore((state) => state.syncServerGoal);
  const checkInQuery = useQuery({
    queryKey: ["weight", userId, "check-in"],
    queryFn: weightRepository.currentCheckIn,
    enabled: Boolean(userId)
  });
  const profile = useQuery({ queryKey: ["profile", userId], queryFn: profileRepository.get, enabled: Boolean(userId) });
  const unit = weightUnit(profile.data?.measurementSystem);

  const answer = useMutation({
    mutationFn: weightRepository.answerCheckIn,
    onSuccess: (result) => {
      if (!userId) return;
      queryClient.setQueryData(["goal", userId], result.goal);
      syncServerGoal(result.goal, userId);
      void queryClient.invalidateQueries({ queryKey: ["weight", userId] });
    }
  });

  const checkIn = checkInQuery.data;
  const back = () => navigation.goBack();

  if (!checkIn) {
    return (
      <Screen contentStyle={styles.screen}>
        <ScreenTitle title="Weekly check-in" onBack={back} />
        <Card style={styles.center}>
          {checkInQuery.isPending ? (
            <ActivityIndicator color={colors.primary} />
          ) : checkInQuery.isError ? (
            <>
              <AppText>Your check-in didn't load.</AppText>
              <Button label="Try again" variant="secondary" onPress={() => void checkInQuery.refetch()} style={styles.inCard} />
            </>
          ) : (
            <AppText color={colors.muted}>Set a goal first. Your check-in starts from it.</AppText>
          )}
        </Card>
      </Screen>
    );
  }

  return (
    <Screen contentStyle={styles.screen}>
      <ScreenTitle overline={`Week of ${formatMonthDay(checkIn.weekStart)}`} title="Weekly check-in" onBack={back} />
      <TrendCard checkIn={checkIn} unit={unit} />
      <StatsCard checkIn={checkIn} />
      <SuggestionCard
        checkIn={checkIn}
        unit={unit}
        busy={answer.isPending}
        error={answer.error}
        onAccept={(targetKcal) => answer.mutate({ choice: "accept", weekStart: checkIn.weekStart, targetKcal })}
        onKeep={() => answer.mutate({ choice: "keep", weekStart: checkIn.weekStart })}
        onLogWeight={() => navigation.navigate("WeighIn")}
      />
      {!checkIn.adaptive ? (
        <AppText variant="small" color={colors.muted}>
          Adaptive is off on Goals, so OpenBowl will not remind you on Mondays. You can still check in here.
        </AppText>
      ) : null}
    </Screen>
  );
}

function TrendCard({ checkIn, unit }: { checkIn: CheckIn; unit: WeightUnit }) {
  const { trend } = checkIn;
  return (
    <Card style={styles.card}>
      <AppText color={colors.muted}>Trend weight</AppText>
      <View style={styles.trendRow}>
        <AppText variant="title">{trend ? formatWeight(trend.trendKg, unit) : "No weigh-ins yet"}</AppText>
        {trend && trend.changeKg7d !== null ? <TrendChip changeKg={trend.changeKg7d} goalType={checkIn.goalType} unit={unit} /> : null}
      </View>
      <WeightChart points={checkIn.points} from={shiftDateKey(checkIn.today, -27)} to={checkIn.today} unit={unit} />
      <AppText variant="tiny" color={colors.muted}>Dots: daily scale · Line: smoothed trend</AppText>
    </Card>
  );
}

function StatsCard({ checkIn }: { checkIn: CheckIn }) {
  const { estimate } = checkIn;
  return (
    <Card style={styles.stats}>
      <Stat label="Est. burn" value={estimate.status === "ready" ? formatKcal(estimate.burnKcal) : "—"} detail="kcal/day" />
      <Stat label="Avg intake" value={estimate.averageIntakeKcal === null ? "—" : formatKcal(estimate.averageIntakeKcal)} detail="kcal/day" />
      <Stat label="Protein goal" value={`${checkIn.protein.daysHit} / ${checkIn.protein.days}`} detail="days" />
    </Card>
  );
}

function Stat({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <View style={styles.stat}>
      <AppText variant="small" color={colors.muted}>{label}</AppText>
      <AppText variant="h1">{value}</AppText>
      <AppText variant="tiny" color={colors.muted}>{detail}</AppText>
    </View>
  );
}

function SuggestionCard({
  checkIn,
  unit,
  busy,
  error,
  onAccept,
  onKeep,
  onLogWeight
}: {
  checkIn: CheckIn;
  unit: WeightUnit;
  busy: boolean;
  error: Error | null;
  onAccept: (targetKcal: number) => void;
  onKeep: () => void;
  onLogWeight: () => void;
}) {
  const current = formatKcal(checkIn.currentTargetKcal);
  const keepLabel = `Keep ${current}`;
  const errorLine = error ? <AppText accessibilityRole="alert" color={colors.danger}>{error.message}</AppText> : null;

  if (checkIn.answer) {
    const { answer } = checkIn;
    return (
      <Card style={styles.card}>
        <Overline>This week</Overline>
        <AppText variant="h1">{formatKcal(answer.newTargetKcal)} kcal / day</AppText>
        <AppText color={colors.muted}>
          {answer.choice === "accept"
            ? `You changed your target from ${formatKcal(answer.previousTargetKcal)} kcal. Next check-in ${formatDay(shiftDateKey(checkIn.weekStart, 7))}.`
            : `You kept your target. Next check-in ${formatDay(shiftDateKey(checkIn.weekStart, 7))}.`}
        </AppText>
      </Card>
    );
  }

  if (checkIn.estimate.status !== "ready" || checkIn.suggestedTargetKcal === null) {
    const missing = checkIn.estimate.status === "ready" ? [] : checkIn.estimate.missing;
    const needsWeight = missing.some((gap) => gap.kind === "weigh_ins");
    return (
      <Card style={styles.card}>
        <Overline>Not enough data yet</Overline>
        <AppText color={colors.muted}>To learn your real burn, OpenBowl needs a little more:</AppText>
        {missingDataLines(missing).map((line) => (
          <AppText key={line} weight="600">{line}</AppText>
        ))}
        {errorLine}
        <View style={styles.buttons}>
          {needsWeight ? <Button label="Log weight" onPress={onLogWeight} disabled={busy} style={[styles.inCard, styles.flex]} /> : null}
          <Button label={keepLabel} variant="secondary" onPress={onKeep} disabled={busy} style={[styles.inCard, styles.flex]} />
        </View>
      </Card>
    );
  }

  const suggested = checkIn.suggestedTargetKcal;
  const change = Math.round(suggested - checkIn.currentTargetKcal);
  const explanation = checkInExplanation(checkIn, unit);
  if (change === 0) {
    return (
      <Card style={styles.card}>
        <Overline>Suggested adjustment</Overline>
        <AppText variant="h1">{current} kcal / day</AppText>
        <AppText color={colors.muted}>{explanation} Your target already fits.</AppText>
        {errorLine}
        <Button label={keepLabel} onPress={onKeep} disabled={busy} style={styles.inCard} />
      </Card>
    );
  }

  return (
    <Card style={styles.card}>
      <Overline>Suggested adjustment</Overline>
      <View style={styles.suggestionRow}>
        <AppText variant="h1" style={styles.flex}>{formatKcal(suggested)} kcal / day</AppText>
        <AppText weight="700" color={colors.primary}>{change > 0 ? `+${change}` : `−${Math.abs(change)}`}</AppText>
      </View>
      <AppText color={colors.muted}>{explanation}</AppText>
      {errorLine}
      <View style={styles.buttons}>
        <Button label="Accept" onPress={() => onAccept(suggested)} disabled={busy} style={[styles.inCard, styles.flex]} />
        <Button label={keepLabel} variant="secondary" onPress={onKeep} disabled={busy} style={[styles.inCard, styles.flex]} />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  screen: { gap: spacing.md },
  card: { gap: spacing.md },
  center: { gap: spacing.md, alignItems: "center" },
  flex: { flex: 1 },
  trendRow: { flexDirection: "row", alignItems: "center", gap: spacing.md, flexWrap: "wrap" },
  stats: { flexDirection: "row", gap: spacing.md },
  stat: { flex: 1, gap: 2 },
  suggestionRow: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  buttons: { flexDirection: "row", gap: spacing.md },
  inCard: { minHeight: 44, paddingHorizontal: spacing.md }
});
