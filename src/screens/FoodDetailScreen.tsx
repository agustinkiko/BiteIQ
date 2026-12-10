import { Ionicons } from "@expo/vector-icons";
import { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, TextInput, View } from "react-native";

import { authClient } from "@/auth/authClient";
import { AppText } from "@/components/AppText";
import { Button } from "@/components/Button";
import { Card } from "@/components/Card";
import { Overline } from "@/components/Overline";
import { Screen } from "@/components/Screen";
import { ScreenTitle } from "@/components/ScreenTitle";
import { Segmented } from "@/components/Segmented";
import { SourceBadge } from "@/components/SourceBadge";
import { noBrowserOutline } from "@/components/TextField";
import { colors, dataColors, displayFont, radius, spacing } from "@/config/theme";
import { useDayLog } from "@/hooks/useDayLog";
import { useAiSettings } from "@/hooks/usePhotoLogging";
import { createClientId } from "@/repositories/diaryRepository";
import { CookingFat, foodRepository } from "@/repositories/foodRepository";
import { formatAmount, formatNumber, mealWord } from "@/services/amounts";
import { resolveFood } from "@/services/food/resolveFood";
import { buildDatabaseMeal, findServing, previewNutrition, reprice } from "@/services/foodEntry";
import { isDevelopmentFood } from "@/services/foodSearch";
import { useAppStore } from "@/store/useAppStore";
import { DatabaseFood, MealType, NutritionEstimate, ServingOption } from "@/types/domain";
import { RootStackParamList } from "@/types/navigation";

type Props = NativeStackScreenProps<RootStackParamList, "FoodDetail">;

const mealTypes: MealType[] = ["breakfast", "lunch", "dinner", "snack"];

/**
 * One way to measure a food. "g" and "ml" count in that unit; every other
 * unit counts servings, such as "cup" or "breast".
 */
type Unit = {
  servingId: string;
  /** The chip label: "g", "ml", "cup". */
  name: string;
  /** How many of this unit make one serving: 100 for the "100 g" serving, 1 for "1 cup". */
  perServing: number;
};

