import { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useQueries } from "@tanstack/react-query";
import { useEffect } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withDelay, withTiming } from "react-native-reanimated";

import { authClient } from "@/auth/authClient";
import { AppText } from "@/components/AppText";
import { Button } from "@/components/Button";
import { Card } from "@/components/Card";
import { MacroPie, PieSlice } from "@/components/MacroPie";
import { Reveal } from "@/components/motion";
import { Overline } from "@/components/Overline";
import { ProgressBar } from "@/components/ProgressBar";
import { Screen } from "@/components/Screen";
import { ScreenTitle } from "@/components/ScreenTitle";
import { colors, dataColors, motion, radius, spacing } from "@/config/theme";
import { useDayLog } from "@/hooks/useDayLog";
import { useServerDayLog } from "@/hooks/useServerDayLog";
import { DiaryDay, diaryRepository } from "@/repositories/diaryRepository";
import { formatShortDate, fromDateKey, recentDateKeys } from "@/services/dates";
import { ratio } from "@/services/nutritionMath";
import { useAppStore } from "@/store/useAppStore";
import { Goal, NutritionEstimate } from "@/types/domain";
import { RootStackParamList } from "@/types/navigation";

type Props = NativeStackScreenProps<RootStackParamList, "Nutrition">;

/**
 * A day's total for one nutrient. A total is only "measured" when every food
 * logged that day reports the nutrient; otherwise the sum would understate it,
 * so the screen says "Not reported" instead of a number.
 */
type Reading =
  | { kind: "measured"; value: number }
  | { kind: "missing"; unreportedFoods: number; foods: number };

type MacroRow = {
  key: string;
  label: string;
  reading: Reading;
  kcalPerGram: number;
  target: number;
  color: string;
};

type NutrientRow = {
  key: string;
  label: string;
  reading: Reading;
  unit: "g" | "mg";
  /** General daily reference value, not a personal target. */
  target?: number;
};

