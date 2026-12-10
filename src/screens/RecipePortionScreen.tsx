import { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, TextInput, View } from "react-native";

import { AppText } from "@/components/AppText";
import { Button } from "@/components/Button";
import { Card } from "@/components/Card";
import { Overline } from "@/components/Overline";
import { Screen } from "@/components/Screen";
import { ScreenTitle } from "@/components/ScreenTitle";
import { Segmented } from "@/components/Segmented";
import { KitchenBadge } from "@/components/SourceBadge";
import { noBrowserOutline } from "@/components/TextField";
import { colors, dataColors, displayFont, radius, spacing } from "@/config/theme";
import { useDayLog } from "@/hooks/useDayLog";
import { householdKeys, useHousehold } from "@/hooks/useHousehold";
import { createClientId } from "@/repositories/diaryRepository";
import { RecipeDetail, householdRepository } from "@/repositories/householdRepository";
import { formatNumber, mealWord } from "@/services/amounts";
import { MealType } from "@/types/domain";
import { RootStackParamList } from "@/types/navigation";

type Props = NativeStackScreenProps<RootStackParamList, "RecipePortion">;
type PortionUnit = "servings" | "g";

const mealTypes: MealType[] = ["breakfast", "lunch", "dinner", "snack"];
const MAX_GRAMS = 20_000;

/** What a gram is worth, from a recipe or from a logged entry. */
type Basis = { calories: number; protein: number; carbs: number; fat: number; grams: number };

/**
 * Log a portion of a recipe (Flow 5, like B4), by servings or grams. With
 * `entryId` it edits a logged recipe portion or pot share in grams.
 */
