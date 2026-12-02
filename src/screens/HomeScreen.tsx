import { Ionicons } from "@expo/vector-icons";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";

import { AppText } from "@/components/AppText";
import { Button } from "@/components/Button";
import { CaloriesHero } from "@/components/CaloriesHero";
import { Card } from "@/components/Card";
import { GradientFill } from "@/components/GradientFill";
import { PressableScale, Reveal } from "@/components/motion";
import { ProgressBar } from "@/components/ProgressBar";
import { Screen } from "@/components/Screen";
import { ScreenTitle } from "@/components/ScreenTitle";
import { waterServingMl } from "@/config/defaults";
import { DEVELOPMENT_PREVIEW, featureFlags } from "@/config/features";
import { colors, dataColors, gradients, radius, spacing } from "@/config/theme";
import { useDayLog } from "@/hooks/useDayLog";
import { fromDateKey, todayKey } from "@/services/dates";
import { exerciseCalories, exerciseMinutes, ratio } from "@/services/nutritionMath";
import { useAppStore } from "@/store/useAppStore";
import { CaptureMode, Meal, MealType } from "@/types/domain";

const mealSlots: { type: MealType; label: string }[] = [
  { type: "breakfast", label: "Breakfast" },
  { type: "lunch", label: "Lunch" },
  { type: "dinner", label: "Dinner" },
  { type: "snack", label: "Snacks" }
];

/** Today, after the Penpot boards E1 (empty day), H3 and B2 (with logs). Always shows today. */
export function HomeScreen({ navigation }: any) {
  const goal = useAppStore((state) => state.goal);
  const addWater = useAppStore((state) => state.addWater);
  const { date, log, totals, isLoading, isError, isOffline } = useDayLog(todayKey());
  const burned = exerciseCalories(log);
  const logged = log.meals.some((meal) => meal.entries.length > 0);

  function openSearch(mealType: MealType) {
    navigation.navigate("FoodSearch", { mealType, date });
  }

  function openCapture(mode: CaptureMode) {
    navigation.navigate("AddMeal", { preferredMode: mode, date });
  }

  return (
    <Screen contentStyle={styles.screen}>
      <Reveal index={0}>
        <ScreenTitle overline={headerDate(date)} title="Today" />
      </Reveal>

      <Reveal index={1}>
        <CaloriesHero eaten={totals.calories} target={goal.calories + burned} />
      </Reveal>

      {isLoading ? (
        <View style={styles.notice}>
          <ActivityIndicator color={colors.primary} size="small" />
          <AppText variant="small" color={colors.muted}>Loading your day…</AppText>
        </View>
      ) : isOffline ? (
        <Notice icon="cloud-offline-outline" message="You're offline. Your saved days are still here." />
      ) : isError ? (
        <Notice icon="alert-circle-outline" message="Your diary didn't load. Try again in a moment." />
      ) : null}

      {!logged && !isLoading ? (
        <Reveal index={2}>
          <Card style={styles.empty}>
            <GradientFill gradient={gradients.action} style={styles.emptyMark} />
            <AppText variant="h1" style={styles.center}>Nothing logged yet</AppText>
            <AppText color={colors.muted} style={styles.center}>
              Log anything you've eaten today. Rough is fine; you can fix it later.
            </AppText>
            <Button label="Log food" icon="add" onPress={() => openSearch(mealTypeForNow())} style={styles.stretch} />
            {featureFlags.quickAdd.enabled ? (
              <Pressable accessibilityRole="button" hitSlop={8} onPress={() => navigation.navigate("QuickAdd", { date, mealType: mealTypeForNow() })}>
                <AppText weight="700" color={colors.primary}>Quick add calories</AppText>
              </Pressable>
            ) : null}
          </Card>
        </Reveal>
      ) : null}

      {logged ? (
        <Reveal index={2}>
          <Card style={styles.macros}>
            <MacroBar label="Protein" value={totals.proteinGrams} target={goal.proteinGrams} color={dataColors.protein} />
            <MacroBar label="Carbs" value={totals.carbGrams} target={goal.carbGrams} color={dataColors.carbs} />
            <MacroBar label="Fat" value={totals.fatGrams} target={goal.fatGrams} color={dataColors.fat} />
          </Card>
        </Reveal>
      ) : null}

      {logged ? (
        <View style={styles.meals}>
          {mealSlots.map((slot, index) => (
            <Reveal key={slot.type} index={3 + index}>
              <MealCard
                label={slot.label}
                meals={log.meals.filter((meal) => meal.mealType === slot.type)}
                onPress={() => openSearch(slot.type)}
              />
            </Reveal>
          ))}
        </View>
      ) : null}

      {featureFlags.mealPhoto.enabled || featureFlags.barcode.enabled || featureFlags.voice.enabled ? (
        <View style={styles.previews}>
          <View style={styles.quickRow}>
            {featureFlags.mealPhoto.enabled ? <QuickAction icon="camera-outline" label="Scan a meal" onPress={() => openCapture("photo")} /> : null}
            {featureFlags.barcode.enabled ? <QuickAction icon="barcode-outline" label="Scan a barcode" onPress={() => openCapture("barcode")} /> : null}
            {featureFlags.voice.enabled ? <QuickAction icon="mic-outline" label="Voice" onPress={() => openCapture("voice")} /> : null}
          </View>
          <AppText variant="tiny" color={colors.muted}>{DEVELOPMENT_PREVIEW}</AppText>
        </View>
      ) : null}

      {featureFlags.water.enabled ? (
        <Card style={styles.water}>
          <View style={styles.rowBetween}>
            <AppText weight="700">Water</AppText>
            <AppText weight="700" color={dataColors.water}>
              {Math.round(log.waterMl / waterServingMl)} / {Math.round(goal.waterMl / waterServingMl)} cups
            </AppText>
          </View>
          <View style={styles.waterRow}>
            <RoundButton icon="remove" label="Remove a cup of water" onPress={() => addWater(date, -waterServingMl)} />
            <View style={styles.flex}>
              <ProgressBar value={ratio(log.waterMl, goal.waterMl)} color={dataColors.water} height={10} />
            </View>
            <RoundButton icon="add" label="Add a cup of water" onPress={() => addWater(date, waterServingMl)} />
          </View>
        </Card>
      ) : null}

      {featureFlags.exercise.enabled ? (
        <PressableScale accessibilityRole="button" onPress={() => navigation.navigate("Exercise", { date })} pressedScale={0.98}>
          <Card style={styles.mealCard}>
            <View style={styles.flex}>
              <AppText weight="700">Exercise</AppText>
              <AppText variant="small" color={colors.muted}>
                {burned > 0 ? `${exerciseMinutes(log)} minutes · ${Math.round(burned)} kcal` : "Log a workout to add it to your day"}
              </AppText>
            </View>
            <Ionicons name="chevron-forward" size={18} color={colors.subtle} />
          </Card>
        </PressableScale>
      ) : null}
    </Screen>
  );
}