export function NutritionScreen({ navigation, route }: Props) {
  const { date } = route.params;
  const { totals } = useDayLog(date);
  const server = useServerDayLog(date);
  const goal = useAppStore((state) => state.goal);
  const dayLabel = fromDateKey(date).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });

  if (!server.day) {
    return (
      <Screen contentStyle={styles.screen}>
        <ScreenTitle title="Nutrition" subtitle={dayLabel} onBack={() => navigation.goBack()} />
        {server.isError ? (
          <>
            <AppText accessibilityRole="alert">Nutrition could not be loaded. Try again.</AppText>
            <Button label="Retry nutrition" onPress={() => { void server.refetch(); }} />
          </>
        ) : (
          <><ActivityIndicator color={colors.primary} /><AppText>Loading nutrition…</AppText></>
        )}
      </Screen>
    );
  }

  const day = server.day;
  const macros = macroRows(day, totals, goal);
  const nutrients = nutrientRows(day, totals);

  return (
    <Screen contentStyle={styles.screen}>
      <ScreenTitle
        title="Nutrition"
        subtitle={`${dayLabel} · ${Math.round(totals.calories).toLocaleString()} kcal`}
        onBack={() => navigation.goBack()}
      />

      {server.isError ? (
        <>
          <AppText accessibilityRole="alert" color={colors.warning}>Showing saved nutrition. Reconnect to get the latest totals.</AppText>
          <Button label="Retry nutrition" variant="secondary" onPress={() => { void server.refetch(); }} />
        </>
      ) : null}

      {day.entries.length === 0 ? <AppText color={colors.muted}>Nothing logged for this day yet.</AppText> : null}

      <Reveal index={0}>
        <MacroDonut macros={macros} calories={totals.calories} />
      </Reveal>

      <Reveal index={1} style={styles.section}>
        <Overline>Against your targets</Overline>
        <Card style={styles.targets}>
          {macros.map((macro) => (
            <View key={macro.key} style={styles.target}>
              <View style={styles.line}>
                <AppText weight="700" style={styles.flex}>{macro.label}</AppText>
                {macro.reading.kind === "measured" ? (
                  <AppText variant="small" color={macro.reading.value > macro.target ? colors.warning : colors.muted}>
                    {`${formatAmount(macro.reading.value)} / ${formatAmount(macro.target)} g`}
                  </AppText>
                ) : <NotReported />}
              </View>
              {macro.reading.kind === "measured" ? (
                // Over target is warm grey, never red.
                <ProgressBar value={ratio(macro.reading.value, macro.target)} color={macro.reading.value > macro.target ? colors.warning : macro.color} height={8} />
              ) : null}
            </View>
          ))}
        </Card>
      </Reveal>

      <Reveal index={2} style={styles.section}>
        <Overline>More nutrients</Overline>
        <Card style={styles.table}>
          {nutrients.map((row, index) => (
            <View key={row.key} style={[styles.tableRow, index > 0 ? styles.divider : null]}>
              <AppText style={styles.flex}>{row.label}</AppText>
              {row.reading.kind === "measured" ? (
                <AppText weight="700" color={row.target !== undefined && row.reading.value > row.target ? colors.warning : colors.ink}>
                  {`${formatAmount(row.reading.value)}${row.target !== undefined ? ` / ${formatAmount(row.target)}` : ""} ${row.unit}`}
                </AppText>
              ) : <NotReported />}
            </View>
          ))}
        </Card>
        {[...macros, ...nutrients].map((row) => (
          row.reading.kind === "missing" && row.reading.unreportedFoods > 0 && row.reading.unreportedFoods < row.reading.foods ? (
            <AppText key={row.key} variant="small" color={colors.muted}>
              {partialNote(row.reading.unreportedFoods, row.label)}
            </AppText>
          ) : null
        ))}
        <AppText variant="small" color={colors.muted}>
          Fiber, sodium and saturated fat targets are general daily reference values, not personal ones.
        </AppText>
      </Reveal>

      <Reveal index={3} style={styles.section}>
        <Overline>Last 7 days</Overline>
        <WeeklyCalories date={date} goalCalories={goal.calories} />
      </Reveal>
    </Screen>
  );
}

function macroRows(day: DiaryDay, totals: NutritionEstimate, goal: Goal): MacroRow[] {
  return [
    { key: "protein", label: "Protein", reading: readNutrient(day, "protein", totals.proteinGrams), kcalPerGram: 4, target: goal.proteinGrams, color: dataColors.protein },
    { key: "carbohydrate", label: "Carbs", reading: readNutrient(day, "carbohydrate", totals.carbGrams), kcalPerGram: 4, target: goal.carbGrams, color: dataColors.carbs },
    { key: "fat", label: "Fat", reading: readNutrient(day, "fat", totals.fatGrams), kcalPerGram: 9, target: goal.fatGrams, color: dataColors.fat }
  ];
}

function nutrientRows(day: DiaryDay, totals: NutritionEstimate): NutrientRow[] {
  return [
    { key: "fiber", label: "Fiber", reading: readNutrient(day, "fiber", totals.fiberGrams), unit: "g", target: 30 },
    { key: "sodium", label: "Sodium", reading: readNutrient(day, "sodium", totals.sodiumMg), unit: "mg", target: 2300 },
    { key: "sugar", label: "Sugars", reading: readNutrient(day, "sugar", totals.sugarGrams), unit: "g" },
    { key: "saturated_fat", label: "Saturated fat", reading: readNutrient(day, "saturated_fat", totals.saturatedFatGrams), unit: "g", target: 20 },
    { key: "cholesterol", label: "Cholesterol", reading: readNutrient(day, "cholesterol", totals.cholesterolMg), unit: "mg" },
    { key: "potassium", label: "Potassium", reading: readNutrient(day, "potassium", totals.potassiumMg), unit: "mg" }
  ];
}