/** Portion (Penpot B4): the amount, what it was cooked with, then add or save. */
export function FoodDetailScreen({ navigation, route }: Props) {
  const { mode, date, mealId, entryId, capture } = route.params;
  const userId = authClient.useSession().data?.user.id;
  const addMeal = useAppStore((state) => state.addMeal);
  const recordFoodUse = useAppStore((state) => state.recordFoodUse);
  const cacheFood = useAppStore((state) => state.cacheFood);
  const day = useDayLog(date);
  const aiReady = useAiSettings().data?.ready === true;
  const existing = mode === "edit" && mealId && entryId
    ? day.log.meals.find((item) => item.id === mealId)?.entries.find((item) => item.id === entryId)
    : undefined;

  // In edit mode the food comes from the logged entry when the route has no id.
  const foodId = route.params.foodId || existing?.foodItem.sourceFoodId;
  const initialFood = useRef(resolveFood(foodId));
  const [food, setFood] = useState(initialFood.current);
  const [detailState, setDetailState] = useState<"loading" | "ready" | "error">(
    mode === "add" && !initialFood.current ? "loading" : "ready"
  );

  const [unit, setUnit] = useState<Unit>();
  const [amountText, setAmountText] = useState("1");
  const [mealType, setMealType] = useState<MealType>(route.params.mealType);
  const [fatKey, setFatKey] = useState<string>();
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string>();
  const [deleteConfirmation, setDeleteConfirmation] = useState(false);
  const mutationPending = useRef(false);
  // The same ids go out on a retry, so a second tap never logs the food twice.
  const clientIds = useRef({ food: createClientId(), fat: createClientId() });

  useEffect(() => {
    if (!foodId || (initialFood.current && isDevelopmentFood(initialFood.current))) return;

    const controller = new AbortController();
    foodRepository
      .get(foodId, controller.signal)
      .then((loadedFood) => {
        if (controller.signal.aborted) return;
        setFood(loadedFood);
        cacheFood(loadedFood);
        setDetailState("ready");
      })
      .catch((error) => {
        if (controller.signal.aborted || (error instanceof Error && error.name === "AbortError")) return;
        if (mode === "add" && !initialFood.current) setDetailState("error");
      });

    return () => controller.abort();
  }, [cacheFood, mode, foodId]);

  // Set the amount once: from the logged entry, from a usual portion, or one default serving.
  const startingServingId = existing ? existing.foodItem.servingId : route.params.servingId;
  const startingQuantity = existing ? existing.foodItem.quantity : route.params.quantity ?? 1;
  const waitingForEntry = mode === "edit" && !existing;
  const amountSet = useRef(false);
  useEffect(() => {
    if (amountSet.current || !food || waitingForEntry) return;
    amountSet.current = true;
    const serving = findServing(food, startingServingId);
    const own = unitOf(serving);
    setUnit(unitsOf(food).find((option) => option.name === own.name) ?? own);
    setAmountText(formatNumber(startingQuantity * own.perServing));
  }, [food, startingServingId, startingQuantity, waitingForEntry]);

  const cookingFats = useQuery({
    // Under "diary" and the user id, so sign-out clears it with the diary.
    queryKey: ["diary", userId, "cooking-fats"],
    enabled: Boolean(userId) && mode === "add",
    staleTime: 60 * 60 * 1000,
    queryFn: ({ signal }) => foodRepository.cookingFats(signal)
  });
  const fats: CookingFat[] = cookingFats.data ?? [];
  const fat = fats.find((option) => option.key === fatKey);

  const amount = parseAmount(amountText);
  const quantity = unit ? roundTo(amount / unit.perServing, 4) : amount;
  const units = useMemo(() => (food ? unitsOf(food) : []), [food]);

  const nutrition: NutritionEstimate | undefined = useMemo(() => {
    if (food) return previewNutrition(food, unit?.servingId, quantity);
    if (!existing) return undefined;
    // An entry whose food is gone scales off the amounts stored on the entry.
    return reprice(existing.foodItem, undefined, undefined, quantity).nutrition;
  }, [food, unit, quantity, existing]);

  if (detailState === "loading" || (waitingForEntry && day.isLoading)) {
    return (
      <Screen>
        <ScreenTitle title="Portion" onBack={() => navigation.goBack()} />
        <View style={styles.stateBox}>
          <ActivityIndicator color={colors.primary} />
          <AppText color={colors.muted}>Loading this food…</AppText>
        </View>
      </Screen>
    );
  }

  if (detailState === "error" || !nutrition) {
    return (
      <Screen contentStyle={styles.screen}>
        <ScreenTitle title="Food not found" onBack={() => navigation.goBack()} />
        <AppText color={colors.muted}>
          {detailState === "error" ? "That food did not load. Go back and search again." : "This entry is no longer in the diary."}
        </AppText>
      </Screen>
    );
  }

  const title = food?.name || existing?.foodItem.name || "Food";
  const brand = food?.brand || existing?.foodItem.brand;
  const totalCalories = Math.round(nutrition.calories) + (fat ? Math.round(fat.calories) : 0);

  function changeUnit(next: Unit) {
    if (!food || !unit || next.name === unit.name) return;
    // Keep the same amount of food: 1 cup becomes 158 g, not 1 g.
    const weight = (amount / unit.perServing) * findServing(food, unit.servingId).grams;
    const converted = (weight / findServing(food, next.servingId).grams) * next.perServing;
    setUnit(next);
    setAmountText(formatNumber(converted >= 10 ? Math.round(converted) : converted));
  }

  async function save() {
    if (mutationPending.current) return;
    setSaveError(undefined);
    if (amount <= 0) {
      setSaveError("Enter an amount greater than zero.");
      return;
    }

    mutationPending.current = true;
    setIsSaving(true);
    try {
      if (mode === "add" && food) {
        if (isDevelopmentFood(food)) {
          addMeal(buildDatabaseMeal(food, unit?.servingId, quantity, mealType, date), date);
          recordFoodUse(food.id);
          navigation.goBack();
          return;
        }
        if (!unit) {
          setSaveError("Choose a unit before you add this food.");
          return;
        }
        await day.createEntry(
          {
            foodId: food.id,
            servingId: unit.servingId,
            quantity,
            mealType,
            clientId: clientIds.current.food,
            ...(capture ? { captureMethod: capture } : {})
          },
          {
            name: food.name,
            detail: formatAmount(quantity, findServing(food, unit.servingId).label),
            calories: nutrition?.calories ?? 0,
            proteinGrams: nutrition?.proteinGrams,
            carbGrams: nutrition?.carbGrams,
            fatGrams: nutrition?.fatGrams
          }
        );
        if (fat) {
          try {
            await day.createEntry(
              { foodId: fat.food.id, servingId: fat.servingId, quantity: fat.quantity, mealType, clientId: clientIds.current.fat },
              { name: fat.food.name, detail: fat.detail, calories: fat.calories, ...fatMacros(fat) }
            );
          } catch {
            setSaveError(`${food.name} is in your diary. The ${fat.detail} was not added. Try again.`);
            return;
          }
        }
        // Back to the tab the person came from. An entry saved offline shows there as "Not synced".
        navigation.navigate("MainTabs");
        return;
      }

      if (mode === "edit" && existing && entryId) {
        const servingId = unit?.servingId || existing.foodItem.servingId;
        if (!existing.foodItem.sourceFoodId || !servingId) {
          setSaveError("That food is no longer available. Delete this entry and add it again.");
          return;
        }
        const updatedDay = await day.updateEntry(entryId, {
          foodId: existing.foodItem.sourceFoodId,
          servingId,
          quantity,
          mealType
        });
        if (updatedDay) navigation.goBack();
        else setSaveError("This entry is no longer in your diary.");
      }
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "That did not save. Try again.");
    } finally {
      mutationPending.current = false;
      setIsSaving(false);
    }
  }

  async function deleteEntry() {
    if (!entryId || mutationPending.current) return;
    mutationPending.current = true;
    setIsSaving(true);
    setSaveError(undefined);
    try {
      const updatedDay = await day.deleteEntry(entryId);
      if (updatedDay) navigation.goBack();
      else setSaveError("This entry is no longer in your diary.");
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "That did not delete. Try again.");
    } finally {
      mutationPending.current = false;
      setIsSaving(false);
    }
  }

  return (
    <Screen contentStyle={styles.screen}>
      <ScreenTitle title={title} subtitle={brand} titleLines={2} onBack={() => navigation.goBack()} />
      {food ? <SourceBadge food={food} long /> : null}

      <Card style={styles.calorieCard}>
        <View style={styles.calorieRow}>
          <AppText variant="display" color={colors.primary} style={styles.calorieNumber}>
            {Math.round(nutrition.calories).toLocaleString("en-US")}
          </AppText>
          <AppText color={colors.muted}>kcal</AppText>
        </View>
        <View style={styles.macroRow}>
          <MacroDot label="Protein" grams={nutrition.proteinGrams} color={dataColors.protein} />
          <MacroDot label="Carbs" grams={nutrition.carbGrams} color={dataColors.carbs} />
          <MacroDot label="Fat" grams={nutrition.fatGrams} color={dataColors.fat} />
        </View>
      </Card>

      <View style={styles.section}>
        <Overline>Amount</Overline>
        <Card style={styles.amountCard}>
          {/* On the web a bare input paints under the card's gradient. The wrapping View lifts it above. */}
          <View>
            <TextInput
              accessibilityLabel="Amount"
              value={amountText}
              onChangeText={setAmountText}
              keyboardType="decimal-pad"
              editable={!isSaving}
              selectTextOnFocus
              selectionColor={colors.primary}
              style={[styles.amountInput, noBrowserOutline]}
            />
          </View>
          {food ? (
            <View style={styles.chips}>
              {units.map((option) => (
                <Chip key={option.servingId} label={option.name} selected={option.name === unit?.name} onPress={() => changeUnit(option)} />
              ))}
            </View>
          ) : (
            <AppText color={colors.muted}>× {existing?.foodItem.servingSize || "1 serving"}</AppText>
          )}
        </Card>
      </View>

      {mode === "add" && fats.length > 0 ? (
        <View style={styles.section}>
          <Overline>Cooked with?</Overline>
          <AppText variant="small" color={colors.muted}>Hidden oil is the biggest source of under-counting.</AppText>
          <View style={styles.chips}>
            <Chip label="None" selected={!fat} onPress={() => setFatKey(undefined)} />
            {fats.map((option) => (
              <Chip key={option.key} label={option.label} selected={option.key === fatKey} onPress={() => setFatKey(option.key)} />
            ))}
          </View>
          {fat ? (
            <AppText weight="700">+ {Math.round(fat.calories)} kcal from {fat.detail}</AppText>
          ) : null}
        </View>
      ) : null}

      {mode === "edit" ? (
        <View style={styles.section}>
          <Overline>Meal</Overline>
          <Segmented
            value={mealType}
            onChange={setMealType}
            options={mealTypes.map((type) => ({ value: type, label: mealTypeLabel(type) }))}
          />
        </View>
      ) : null}

      <Card style={styles.facts}>
        <FactRow label="Saturated fat" value={grams(nutrition.saturatedFatGrams)} />
        <FactRow label="Fiber" value={grams(nutrition.fiberGrams)} />
        <FactRow label="Sugars" value={grams(nutrition.sugarGrams)} />
        <FactRow label="Sodium" value={milligrams(nutrition.sodiumMg)} />
        <FactRow label="Cholesterol" value={milligrams(nutrition.cholesterolMg)} />
        <FactRow label="Potassium" value={milligrams(nutrition.potassiumMg)} last />
        <AppText variant="tiny" color={colors.muted}>
          A value the source does not give shows as “Not reported”, never as zero.
        </AppText>
      </Card>

      {food?.source === "openfoodfacts" ? (
        <View style={styles.openData}>
          <Ionicons name="information-circle-outline" size={18} color={colors.muted} />
          <View style={styles.flex}>
            <AppText variant="small" weight="700">Open data from Open Food Facts (ODbL)</AppText>
            <AppText variant="small" color={colors.muted}>Filled in by volunteers. Check it against the package.</AppText>
          </View>
        </View>
      ) : null}

      {saveError ? <AppText accessibilityRole="alert" color={colors.danger}>{saveError}</AppText> : null}
      <Button
        label={
          isSaving
            ? "Saving…"
            : mode === "add"
              ? `Add to ${mealWord(mealType)} · ${totalCalories.toLocaleString("en-US")} kcal`
              : "Save changes"
        }
        onPress={save}
        disabled={isSaving}
      />
      {mode === "add" && capture === "barcode" && aiReady ? (
        <Pressable
          accessibilityRole="button"
          hitSlop={8}
          style={styles.labelLink}
          onPress={() => navigation.replace("PhotoCapture", { mealType, date, mode: "label" })}
        >
          <AppText weight="700" color={colors.primary}>Label looks different? Scan the label</AppText>
        </Pressable>
      ) : null}
      {mode === "edit" && !deleteConfirmation ? (
        <Button label="Delete entry" icon="trash" variant="secondary" onPress={() => setDeleteConfirmation(true)} disabled={isSaving} />
      ) : null}
      {deleteConfirmation ? (
        <Card style={styles.dangerCard}>
          <AppText weight="600">Remove {title} from your diary?</AppText>
          <Button label="Confirm delete" icon="trash" variant="danger" onPress={deleteEntry} disabled={isSaving} />
          <Button label="Keep entry" variant="secondary" onPress={() => setDeleteConfirmation(false)} disabled={isSaving} />
        </Card>
      ) : null}
    </Screen>
  );
}

