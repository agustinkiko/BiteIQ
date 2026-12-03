import { Ionicons } from "@expo/vector-icons";
import { ReactNode } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";

import { AppText } from "@/components/AppText";
import { Card } from "@/components/Card";
import { PressableScale, Reveal } from "@/components/motion";
import { ProgressBar } from "@/components/ProgressBar";
import { Screen } from "@/components/Screen";
import { ScreenTitle } from "@/components/ScreenTitle";
import { WeekStrip } from "@/components/WeekStrip";
import { waterServingMl } from "@/config/defaults";
import { featureFlags } from "@/config/features";
import { colors, dataColors, radius, spacing } from "@/config/theme";
import { useDayLog } from "@/hooks/useDayLog";
import { fromDateKey } from "@/services/dates";
import { exerciseCalories, exerciseMinutes, ratio } from "@/services/nutritionMath";
import { useAppStore } from "@/store/useAppStore";
import { Meal, MealEntry, MealType } from "@/types/domain";

const mealSections: MealType[] = ["breakfast", "lunch", "dinner", "snack"];

/** The food diary (Penpot C2): month and week strip, eaten / target / left, then one card per meal. */
export function DiaryScreen({ navigation }: any) {
  const goal = useAppStore((state) => state.goal);
  const addWater = useAppStore((state) => state.addWater);
  const { date, log, totals, remaining, isLoading, isError, isOffline } = useDayLog();
  const burned = exerciseCalories(log);
  const month = fromDateKey(date).toLocaleDateString(undefined, { month: "long" });

  function openSearch(mealType: MealType) {
    navigation.navigate("FoodSearch", {
      mealType,
      date
    });
  }

  function editEntry(meal: Meal, entry: MealEntry) {
    navigation.navigate("FoodDetail", {
      mode: "edit",
      date,
      mealType: meal.mealType,
      mealId: meal.id,
      entryId: entry.id,
      foodId: entry.foodItem.sourceFoodId
    });
  }

  return (
    <Screen contentStyle={styles.screen}>
      <ScreenTitle
        overline={month}
        title="Diary"
        right={
          <View style={styles.headerIcons}>
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel="Nutrition breakdown"
              hitSlop={10}
              onPress={() => navigation.navigate("Nutrition", { date })}
              style={styles.headerButton}
              pressedScale={0.85}
            >
              <Ionicons name="pie-chart-outline" size={22} color={colors.ink} />
            </PressableScale>
            {featureFlags.naturalLanguageAi.enabled ? (
              <PressableScale accessibilityRole="button" accessibilityLabel="Ask the assistant" hitSlop={10} onPress={() => navigation.navigate("Assistant")} style={styles.headerButton} pressedScale={0.85}>
                <Ionicons name="sparkles-outline" size={22} color={colors.ink} />
              </PressableScale>
            ) : null}
          </View>
        }
      />

      <WeekStrip />

      {isLoading ? (
        <View style={styles.syncState}>
          <ActivityIndicator color={colors.primary} size="small" />
          <AppText variant="small" color={colors.muted}>Loading diary…</AppText>
        </View>
      ) : isOffline ? (
        <AppText variant="small" color={colors.warning}>
          OpenBowl is offline. Your saved days are still available.
        </AppText>
      ) : isError ? (
        <AppText variant="small" color={colors.warning}>
          Diary is unavailable. Try again.
        </AppText>
      ) : null}

      <Reveal index={0}>
        <Card style={styles.summary}>
          <SummaryFigure value={totals.calories} label="eaten" />
          <SummaryFigure value={goal.calories + burned} label="target" />
          {/* Over target is a fact, not a failure: warm grey, never red. */}
          <SummaryFigure value={Math.abs(remaining)} label={remaining < 0 ? "over" : "left"} color={remaining < 0 ? colors.warning : colors.ink} />
        </Card>
      </Reveal>

      {mealSections.map((mealType, index) => (
        <Reveal key={mealType} index={index + 1}>
          <MealSection
            mealType={mealType}
            meals={log.meals.filter((meal) => meal.mealType === mealType)}
            onAdd={() => openSearch(mealType)}
            onEntryPress={editEntry}
          />
        </Reveal>
      ))}

      {featureFlags.exercise.enabled ? (
        <Section
          title="Exercise"
          detail={`${exerciseMinutes(log)} min · ${Math.round(burned).toLocaleString()} kcal`}
          addLabel="Add Exercise"
          onAdd={() => navigation.navigate("Exercise", { date })}
        >
          {log.exercises.length > 0 ? (
            <Card style={styles.list}>
              {log.exercises.map((entry, index) => (
                <View key={entry.id} style={[styles.row, index > 0 ? styles.rowDivider : null]}>
                  <View style={styles.rowCopy}>
                    <AppText weight="700" numberOfLines={1}>{entry.name}</AppText>
                    <AppText variant="small" color={colors.muted}>{entry.minutes} min</AppText>
                  </View>
                  <AppText weight="700">{Math.round(entry.caloriesBurned)}</AppText>
                </View>
              ))}
            </Card>
          ) : (
            <AppText variant="small" color={colors.muted}>Log a workout to earn calories back.</AppText>
          )}
        </Section>
      ) : null}

      {featureFlags.water.enabled ? (
        <WaterSection
          waterMl={log.waterMl}
          goalMl={goal.waterMl}
          onAdd={() => addWater(date, waterServingMl)}
          onRemove={() => addWater(date, -waterServingMl)}
        />
      ) : null}
    </Screen>
  );
}

