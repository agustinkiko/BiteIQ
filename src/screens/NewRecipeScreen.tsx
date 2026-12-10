import { Ionicons } from "@expo/vector-icons";
import { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, TextInput, View } from "react-native";

import { AppText } from "@/components/AppText";
import { Button } from "@/components/Button";
import { Card } from "@/components/Card";
import { GradientFill } from "@/components/GradientFill";
import { Overline } from "@/components/Overline";
import { Screen } from "@/components/Screen";
import { ScreenTitle } from "@/components/ScreenTitle";
import { SourceBadge } from "@/components/SourceBadge";
import { TextField, noBrowserOutline } from "@/components/TextField";
import { colors, displayFont, fonts, gradients, radius, spacing } from "@/config/theme";
import { useHousehold, useRefreshHousehold } from "@/hooks/useHousehold";
import { createClientId } from "@/repositories/diaryRepository";
import { foodRepository } from "@/repositories/foodRepository";
import { RecipeDetail, householdRepository } from "@/repositories/householdRepository";
import { formatAmount, formatNumber } from "@/services/amounts";
import { todayKey } from "@/services/dates";
import { findServing, previewNutrition } from "@/services/foodEntry";
import { Unit, unitsOf } from "@/services/foodUnits";
import { mealTypeForNow } from "@/services/meals";
import { DatabaseFood } from "@/types/domain";
import { RootStackParamList } from "@/types/navigation";

type Props = NativeStackScreenProps<RootStackParamList, "NewRecipe">;

type Step = "name" | "ingredients" | "servings" | "saved";

/** One ingredient while the recipe is being built. */
type Ingredient = {
  key: string;
  food: DatabaseFood;
  servingId: string;
  /** How many of the serving. */
  quantity: number;
  /** "300 g", "2 cups". */
  label: string;
  grams: number;
  calories: number;
};

const DEBOUNCE_MS = 250;
const MAX_SERVINGS = 1000;
const MAX_GRAMS = 100_000;

/**
 * New recipe (Flow 5), in the Shared Table style. Penpot has no recipe board,
 * so the steps follow the flow map: name, ingredients, servings and weight,
 * then saved and shared.
 */
