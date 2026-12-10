import { Ionicons } from "@expo/vector-icons";
import { ReactNode, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";

import { AppText } from "@/components/AppText";
import { Button } from "@/components/Button";
import { Card } from "@/components/Card";
import { PressableScale, Reveal } from "@/components/motion";
import { ProgressBar } from "@/components/ProgressBar";
import { Screen } from "@/components/Screen";
import { ScreenTitle } from "@/components/ScreenTitle";
import { AssistantBadge, EstimateBadge, KitchenBadge } from "@/components/SourceBadge";
import { WeekStrip } from "@/components/WeekStrip";
import { waterServingMl } from "@/config/defaults";
import { featureFlags } from "@/config/features";
import { colors, dataColors, radius, spacing } from "@/config/theme";
import { useDayLog } from "@/hooks/useDayLog";
import { createClientId } from "@/repositories/diaryRepository";
import { formatAmount } from "@/services/amounts";
import { fromDateKey, shiftDateKey, todayKey } from "@/services/dates";
import { exerciseCalories, exerciseMinutes, ratio } from "@/services/nutritionMath";
import { useAppStore } from "@/store/useAppStore";
import { Meal, MealEntry, MealType } from "@/types/domain";

const mealSections: MealType[] = ["breakfast", "lunch", "dinner", "snack"];

/** The food diary (Penpot C2): month and week strip, eaten / target / left, then one card per meal. */
export function DiaryScreen({ navigation }: any) {
  const goal = useAppStore((state) => state.goal);
  const addWater = useAppStore((state) => state.addWater);
  const { date, log, totals, remaining, isLoading, isError, isOffline, copyFrom } = useDayLog();
  const today = useDayLog(todayKey());
  const burned = exerciseCalories(log);
  const month = fromDateKey(date).toLocaleDateString(undefined, { month: "long" });

  // A past day copies onto today. Today, or a day ahead, takes the day before it.
  const copy = date < today.date
    ? { fromDate: date, question: "Copy this day to today?", action: "Copy to today", target: "today", run: today.copyFrom }
    : { fromDate: shiftDateKey(date, -1), question: "Copy the day before to this day?", action: "Copy the day before", target: "this day", run: copyFrom };
  const [copyOpen, setCopyOpen] = useState(false);
  const [copying, setCopying] = useState(false);
  const [copyNotice, setCopyNotice] = useState<string>();
  // A failed copy keeps its id, so a retry cannot add the same food twice.
  const copyIds = useRef(new Map<string, string>());

  async function copyDay() {
    if (copying) return;
    const key = `${copy.fromDate}>${copy.target === "today" ? today.date : date}`;
    const clientId = copyIds.current.get(key) ?? createClientId();
    copyIds.current.set(key, clientId);
    setCopying(true);
    setCopyNotice(undefined);
    try {
      const copied = await copy.run({ clientId, fromDate: copy.fromDate });
      copyIds.current.delete(key);
      setCopyOpen(false);
      setCopyNotice(
        copied === 0
          ? "That day has no food to copy."
          : `Added ${copied} ${copied === 1 ? "food" : "foods"} to ${copy.target}.`
      );
    } catch (error) {
      setCopyNotice(error instanceof Error ? error.message : "That day was not copied. Try again.");
    } finally {
      setCopying(false);
    }
  }

  function openSearch(mealType: MealType) {
    navigation.navigate("FoodSearch", {
      mealType,
      date
    });
  }

  function editEntry(meal: Meal, entry: MealEntry) {
    if (meal.capturedWith === "quick") {
      navigation.navigate("QuickAdd", { date, mealType: meal.mealType, mealId: meal.id, entryId: entry.id });
      return;
    }
    if (meal.capturedWith === "recipe" || meal.capturedWith === "pot") {
      navigation.navigate("RecipePortion", { date, mealType: meal.mealType, mealId: meal.id, entryId: entry.id });
      return;
    }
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
              accessibilityLabel="Copy a day"
              hitSlop={10}
              onPress={() => {
                setCopyNotice(undefined);
                setCopyOpen((open) => !open);
              }}
              style={styles.headerButton}
              pressedScale={0.85}
            >
              <Ionicons name="copy-outline" size={22} color={colors.ink} />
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

      {copyOpen ? (
        <Card style={styles.copyCard}>
          <AppText weight="700">{copy.question}</AppText>
          <AppText variant="small" color={colors.muted}>It adds that day's food. Nothing already logged is replaced.</AppText>
          <Button label={copying ? "Copying…" : copy.action} icon="copy" onPress={copyDay} disabled={copying} />
          <Button label="Cancel" variant="secondary" onPress={() => setCopyOpen(false)} disabled={copying} />
        </Card>
      ) : null}
      {copyNotice ? (
        <View accessibilityRole="alert" style={styles.notice}>
          <AppText variant="small">{copyNotice}</AppText>
        </View>
      ) : null}

      <Reveal index={0}>
        <PressableScale accessibilityRole="button" accessibilityLabel="Nutrition breakdown" onPress={() => navigation.navigate("Nutrition", { date })} pressedScale={0.98}>
          <Card style={styles.summary}>
            <SummaryFigure value={totals.calories} label="eaten" />
            <SummaryFigure value={goal.calories + burned} label="target" />
            {/* Over target is a fact, not a failure: warm grey, never red. */}
            <SummaryFigure value={Math.abs(remaining)} label={remaining < 0 ? "over" : "left"} color={remaining < 0 ? colors.warning : colors.primary} />
            <Ionicons name="chevron-forward" size={18} color={colors.subtle} />
          </Card>
        </PressableScale>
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
              accessibilityLabel={`${entry.foodItem.name}, ${formatServing(entry)}, ${Math.round(entry.foodItem.nutrition.calories)} kcal${meal.byAssistant ? `, by assistant ${meal.byAssistant}` : ""}${meal.pendingSync ? ", not synced" : ""}`}
              // An entry that waits for a connection has no server id yet, so it cannot be edited.
              disabled={meal.pendingSync}
              onPress={() => onEntryPress(meal, entry)}
              style={({ pressed }) => [styles.row, index > 0 ? styles.rowDivider : null, pressed ? styles.rowPressed : null]}
            >
              <View style={styles.rowCopy}>
                <AppText weight="700" numberOfLines={1}>{entry.foodItem.name}</AppText>
                <View style={styles.rowMeta}>
                  {meal.capturedWith === "quick" ? (
                    <EstimateBadge />
                  ) : (
                    <AppText variant="small" color={colors.muted} numberOfLines={1} style={styles.shrink}>
                      {formatServing(entry)}
                    </AppText>
                  )}
                  {meal.capturedWith === "pot" ? <KitchenBadge label="Shared pot" /> : null}
                  {meal.capturedWith === "recipe" ? <KitchenBadge label="Recipe" /> : null}
                  {meal.byAssistant ? <AssistantBadge name={meal.byAssistant} /> : null}
                  {meal.pendingSync ? (
                    <View style={styles.waiting}>
                      <Ionicons name="time-outline" size={14} color={colors.subtle} />
                      <AppText variant="tiny" color={colors.subtle}>Not synced</AppText>
                    </View>
                  ) : null}
                </View>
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
  const amount = formatAmount(quantity, servingSize);
  return brand ? `${amount} • ${brand}` : amount;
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
    alignItems: "center",
    paddingVertical: spacing.md
  },
  copyCard: {
    gap: spacing.md
  },
  notice: {
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceRaised
  },
  rowMeta: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm
  },
  shrink: {
    flexShrink: 1
  },
  waiting: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs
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