export function RecipePortionScreen({ navigation, route }: Props) {
  const { date, recipeId: routeRecipeId, mealId, entryId } = route.params;
  const { userId } = useHousehold();
  const day = useDayLog(date);
  const editing = Boolean(mealId && entryId);
  const meal = editing ? day.log.meals.find((item) => item.id === mealId) : undefined;
  const existing = meal?.entries.find((entry) => entry.id === entryId);
  const recipeId = routeRecipeId ?? existing?.foodItem.recipeId;

  const recipe = useQuery<RecipeDetail | null>({
    queryKey: householdKeys.recipe(userId, recipeId ?? "none"),
    enabled: Boolean(userId && recipeId),
    queryFn: ({ signal }) => householdRepository.recipe(recipeId!, signal)
  });

  const [unit, setUnit] = useState<PortionUnit>(editing ? "g" : "servings");
  const [amountText, setAmountText] = useState(editing ? "" : "1");
  const [mealType, setMealType] = useState<MealType>(route.params.mealType);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const clientId = useRef(createClientId());

  const filled = useRef(false);
  useEffect(() => {
    if (filled.current || !existing) return;
    filled.current = true;
    setAmountText(formatNumber(existing.foodItem.grams ?? existing.foodItem.quantity));
  }, [existing]);

  const basis: Basis | undefined = existing
    ? {
        calories: existing.foodItem.nutrition.calories,
        protein: existing.foodItem.nutrition.proteinGrams,
        carbs: existing.foodItem.nutrition.carbGrams,
        fat: existing.foodItem.nutrition.fatGrams,
        grams: existing.foodItem.grams ?? existing.foodItem.quantity
      }
    : recipe.data
      ? {
          calories: Number(recipe.data.calorieTotal),
          protein: Number(recipe.data.nutrientTotals.protein?.amount ?? 0),
          carbs: Number(recipe.data.nutrientTotals.carbohydrate?.amount ?? 0),
          fat: Number(recipe.data.nutrientTotals.fat?.amount ?? 0),
          grams: Number(recipe.data.totalGrams)
        }
      : undefined;
  const servingGrams = recipe.data ? Number(recipe.data.totalGrams) / Number(recipe.data.servings) : undefined;
  const canUseServings = Boolean(servingGrams) && (!existing || meal?.capturedWith === "recipe");

  const amount = parseAmount(amountText);
  const grams = unit === "servings" && servingGrams ? amount * servingGrams : amount;
  const factor = basis && basis.grams > 0 ? grams / basis.grams : 0;
  const calories = basis ? basis.calories * factor : 0;

  function changeUnit(next: PortionUnit) {
    if (next === unit || !servingGrams) return;
    setUnit(next);
    setAmountText(formatNumber(next === "g" ? Math.round(amount * servingGrams) : amount / servingGrams));
  }

  async function save() {
    if (saving) return;
    if (grams <= 0 || grams > MAX_GRAMS) {
      setError("Enter an amount greater than zero.");
      return;
    }
    const rounded = Math.round(grams * 10) / 10;
    setSaving(true);
    setError(undefined);
    try {
      if (editing && entryId) {
        const updated = await day.updatePortion(entryId, { grams: rounded, mealType });
        if (updated) navigation.goBack();
        else setError("This entry is no longer in your diary.");
        return;
      }
      if (!recipe.data) return;
      await day.createRecipePortion(
        { recipeId: recipe.data.id, grams: rounded, mealType, clientId: clientId.current },
        {
          name: recipe.data.name,
          detail: `${formatNumber(rounded)} g`,
          calories,
          proteinGrams: basis ? basis.protein * factor : undefined,
          carbGrams: basis ? basis.carbs * factor : undefined,
          fatGrams: basis ? basis.fat * factor : undefined
        }
      );
      navigation.navigate("MainTabs");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "That did not save. Try again.");
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!entryId || saving) return;
    setSaving(true);
    setError(undefined);
    try {
      const updated = await day.deleteEntry(entryId);
      if (updated) navigation.goBack();
      else setError("This entry is no longer in your diary.");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "That did not delete. Try again.");
    } finally {
      setSaving(false);
    }
  }

  const title = existing?.foodItem.name ?? recipe.data?.name ?? "Recipe";
  if ((!editing && (recipe.isLoading || !recipe.data)) || (editing && !existing)) {
    const loading = editing ? day.isLoading : recipe.isLoading;
    return (
      <Screen contentStyle={styles.screen}>
        <ScreenTitle title={editing ? "Portion" : "Recipe"} onBack={() => navigation.goBack()} />
        {loading ? (
          <View style={styles.centered}>
            <ActivityIndicator color={colors.primary} />
          </View>
        ) : (
          <AppText color={colors.muted}>
            {editing ? "This entry is no longer in the diary." : "This recipe is not in your kitchen any more."}
          </AppText>
        )}
      </Screen>
    );
  }

  const potShare = meal?.capturedWith === "pot";
  return (
    <Screen contentStyle={styles.screen}>
      <ScreenTitle title={title} titleLines={2} onBack={() => navigation.goBack()} />
      <KitchenBadge
        label={
          potShare
            ? "Shared pot"
            : recipe.data && !recipe.data.author.isYou
              ? `Shared recipe · by ${recipe.data.author.name}`
              : recipe.data?.shared
                ? "Shared recipe"
                : "Your recipe"
        }
      />

      <Card style={styles.calorieCard}>
        <View style={styles.calorieRow}>
          <AppText variant="display" color={colors.primary} style={styles.calorieNumber}>
            {Math.round(calories).toLocaleString("en-US")}
          </AppText>
          <AppText color={colors.muted}>kcal</AppText>
        </View>
        {basis ? (
          <View style={styles.macroRow}>
            <MacroDot label="Protein" grams={basis.protein * factor} color={dataColors.protein} />
            <MacroDot label="Carbs" grams={basis.carbs * factor} color={dataColors.carbs} />
            <MacroDot label="Fat" grams={basis.fat * factor} color={dataColors.fat} />
          </View>
        ) : null}
      </Card>

      <View style={styles.section}>
        <Overline>Amount</Overline>
        <Card style={styles.amountCard}>
          <View style={styles.flex}>
            <TextInput
              accessibilityLabel="Amount"
              value={amountText}
              onChangeText={setAmountText}
              keyboardType="decimal-pad"
              selectTextOnFocus
              editable={!saving}
              style={[styles.amountInput, noBrowserOutline]}
            />
          </View>
          <View style={styles.chips}>
            {canUseServings ? <UnitChip label="servings" selected={unit === "servings"} onPress={() => changeUnit("servings")} /> : null}
            <UnitChip label="g" selected={unit === "g"} onPress={() => changeUnit("g")} />
          </View>
        </Card>
        {servingGrams && canUseServings ? (
          <AppText variant="small" color={colors.muted}>
            One serving is {Math.round(servingGrams).toLocaleString("en-US")} g. {unit === "servings" ? `This is ${Math.round(grams).toLocaleString("en-US")} g.` : ""}
          </AppText>
        ) : null}
      </View>

      {editing ? (
        <View style={styles.section}>
          <Overline>Meal</Overline>
          <Segmented value={mealType} onChange={setMealType} options={mealTypes.map((type) => ({ value: type, label: mealLabel(type) }))} />
        </View>
      ) : null}

      <View style={styles.note}>
        <AppText variant="small" weight="700">From the recipe's ingredients and its total weight.</AppText>
        <AppText variant="small" color={colors.muted}>Extras on top? Log them on their own so the recipe stays exact.</AppText>
      </View>

      {error ? <AppText accessibilityRole="alert" color={colors.danger}>{error}</AppText> : null}
      <Button
        label={saving ? "Saving…" : editing ? "Save changes" : `Add to ${mealWord(mealType)} · ${Math.round(calories).toLocaleString("en-US")} kcal`}
        disabled={saving}
        onPress={() => void save()}
      />
      {editing && !confirmDelete ? (
        <Button label="Delete entry" icon="trash" variant="secondary" disabled={saving} onPress={() => setConfirmDelete(true)} />
      ) : null}
      {confirmDelete ? (
        <Card style={styles.dangerCard}>
          <AppText weight="600">Remove {title} from your diary?{potShare ? " The grams go back to the pot." : ""}</AppText>
          <Button label="Confirm delete" icon="trash" variant="danger" disabled={saving} onPress={() => void remove()} />
          <Button label="Keep entry" variant="secondary" disabled={saving} onPress={() => setConfirmDelete(false)} />
        </Card>
      ) : null}
    </Screen>
  );
}

