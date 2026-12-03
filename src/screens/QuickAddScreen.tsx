import { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";

import { AppText } from "@/components/AppText";
import { Button } from "@/components/Button";
import { Card } from "@/components/Card";
import { Overline } from "@/components/Overline";
import { Screen } from "@/components/Screen";
import { ScreenTitle } from "@/components/ScreenTitle";
import { Segmented } from "@/components/Segmented";
import { EstimateBadge } from "@/components/SourceBadge";
import { TextField } from "@/components/TextField";
import { colors, spacing } from "@/config/theme";
import { useDayLog } from "@/hooks/useDayLog";
import { QUICK_ADD_NAME, QuickAddInput } from "@/hooks/useServerDayLog";
import { formatNumber, mealWord } from "@/services/amounts";
import { MealType } from "@/types/domain";
import { RootStackParamList } from "@/types/navigation";

type Props = NativeStackScreenProps<RootStackParamList, "QuickAdd">;

const mealTypes: MealType[] = ["breakfast", "lunch", "dinner", "snack"];
const MAX_CALORIES = 20000;
const MAX_MACRO_GRAMS = 2000;

/** Quick add: calories typed in by hand, saved as an estimate. Adds a new one or edits a logged one. */
export function QuickAddScreen({ navigation, route }: Props) {
  const { date, mealId, entryId } = route.params;
  const day = useDayLog(date);
  const editing = Boolean(mealId && entryId);
  const existing = editing
    ? day.log.meals.find((meal) => meal.id === mealId)?.entries.find((entry) => entry.id === entryId)
    : undefined;

  const [name, setName] = useState(route.params.name ?? "");
  const [calories, setCalories] = useState("");
  const [protein, setProtein] = useState("");
  const [carbs, setCarbs] = useState("");
  const [fat, setFat] = useState("");
  const [mealType, setMealType] = useState<MealType>(route.params.mealType);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string>();
  const [deleteConfirmation, setDeleteConfirmation] = useState(false);
  const mutationPending = useRef(false);

  // Fill the form once from the logged entry.
  const filled = useRef(false);
  useEffect(() => {
    if (filled.current || !existing) return;
    filled.current = true;
    const { nutrition } = existing.foodItem;
    setName(existing.foodItem.name === QUICK_ADD_NAME ? "" : existing.foodItem.name);
    setCalories(formatNumber(nutrition.calories));
    setProtein(nutrition.proteinGrams > 0 ? formatNumber(nutrition.proteinGrams) : "");
    setCarbs(nutrition.carbGrams > 0 ? formatNumber(nutrition.carbGrams) : "");
    setFat(nutrition.fatGrams > 0 ? formatNumber(nutrition.fatGrams) : "");
  }, [existing]);

  function values(): QuickAddInput | string {
    const parsedCalories = parseNumber(calories);
    if (parsedCalories === undefined || parsedCalories <= 0) return "Enter the calories, as a number above zero.";
    if (parsedCalories > MAX_CALORIES) return `Calories can be ${MAX_CALORIES.toLocaleString("en-US")} at most.`;
    const macros = { proteinGrams: protein, carbohydrateGrams: carbs, fatGrams: fat };
    const parsedMacros: Partial<Record<keyof typeof macros, number>> = {};
    for (const [key, text] of Object.entries(macros) as [keyof typeof macros, string][]) {
      if (!text.trim()) continue;
      const parsed = parseNumber(text);
      if (parsed === undefined || parsed < 0 || parsed > MAX_MACRO_GRAMS) {
        return `Protein, carbs and fat must each be a number from 0 to ${MAX_MACRO_GRAMS.toLocaleString("en-US")} g.`;
      }
      parsedMacros[key] = parsed;
    }
    const trimmedName = name.trim();
    return { ...(trimmedName ? { name: trimmedName } : {}), calories: parsedCalories, ...parsedMacros, mealType };
  }

  async function save() {
    if (mutationPending.current) return;
    const input = values();
    if (typeof input === "string") {
      setError(input);
      return;
    }

    mutationPending.current = true;
    setIsSaving(true);
    setError(undefined);
    try {
      if (editing && entryId) {
        const updatedDay = await day.updateQuickAdd(entryId, input);
        if (updatedDay) navigation.goBack();
        else setError("This entry is no longer in your diary.");
        return;
      }
      await day.createQuickAdd(input);
      // Back to the tab the person came from. An entry saved offline shows there as "Not synced".
      navigation.navigate("MainTabs");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "That did not save. Try again.");
    } finally {
      mutationPending.current = false;
      setIsSaving(false);
    }
  }

  async function deleteEntry() {
    if (!entryId || mutationPending.current) return;
    mutationPending.current = true;
    setIsSaving(true);
    setError(undefined);
    try {
      const updatedDay = await day.deleteEntry(entryId);
      if (updatedDay) navigation.goBack();
      else setError("This entry is no longer in your diary.");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "That did not delete. Try again.");
    } finally {
      mutationPending.current = false;
      setIsSaving(false);
    }
  }

  if (editing && !existing) {
    return (
      <Screen contentStyle={styles.screen}>
        <ScreenTitle title="Quick add" onBack={() => navigation.goBack()} />
        {day.isLoading ? (
          <View style={styles.stateBox}>
            <ActivityIndicator color={colors.primary} />
          </View>
        ) : (
          <AppText color={colors.muted}>This entry is no longer in the diary.</AppText>
        )}
      </Screen>
    );
  }

  return (
    <Screen contentStyle={styles.screen}>
      <ScreenTitle title={editing ? "Edit quick add" : "Quick add"} onBack={() => navigation.goBack()} />

      <Card style={styles.card}>
        <TextField label="Calories" value={calories} onChangeText={setCalories} keyboardType="decimal-pad" placeholder="0" suffix="kcal" editable={!isSaving} autoFocus={!editing} />
        <TextField label="What was it? (optional)" value={name} onChangeText={setName} placeholder="Street food, a bite of cake" maxLength={80} editable={!isSaving} />
      </Card>

      <View style={styles.section}>
        <Overline>Macros (optional)</Overline>
        <Card style={styles.card}>
          <View style={styles.macroRow}>
            <TextField label="Protein" value={protein} onChangeText={setProtein} keyboardType="decimal-pad" placeholder="0" suffix="g" containerStyle={styles.macroField} editable={!isSaving} />
            <TextField label="Carbs" value={carbs} onChangeText={setCarbs} keyboardType="decimal-pad" placeholder="0" suffix="g" containerStyle={styles.macroField} editable={!isSaving} />
            <TextField label="Fat" value={fat} onChangeText={setFat} keyboardType="decimal-pad" placeholder="0" suffix="g" containerStyle={styles.macroField} editable={!isSaving} />
          </View>
          <AppText variant="tiny" color={colors.muted}>Leave these empty to log calories only.</AppText>
        </Card>
      </View>

      {editing ? (
        <View style={styles.section}>
          <Overline>Meal</Overline>
          <Segmented value={mealType} onChange={setMealType} options={mealTypes.map((type) => ({ value: type, label: mealTypeLabel(type) }))} />
        </View>
      ) : null}

      <Card style={styles.note}>
        <EstimateBadge />
        <AppText variant="small" color={colors.muted} style={styles.flex}>
          Marked as an estimate, so it never mixes with verified numbers.
        </AppText>
      </Card>

      {error ? <AppText accessibilityRole="alert" color={colors.danger}>{error}</AppText> : null}
      <Button label={isSaving ? "Saving…" : editing ? "Save changes" : `Add to ${mealWord(mealType)}`} onPress={save} disabled={isSaving} />
      {editing && !deleteConfirmation ? (
        <Button label="Delete entry" icon="trash" variant="secondary" onPress={() => setDeleteConfirmation(true)} disabled={isSaving} />
      ) : null}
      {deleteConfirmation ? (
        <Card style={styles.dangerCard}>
          <AppText weight="600">Remove this quick add from your diary?</AppText>
          <Button label="Confirm delete" icon="trash" variant="danger" onPress={deleteEntry} disabled={isSaving} />
          <Button label="Keep entry" variant="secondary" onPress={() => setDeleteConfirmation(false)} disabled={isSaving} />
        </Card>
      ) : null}
    </Screen>
  );
}

function parseNumber(text: string): number | undefined {
  const trimmed = text.trim().replace(",", ".");
  if (!trimmed) return undefined;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function mealTypeLabel(type: MealType) {
  return type === "snack" ? "Snacks" : type.slice(0, 1).toUpperCase() + type.slice(1);
}

const styles = StyleSheet.create({
  screen: { gap: spacing.lg },
  flex: { flex: 1, minWidth: 0 },
  stateBox: { alignItems: "center", paddingVertical: spacing.xl },
  section: { gap: spacing.sm },
  card: { gap: spacing.md },
  macroRow: { flexDirection: "row", gap: spacing.sm },
  macroField: { flex: 1 },
  note: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  dangerCard: { gap: spacing.md, borderColor: colors.danger, backgroundColor: colors.dangerSoft }
});