function SummaryFigure({ value, label, color = colors.ink }: { value: number; label: string; color?: string }) {
  return (
    <View style={styles.figure}>
      <AppText variant="h1" color={color}>{Math.round(value).toLocaleString()}</AppText>
      <AppText variant="small" color={colors.muted}>{label}</AppText>
    </View>
  );
}

function MealSection({
  mealType,
  meals,
  onAdd,
  onEntryPress
}: {
  mealType: MealType;
  meals: Meal[];
  onAdd: () => void;
  onEntryPress: (meal: Meal, entry: MealEntry) => void;
}) {
  const title = sectionTitle(mealType);
  const rows = meals.flatMap((meal) => meal.entries.map((entry) => ({ meal, entry })));
  const total = rows.reduce((sum, { entry }) => sum + entry.foodItem.nutrition.calories, 0);

  return (
    <Section title={title} detail={`${Math.round(total).toLocaleString()} kcal`} addLabel={`Add food to ${title}`} onAdd={onAdd}>
      {rows.length > 0 ? (
        <Card style={styles.list}>
          {rows.map(({ meal, entry }, index) => (
            <Pressable
              key={entry.id}
              accessibilityRole="button"
              accessibilityLabel={`${entry.foodItem.name}, ${formatServing(entry)}, ${Math.round(entry.foodItem.nutrition.calories)} kcal`}
              onPress={() => onEntryPress(meal, entry)}
              style={({ pressed }) => [styles.row, index > 0 ? styles.rowDivider : null, pressed ? styles.rowPressed : null]}
            >
              <View style={styles.rowCopy}>
                <AppText weight="700" numberOfLines={1}>{entry.foodItem.name}</AppText>
                <AppText variant="small" color={colors.muted} numberOfLines={1}>
                  {formatServing(entry)}
                </AppText>
              </View>
              {meal.inference ? <Ionicons name="sparkles" size={14} color={colors.primary} /> : null}
              <AppText weight="700">{Math.round(entry.foodItem.nutrition.calories).toLocaleString()}</AppText>
            </Pressable>
          ))}
        </Card>
      ) : (
        <AppText variant="small" color={colors.muted}>Nothing logged yet.</AppText>
      )}
    </Section>
  );
}