function UnitChip({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={[styles.chip, selected ? styles.chipSelected : null]}
    >
      <AppText variant="small" weight="700" color={selected ? colors.primaryDeep : colors.ink}>{label}</AppText>
    </Pressable>
  );
}

function MacroDot({ label, grams, color }: { label: string; grams: number; color: string }) {
  return (
    <View style={styles.macro}>
      <View style={[styles.dot, { backgroundColor: color }]} />
      <AppText variant="small">{label} {Math.round(grams * 10) / 10} g</AppText>
    </View>
  );
}

function parseAmount(text: string): number {
  const parsed = Number(text.trim().replace(",", "."));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function mealLabel(type: MealType) {
  return type === "snack" ? "Snacks" : type.slice(0, 1).toUpperCase() + type.slice(1);
}

const styles = StyleSheet.create({
  screen: { gap: spacing.lg },
  flex: { flex: 1, minWidth: 0 },
  centered: { alignItems: "center", padding: spacing.xl },
  section: { gap: spacing.sm },
  calorieCard: { gap: spacing.sm },
  calorieRow: { flexDirection: "row", alignItems: "baseline", gap: spacing.sm },
  calorieNumber: { fontSize: 48, lineHeight: 52 },
  macroRow: { flexDirection: "row", flexWrap: "wrap", columnGap: spacing.lg, rowGap: spacing.xs },
  macro: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  dot: { width: 8, height: 8, borderRadius: 4 },
  amountCard: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  amountInput: { minHeight: 44, color: colors.ink, fontFamily: displayFont, fontSize: 30, padding: 0 },
  chips: { flexDirection: "row", gap: spacing.sm },
  chip: {
    minHeight: 40,
    justifyContent: "center",
    borderRadius: radius.chip,
    paddingHorizontal: spacing.lg,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1.5,
    borderColor: colors.surfaceRaised
  },
  chipSelected: { backgroundColor: colors.primarySoft, borderColor: colors.primary },
  note: { gap: 2, padding: spacing.lg, borderRadius: radius.card, backgroundColor: colors.surfaceRaised },
  dangerCard: { gap: spacing.md, borderColor: colors.danger, backgroundColor: colors.dangerSoft }
});