function readNutrient(day: DiaryDay, key: string, value: number | undefined): Reading {
  const foods = day.entries.length;
  if (foods === 0) return { kind: "measured", value: 0 };
  const unreportedFoods = day.entries.filter((entry) => entry.nutrientSnapshot[key] === undefined).length;
  if (unreportedFoods > 0 || day.summary.nutrientTotals[key] === undefined || value === undefined) {
    return { kind: "missing", unreportedFoods, foods };
  }
  return { kind: "measured", value };
}

function partialNote(unreportedFoods: number, label: string) {
  const foods = unreportedFoods === 1 ? "1 food today doesn't" : `${unreportedFoods} foods today don't`;
  return `${foods} report ${label.toLowerCase()}, so no total is shown.`;
}

function formatAmount(value: number) {
  return Math.round(value).toLocaleString();
}

function NotReported() {
  return (
    <View style={styles.notReported}>
      <AppText variant="tiny" weight="700" color={colors.muted}>Not reported</AppText>
    </View>
  );
}

/** Calories in the middle, each macro's share of them around it. */
function MacroDonut({ macros, calories }: { macros: MacroRow[]; calories: number }) {
  // Shares follow calorie contribution, which is how macro splits are
  // conventionally reported; grams alone would overstate carbs and protein.
  const kcal = (macro: MacroRow) => (macro.reading.kind === "measured" ? macro.reading.value * macro.kcalPerGram : 0);
  const macroCalories = macros.reduce((sum, macro) => sum + kcal(macro), 0);
  const slices: PieSlice[] = macros.map((macro) => ({ key: macro.key, label: macro.label, value: kcal(macro), color: macro.color }));

  return (
    <Card style={styles.donutCard}>
      <MacroPie slices={slices} size={128} innerRatio={0.66}>
        <AppText variant="h1">{Math.round(calories).toLocaleString()}</AppText>
        <AppText variant="tiny" color={colors.muted}>kcal</AppText>
      </MacroPie>
      <View style={styles.legend}>
        {macros.map((macro) => (
          <View key={macro.key} style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: macro.color }]} />
            <View style={styles.flex}>
              <AppText weight="700">{macro.label}</AppText>
              <AppText variant="small" color={colors.muted}>
                {macro.reading.kind === "measured"
                  ? `${formatAmount(macro.reading.value)} g · ${macroCalories > 0 ? Math.round((kcal(macro) / macroCalories) * 100) : 0}% of kcal`
                  : "Not reported"}
              </AppText>
            </View>
          </View>
        ))}
      </View>
    </Card>
  );
}

function WeeklyCalories({ date, goalCalories }: { date: string; goalCalories: number }) {
  const userId = authClient.useSession().data?.user.id;
  const keys = recentDateKeys(7, date);
  const queries = useQueries({
    queries: keys.map((key) => ({
      queryKey: ["diary", userId, key],
      enabled: Boolean(userId),
      retry: false,
      queryFn: ({ signal }: { signal: AbortSignal }) => diaryRepository.getDay(key, signal)
    }))
  });
  const week = keys.map((key, index) => ({
    key,
    calories: queries[index].data ? Number(queries[index].data?.summary.calorieTotal) : undefined
  }));
  const peak = Math.max(goalCalories, ...week.map((day) => day.calories ?? 0), 1);
  const loading = queries.some((query) => query.isPending);
  const failed = queries.some((query) => query.isError);

  return (
    <Card style={styles.week}>
      {loading ? <AppText variant="small" color={colors.muted}>Loading recent days…</AppText> : null}
      {failed ? (
        <>
          <AppText accessibilityRole="alert" color={colors.warning}>Some days could not be refreshed. Missing days are shown as —.</AppText>
          <Button label="Retry recent days" variant="secondary" onPress={() => { queries.filter((query) => query.isError).forEach((query) => { void query.refetch(); }); }} />
        </>
      ) : null}
      <View style={styles.chart}>
        <View pointerEvents="none" style={[styles.goalLine, { bottom: CHART_LABELS + (goalCalories / peak) * CHART_BARS }]}>
          <AppText variant="tiny" color={colors.subtle} style={styles.goalLineLabel}>
            Goal
          </AppText>
        </View>
        {week.map((day, index) => (
          <View key={day.key} style={styles.chartColumn} accessibilityLabel={`${day.key}: ${day.calories === undefined ? "unavailable" : `${Math.round(day.calories)} calories`}`}>
            <View style={styles.chartBarTrack}>
              {day.calories === undefined ? null : (
                <ChartBar
                  fraction={day.calories / peak}
                  delay={index * motion.stagger}
                  color={day.calories > goalCalories ? colors.warning : day.key === date ? colors.primary : colors.primaryLine}
                />
              )}
            </View>
            <AppText variant="tiny" weight={day.key === date ? "700" : "400"}>{day.calories === undefined ? "—" : Math.round(day.calories)}</AppText>
            <AppText variant="tiny" weight={day.key === date ? "700" : "400"} color={day.key === date ? colors.primary : colors.muted}>
              {formatShortDate(day.key)}
            </AppText>
          </View>
        ))}
      </View>
      <AppText variant="small" color={colors.muted}>
        Days over your {goalCalories.toLocaleString()} kcal goal are grey.
      </AppText>
    </Card>
  );
}