export function NewRecipeScreen({ navigation, route }: Props) {
  const { household } = useHousehold();
  const refreshHousehold = useRefreshHousehold();
  const [step, setStep] = useState<Step>("name");
  const [name, setName] = useState(route.params?.name ?? "");
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [servingsText, setServingsText] = useState("4");
  const [weightText, setWeightText] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState<RecipeDetail>();
  // The same id goes out on a retry, so a second tap never saves the recipe twice.
  const clientId = useRef(createClientId());

  const rawGrams = ingredients.reduce((sum, item) => sum + item.grams, 0);
  const rawCalories = ingredients.reduce((sum, item) => sum + item.calories, 0);
  const servings = parsePositive(servingsText);
  const totalGrams = parsePositive(weightText);

  function back() {
    if (step === "ingredients") setStep("name");
    else if (step === "servings") setStep("ingredients");
    else navigation.goBack();
  }

  function toServings() {
    // Start from the raw weight. Weighing it cooked is better, and the note says so.
    if (!weightText) setWeightText(String(Math.round(rawGrams)));
    setStep("servings");
  }

  async function save() {
    if (saving) return;
    if (!servings || servings > MAX_SERVINGS) {
      setError(`Enter the number of servings, from 1 to ${MAX_SERVINGS}.`);
      return;
    }
    if (!totalGrams || totalGrams > MAX_GRAMS) {
      setError("Enter what the whole recipe weighs, in grams.");
      return;
    }
    setSaving(true);
    setError(undefined);
    try {
      const recipe = await householdRepository.createRecipe({
        clientId: clientId.current,
        name: name.trim(),
        servings,
        totalGrams,
        ingredients: ingredients.map((item) => ({
          foodId: item.food.id,
          servingId: item.servingId,
          quantity: Math.round(item.quantity * 10_000) / 10_000
        }))
      });
      void refreshHousehold();
      setSaved(recipe);
      setStep("saved");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "The recipe was not saved. Try again.");
    } finally {
      setSaving(false);
    }
  }

  const sharedWith = household && household.members.length > 1 ? household.name : undefined;

  if (step === "saved" && saved) {
    const date = route.params?.date ?? todayKey();
    const mealType = route.params?.mealType ?? mealTypeForNow();
    return (
      <Screen contentStyle={styles.screen}>
        <ScreenTitle title={saved.shared ? "Saved & shared" : "Saved"} onBack={() => navigation.goBack()} />
        <View style={styles.hero}>
          <GradientFill gradient={gradients.sunset} fill />
          <AppText variant="title" color={colors.onPrimary}>{saved.name}</AppText>
          <AppText color={colors.onSunsetMuted}>
            {Math.round(Number(saved.calorieTotal) / Number(saved.servings)).toLocaleString("en-US")} kcal a serving · {formatNumber(Number(saved.servings))} servings · {saved.ingredientCount} {saved.ingredientCount === 1 ? "ingredient" : "ingredients"}
          </AppText>
        </View>
        <View style={saved.shared ? styles.sharedNote : styles.privateNote}>
          <Ionicons name={saved.shared ? "people-outline" : "lock-closed-outline"} size={18} color={saved.shared ? colors.primaryDeep : colors.successDeep} />
          <AppText variant="small" style={styles.flex}>
            {saved.shared
              ? sharedWith
                ? `Shared with ${sharedWith}. Everyone there can log it or cook it as a pot.`
                : "Shared with your kitchen. People you invite can log it too."
              : "Saved for you only. Join or start a kitchen to share it."}
          </AppText>
        </View>
        <Button label="Log a portion" onPress={() => navigation.replace("RecipePortion", { recipeId: saved.id, date, mealType })} />
        {household ? (
          <Button label="Cook it as a shared pot" variant="secondary" onPress={() => navigation.replace("NewPot", { recipeId: saved.id })} />
        ) : null}
        <Button label="Done" variant="ghost" onPress={() => navigation.goBack()} />
      </Screen>
    );
  }

  return (
    <Screen contentStyle={styles.screen}>
      <ScreenTitle
        title={step === "name" ? "New recipe" : step === "ingredients" ? "Add ingredients" : "Servings & weight"}
        subtitle={step === "name" ? undefined : name.trim()}
        onBack={back}
      />
      <StepDots step={step} />

      {step === "name" ? (
        <>
          <TextField label="Recipe name" value={name} onChangeText={setName} placeholder="Grandma's adobo" maxLength={80} autoFocus />
          <AppText variant="small" color={colors.muted}>
            {household
              ? "Recipes you save are shared with your kitchen. Diaries never are."
              : "Recipes you save are yours. Join a kitchen to share them."}
          </AppText>
          <Button label="Next: ingredients" disabled={!name.trim()} onPress={() => setStep("ingredients")} />
        </>
      ) : null}

      {step === "ingredients" ? (
        <>
          {ingredients.length > 0 ? (
            <View style={styles.section}>
              <Overline>Ingredients</Overline>
              <Card style={styles.list}>
                {ingredients.map((item, index) => (
                  <View key={item.key} style={[styles.row, index > 0 ? styles.divider : null]}>
                    <AppText weight="600" numberOfLines={1} style={styles.flex}>{item.food.name}</AppText>
                    <AppText variant="small" color={colors.muted}>{item.label}</AppText>
                    <AppText weight="700">{Math.round(item.calories).toLocaleString("en-US")} kcal</AppText>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Remove ${item.food.name}`}
                      hitSlop={8}
                      onPress={() => setIngredients((list) => list.filter((other) => other.key !== item.key))}
                    >
                      <Ionicons name="close" size={18} color={colors.subtle} />
                    </Pressable>
                  </View>
                ))}
                <View style={[styles.row, styles.divider, styles.totalRow]}>
                  <AppText weight="700" style={styles.flex}>Raw total</AppText>
                  <AppText weight="700">{Math.round(rawCalories).toLocaleString("en-US")} kcal</AppText>
                </View>
              </Card>
            </View>
          ) : null}

          <IngredientPicker onAdd={(item) => setIngredients((list) => [...list, item])} />

          <Button label="Next: servings & weight" disabled={ingredients.length === 0} onPress={toServings} />
        </>
      ) : null}

      {step === "servings" ? (
        <>
          <Card style={styles.stack}>
            <TextField label="Servings" value={servingsText} onChangeText={setServingsText} keyboardType="decimal-pad" suffix="servings" />
            <TextField label="Total weight" value={weightText} onChangeText={setWeightText} keyboardType="decimal-pad" suffix="g" />
            <AppText variant="small" color={colors.muted}>
              The raw ingredients weigh {Math.round(rawGrams).toLocaleString("en-US")} g. Weigh the dish when it's ready, minus the pot, so a portion in grams is right.
            </AppText>
          </Card>
          {servings && totalGrams ? (
            <View style={styles.preview}>
              <AppText variant="display" color={colors.primary} style={styles.previewNumber}>
                {Math.round(rawCalories / servings).toLocaleString("en-US")}
              </AppText>
              <AppText color={colors.muted}>
                kcal a serving · {Math.round(totalGrams / servings).toLocaleString("en-US")} g
              </AppText>
            </View>
          ) : null}
          {error ? <AppText accessibilityRole="alert" color={colors.danger}>{error}</AppText> : null}
          <Button label={saving ? "Saving…" : household ? "Save & share" : "Save recipe"} disabled={saving} onPress={() => void save()} />
        </>
      ) : null}
    </Screen>
  );
}

/** Food search and portion picking for one ingredient, inline. */
function IngredientPicker({ onAdd }: { onAdd: (item: Ingredient) => void }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<DatabaseFood[]>([]);
  const [state, setState] = useState<"idle" | "searching" | "done" | "down">("idle");
  const [food, setFood] = useState<DatabaseFood>();
  const [unit, setUnit] = useState<Unit>();
  const [amountText, setAmountText] = useState("");
  const trimmed = query.trim();

  useEffect(() => {
    if (trimmed.length < 2) {
      setResults([]);
      setState("idle");
      return;
    }
    const controller = new AbortController();
    setState("searching");
    const timer = setTimeout(async () => {
      try {
        const result = await foodRepository.search(trimmed, controller.signal);
        if (controller.signal.aborted) return;
        setResults(result.foods.slice(0, 8));
        setState(result.warnings.length > 0 ? "down" : "done");
      } catch {
        if (!controller.signal.aborted) setState("down");
      }
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [trimmed]);

  function pick(next: DatabaseFood) {
    const first = unitsOf(next)[0];
    setFood(next);
    setUnit(first);
    setAmountText(first ? formatNumber(first.perServing) : "1");
  }

  const amount = parsePositive(amountText) ?? 0;
  const quantity = unit ? amount / unit.perServing : 0;
  const nutrition = food && unit ? previewNutrition(food, unit.servingId, quantity) : undefined;

  function add() {
    if (!food || !unit || quantity <= 0 || !nutrition) return;
    const serving = findServing(food, unit.servingId);
    onAdd({
      key: createClientId(),
      food,
      servingId: unit.servingId,
      quantity,
      label: formatAmount(quantity, serving.label),
      grams: serving.grams * quantity,
      calories: nutrition.calories
    });
    setFood(undefined);
    setQuery("");
  }

  if (food) {
    return (
      <Card style={styles.stack}>
        <View style={styles.rowTop}>
          <View style={styles.flex}>
            <AppText weight="700" numberOfLines={2}>{food.name}</AppText>
            <SourceBadge food={food} />
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel="Pick another food" hitSlop={8} onPress={() => setFood(undefined)}>
            <Ionicons name="close" size={20} color={colors.muted} />
          </Pressable>
        </View>
        <View>
          <TextInput
            accessibilityLabel="Ingredient amount"
            value={amountText}
            onChangeText={setAmountText}
            keyboardType="decimal-pad"
            selectTextOnFocus
            style={[styles.amountInput, noBrowserOutline]}
          />
        </View>
        <View style={styles.chips}>
          {unitsOf(food).map((option) => (
            <Pressable
              key={option.servingId}
              accessibilityRole="button"
              accessibilityLabel={option.name}
              accessibilityState={{ selected: option.name === unit?.name }}
              onPress={() => {
                setUnit(option);
                setAmountText(formatNumber(option.perServing));
              }}
              style={[styles.chip, option.name === unit?.name ? styles.chipSelected : null]}
            >
              <AppText variant="small" weight="700" color={option.name === unit?.name ? colors.primaryDeep : colors.ink}>{option.name}</AppText>
            </Pressable>
          ))}
        </View>
        <AppText weight="700">{nutrition ? `${Math.round(nutrition.calories).toLocaleString("en-US")} kcal` : "Enter an amount"}</AppText>
        <Button label="Add ingredient" icon="add" disabled={!nutrition || quantity <= 0} onPress={add} style={styles.inCard} />
      </Card>
    );
  }

  return (
    <View style={styles.section}>
      <Overline>Add an ingredient</Overline>
      <View style={styles.search}>
        <Ionicons name="search" size={20} color={colors.muted} />
        <TextInput
          accessibilityLabel="Search ingredients"
          value={query}
          onChangeText={setQuery}
          placeholder="Search foods"
          placeholderTextColor={colors.subtle}
          autoCorrect={false}
          style={[styles.searchInput, noBrowserOutline]}
        />
        {state === "searching" ? <ActivityIndicator color={colors.primary} size="small" /> : null}
      </View>
      {state === "down" ? (
        <AppText variant="small" color={colors.muted}>Food search isn't answering. Try again in a moment.</AppText>
      ) : null}
      {state === "done" && results.length === 0 ? (
        <AppText variant="small" color={colors.muted}>No match for “{trimmed}”. Try a simpler word.</AppText>
      ) : null}
      {results.length > 0 ? (
        <Card style={styles.list}>
          {results.map((result, index) => (
            <Pressable
              key={result.id}
              accessibilityRole="button"
              accessibilityLabel={result.name}
              onPress={() => pick(result)}
              style={[styles.row, index > 0 ? styles.divider : null]}
            >
              <View style={styles.flex}>
                <AppText weight="600" numberOfLines={1}>{result.name}</AppText>
                <AppText variant="small" color={colors.muted} numberOfLines={1}>
                  {result.servings[0]?.label} · {Math.round(previewNutrition(result, result.servings[0]?.id, 1).calories)} kcal
                </AppText>
              </View>
              <Ionicons name="add-circle-outline" size={22} color={colors.primary} />
            </Pressable>
          ))}
        </Card>
      ) : null}
    </View>
  );
}

function StepDots({ step }: { step: Step }) {
  const index = ["name", "ingredients", "servings"].indexOf(step);
  return (
    <View style={styles.dots} accessibilityRole="progressbar" accessibilityValue={{ min: 1, max: 3, now: index + 1 }}>
      {[0, 1, 2].map((dot) => (
        <View key={dot} style={styles.dot}>
          {dot <= index ? <GradientFill gradient={gradients.action} fill /> : null}
        </View>
      ))}
    </View>
  );
}

function parsePositive(text: string): number | undefined {
  const parsed = Number(text.trim().replace(",", "."));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

const styles = StyleSheet.create({
  screen: { gap: spacing.lg },
  flex: { flex: 1, minWidth: 0 },
  section: { gap: spacing.sm },
  stack: { gap: spacing.md },
  list: { paddingVertical: 0 },
  row: { minHeight: 52, paddingVertical: spacing.md, flexDirection: "row", alignItems: "center", gap: spacing.md },
  rowTop: { flexDirection: "row", alignItems: "flex-start", gap: spacing.md },
  divider: { borderTopWidth: 1, borderTopColor: colors.border },
  totalRow: { marginHorizontal: -spacing.lg, paddingHorizontal: spacing.lg, backgroundColor: colors.surfaceRaised },
  hero: { borderRadius: radius.card, overflow: "hidden", padding: spacing.xl, gap: spacing.sm },
  sharedNote: { flexDirection: "row", gap: spacing.md, padding: spacing.lg, borderRadius: radius.card, backgroundColor: colors.primarySoft },
  privateNote: { flexDirection: "row", gap: spacing.md, padding: spacing.lg, borderRadius: radius.card, backgroundColor: colors.successSoft },
  preview: { flexDirection: "row", alignItems: "baseline", gap: spacing.sm },
  previewNumber: { fontSize: 44, lineHeight: 50 },
  dots: { flexDirection: "row", gap: 6 },
  dot: { flex: 1, height: 6, borderRadius: radius.pill, overflow: "hidden", backgroundColor: colors.track },
  search: {
    minHeight: 48,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.lg,
    backgroundColor: colors.surface,
    borderWidth: 1.5,
    borderColor: colors.border,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm
  },
  searchInput: { flex: 1, minWidth: 0, color: colors.ink, fontFamily: fonts["500"], fontSize: 16, paddingVertical: spacing.sm },
  amountInput: { minHeight: 44, color: colors.ink, fontFamily: displayFont, fontSize: 30, padding: 0 },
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
  inCard: { minHeight: 44 }
});