function unitOf(serving: ServingOption): Unit {
  const metric = /^(\d+(?:\.\d+)?)\s?(g|ml)$/i.exec(serving.label.trim());
  return metric
    ? { servingId: serving.id, name: metric[2].toLowerCase(), perServing: Number(metric[1]) }
    : { servingId: serving.id, name: serving.label.replace(/^1\s+/, ""), perServing: 1 };
}

/**
 * One chip per unit name. Two weight servings, "100 g" and "150 g", make one
 * "g" chip. It counts in the 100 g serving when there is one, because 200 g
 * is exactly 2 of those and is not exactly 1.3333 of a 150 g serving.
 */
function unitsOf(food: DatabaseFood): Unit[] {
  const units: Unit[] = [];
  for (const serving of food.servings) {
    const unit = unitOf(serving);
    const known = units.findIndex((other) => other.name === unit.name);
    if (known === -1) units.push(unit);
    else if (unit.perServing === 100) units[known] = unit;
  }
  return units;
}

function fatMacros(fat: CookingFat) {
  const nutrition = previewNutrition(fat.food, fat.servingId, fat.quantity);
  return { proteinGrams: nutrition.proteinGrams, carbGrams: nutrition.carbGrams, fatGrams: nutrition.fatGrams };
}

function MacroDot({ label, grams: value, color }: { label: string; grams: number; color: string }) {
  return (
    <View style={styles.macro}>
      <View style={[styles.dot, { backgroundColor: color }]} />
      <AppText variant="small">{label} {roundTo(value, 1)} g</AppText>
    </View>
  );
}