const CHART_BARS = 130;
const CHART_LABELS = 34;

/** One day's bar, growing up from the baseline a beat after its neighbour. */
function ChartBar({ fraction, delay, color }: { fraction: number; delay: number; color: string }) {
  const height = useSharedValue(0);
  useEffect(() => {
    height.value = withDelay(delay, withTiming(Math.max(0, Math.min(1, fraction)), { duration: motion.fill, easing: Easing.out(Easing.cubic) }));
  }, [delay, fraction, height]);
  const style = useAnimatedStyle(() => ({ height: `${height.value * 100}%` }));

  return <Animated.View style={[styles.chartBar, { backgroundColor: color }, style]} />;
}

const styles = StyleSheet.create({
  screen: {
    gap: spacing.lg
  },
  flex: {
    flex: 1
  },
  section: {
    gap: spacing.sm
  },
  donutCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.lg
  },
  legend: {
    flex: 1,
    gap: spacing.md
  },
  legendItem: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: spacing.sm
  },
  legendDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    marginTop: 6
  },
  targets: {
    gap: spacing.lg
  },
  target: {
    gap: spacing.sm
  },
  line: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm
  },
  table: {
    paddingVertical: 0
  },
  tableRow: {
    minHeight: 48,
    paddingVertical: spacing.sm,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm
  },
  divider: {
    borderTopWidth: 1,
    borderTopColor: colors.border
  },
  notReported: {
    paddingHorizontal: spacing.md,
    paddingVertical: 3,
    borderRadius: radius.badge,
    backgroundColor: colors.surfaceRaised
  },
  week: {
    gap: spacing.md
  },
  chart: {
    height: CHART_BARS + CHART_LABELS,
    flexDirection: "row",
    alignItems: "flex-end",
    gap: spacing.sm
  },
  goalLine: {
    position: "absolute",
    left: 0,
    right: 0,
    height: 0,
    borderTopWidth: 1,
    borderStyle: "dashed",
    borderColor: colors.borderStrong
  },
  goalLineLabel: {
    position: "absolute",
    right: 0,
    top: -16
  },
  chartColumn: {
    flex: 1,
    alignItems: "center",
    gap: 2
  },
  chartBarTrack: {
    width: "100%",
    height: CHART_BARS,
    justifyContent: "flex-end",
    borderBottomWidth: 1,
    borderBottomColor: colors.borderStrong
  },
  chartBar: {
    width: "100%",
    minHeight: 3,
    borderTopLeftRadius: radius.sm,
    borderTopRightRadius: radius.sm
  }
});