/** A meal-style block: name, a quiet kcal total and a "+", with the content card under it. */
function Section({
  title,
  detail,
  addLabel,
  onAdd,
  children
}: {
  title: string;
  detail?: string;
  addLabel?: string;
  onAdd?: () => void;
  children: ReactNode;
}) {
  return (
    <View style={styles.section}>
      <View style={styles.sectionHeader}>
        <AppText variant="h3" weight="700" style={styles.sectionTitle}>
          {title}
        </AppText>
        {detail ? <AppText variant="small" color={colors.muted}>{detail}</AppText> : null}
        {onAdd ? (
          <PressableScale accessibilityRole="button" accessibilityLabel={addLabel} hitSlop={10} onPress={onAdd} style={styles.add} pressedScale={0.85}>
            <Ionicons name="add" size={22} color={colors.primary} />
          </PressableScale>
        ) : null}
      </View>
      {children}
    </View>
  );
}

function WaterSection({
  waterMl,
  goalMl,
  onAdd,
  onRemove
}: {
  waterMl: number;
  goalMl: number;
  onAdd: () => void;
  onRemove: () => void;
}) {
  const cups = Math.round(waterMl / waterServingMl);
  const goalCups = Math.round(goalMl / waterServingMl);

  return (
    <Section title="Water" detail={`${cups} of ${goalCups} cups`}>
      <Card style={styles.water}>
        <PressableScale accessibilityRole="button" accessibilityLabel="Remove a cup of water" onPress={onRemove} style={styles.waterButton} pressedScale={0.88}>
          <Ionicons name="remove" size={20} color={colors.ink} />
        </PressableScale>
        <View style={styles.waterTrack}>
          <ProgressBar value={ratio(waterMl, goalMl)} color={dataColors.water} height={10} />
        </View>
        <PressableScale accessibilityRole="button" accessibilityLabel="Add a cup of water" onPress={onAdd} style={styles.waterButton} pressedScale={0.88}>
          <Ionicons name="add" size={20} color={colors.ink} />
        </PressableScale>
      </Card>
    </Section>
  );
}

function formatServing(entry: MealEntry) {
  const { quantity, servingSize, brand } = entry.foodItem;
  const amount = quantity === 1 ? servingSize : scaledAmount(quantity, servingSize) ?? `${formatQuantity(quantity)} × ${servingSize}`;
  return brand ? `${amount} • ${brand}` : amount;
}

/** "1.18 × 100 g" reads better as "118 g" when the serving is a plain weight or volume. */
function scaledAmount(quantity: number, servingSize: string) {
  const match = /^(\d+(?:\.\d+)?)\s?(g|ml|oz)$/i.exec(servingSize.trim());
  if (!match) return undefined;
  return `${formatQuantity(quantity * Number(match[1]))} ${match[2]}`;
}

function formatQuantity(value: number) {
  return String(Math.round(value * 100) / 100);
}

function sectionTitle(mealType: MealType) {
  return mealType === "snack" ? "Snacks" : mealType.slice(0, 1).toUpperCase() + mealType.slice(1);
}

const styles = StyleSheet.create({
  screen: {
    gap: spacing.lg
  },
  headerIcons: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs
  },
  headerButton: {
    width: 40,
    height: 40,
    alignItems: "center",
    justifyContent: "center"
  },
  syncState: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm
  },
  summary: {
    flexDirection: "row",
    paddingVertical: spacing.md
  },
  figure: {
    flex: 1
  },
  section: {
    gap: spacing.sm
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    paddingHorizontal: spacing.xs
  },
  sectionTitle: {
    flex: 1
  },
  add: {
    width: 32,
    height: 32,
    alignItems: "center",
    justifyContent: "center"
  },
  list: {
    paddingVertical: 0
  },
  row: {
    minHeight: 58,
    paddingVertical: spacing.md,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm
  },
  rowDivider: {
    borderTopWidth: 1,
    borderTopColor: colors.border
  },
  rowPressed: {
    opacity: 0.6
  },
  rowCopy: {
    flex: 1,
    gap: 2
  },
  water: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md
  },
  waterTrack: {
    flex: 1
  },
  waterButton: {
    width: 34,
    height: 34,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.surfaceRaised
  }
});