function Chip({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => [styles.chip, selected ? styles.chipSelected : null, pressed ? styles.pressed : null]}
    >
      <AppText variant="small" weight="700" color={selected ? colors.primaryDeep : colors.ink}>{label}</AppText>
    </Pressable>
  );
}

function FactRow({ label, value, last }: { label: string; value: string; last?: boolean }) {
  return (
    <View style={[styles.factRow, last ? styles.factLast : null]}>
      <AppText color={colors.muted}>{label}</AppText>
      <AppText weight="600">{value}</AppText>
    </View>
  );
}

function grams(value: number | undefined) {
  return value === undefined ? "Not reported" : `${roundTo(value, 1)} g`;
}

function milligrams(value: number | undefined) {
  return value === undefined ? "Not reported" : `${Math.round(value)} mg`;
}

function roundTo(value: number, decimals: number) {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function parseAmount(text: string) {
  const parsed = Number(text.replace(",", "."));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function mealTypeLabel(type: MealType) {
  return type === "snack" ? "Snacks" : type.slice(0, 1).toUpperCase() + type.slice(1);
}

const styles = StyleSheet.create({
  screen: { gap: spacing.lg },
  stateBox: { alignItems: "center", gap: spacing.md, paddingVertical: spacing.xl },
  section: { gap: spacing.sm },
  calorieCard: { gap: spacing.sm },
  calorieRow: { flexDirection: "row", alignItems: "baseline", gap: spacing.sm },
  calorieNumber: { fontSize: 48, lineHeight: 52 },
  macroRow: { flexDirection: "row", flexWrap: "wrap", columnGap: spacing.lg, rowGap: spacing.xs },
  macro: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  dot: { width: 8, height: 8, borderRadius: 4 },
  amountCard: { gap: spacing.md },
  amountInput: {
    minHeight: 44,
    color: colors.ink,
    fontFamily: displayFont,
    fontSize: 30,
    padding: 0
  },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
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
  pressed: { opacity: 0.7 },
  facts: { gap: spacing.xs },
  factRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: spacing.md,
    paddingVertical: spacing.xs + 2,
    borderBottomWidth: 1,
    borderBottomColor: colors.border
  },
  factLast: { borderBottomWidth: 0, marginBottom: spacing.xs },
  flex: { flex: 1, minWidth: 0 },
  openData: { flexDirection: "row", gap: spacing.md, padding: spacing.lg, borderRadius: radius.lg, backgroundColor: colors.surfaceRaised },
  labelLink: { alignSelf: "center", paddingVertical: spacing.sm },
  dangerCard: { gap: spacing.md, borderColor: colors.danger, backgroundColor: colors.dangerSoft }
});