/** "Tue, Nov 24" — the date line above the Today title. */
function headerDate(key: string): string {
  return fromDateKey(key).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}

function mealTypeForNow(): MealType {
  const hour = new Date().getHours();
  if (hour < 10) return "breakfast";
  if (hour < 15) return "lunch";
  if (hour < 21) return "dinner";
  return "snack";
}

function MealCard({ label, meals, onPress }: { label: string; meals: Meal[]; onPress: () => void }) {
  const entries = meals.flatMap((meal) => meal.entries);
  const calories = entries.reduce((sum, entry) => sum + entry.foodItem.nutrition.calories, 0);
  return (
    <PressableScale accessibilityRole="button" accessibilityLabel={`${label}, add food`} onPress={onPress} pressedScale={0.98}>
      <Card style={styles.mealCard}>
        <View style={styles.flex}>
          <AppText weight="700">{label}</AppText>
          <AppText variant="small" color={colors.muted} numberOfLines={1}>
            {entries.length ? entries.map((entry) => entry.foodItem.name).join(", ") : "Not logged yet"}
          </AppText>
        </View>
        {entries.length ? <AppText weight="700">{Math.round(calories).toLocaleString("en-US")} kcal</AppText> : null}
      </Card>
    </PressableScale>
  );
}

function MacroBar({ label, value, target, color }: { label: string; value: number; target: number; color: string }) {
  return (
    <View style={styles.macro}>
      <View style={styles.rowBetween}>
        <AppText variant="small" weight="700">{label}</AppText>
        <AppText variant="small" color={colors.muted}>
          {Math.round(value)} / {Math.round(target)} g
        </AppText>
      </View>
      <ProgressBar value={ratio(value, target)} color={color} height={6} />
    </View>
  );
}

function Notice({ icon, message }: { icon: keyof typeof Ionicons.glyphMap; message: string }) {
  return (
    <View style={styles.notice}>
      <Ionicons name={icon} size={16} color={colors.muted} />
      <AppText variant="small" color={colors.muted} style={styles.flex}>{message}</AppText>
    </View>
  );
}

function QuickAction({ icon, label, onPress }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void }) {
  return (
    <PressableScale accessibilityRole="button" onPress={onPress} style={styles.flex} pressedScale={0.96}>
      <Card style={styles.quickAction}>
        <Ionicons name={icon} size={24} color={colors.primary} />
        <AppText variant="small" weight="700">{label}</AppText>
      </Card>
    </PressableScale>
  );
}

function RoundButton({ icon, label, onPress }: { icon: "add" | "remove"; label: string; onPress: () => void }) {
  return (
    <PressableScale accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={styles.round} pressedScale={0.88}>
      <GradientFill gradient={gradients.action} fill />
      <Ionicons name={icon} size={20} color={colors.onPrimary} />
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  screen: { gap: spacing.lg },
  flex: { flex: 1, minWidth: 0 },
  center: { textAlign: "center" },
  stretch: { alignSelf: "stretch" },
  notice: { flexDirection: "row", alignItems: "center", gap: spacing.sm, padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.surfaceRaised },
  empty: { alignItems: "center", gap: spacing.md, paddingVertical: spacing.xxl, paddingHorizontal: spacing.xl },
  emptyMark: { width: 72, height: 72, borderRadius: 36, marginBottom: spacing.sm },
  macros: { gap: spacing.md },
  macro: { gap: spacing.xs },
  meals: { gap: spacing.md },
  mealCard: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.md },
  previews: { gap: spacing.xs },
  quickRow: { flexDirection: "row", gap: spacing.md },
  quickAction: { alignItems: "center", gap: spacing.sm },
  water: { gap: spacing.md },
  waterRow: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  round: { width: 36, height: 36, borderRadius: 18, overflow: "hidden", alignItems: "center", justifyContent: "center" }
});
