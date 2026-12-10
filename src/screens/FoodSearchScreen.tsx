import { Ionicons } from "@expo/vector-icons";
import { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useQuery } from "@tanstack/react-query";
import { ReactNode, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, TextInput, View } from "react-native";

import { authClient } from "@/auth/authClient";
import { AppText } from "@/components/AppText";
import { Button } from "@/components/Button";
import { Card } from "@/components/Card";
import { GradientFill } from "@/components/GradientFill";
import { PressableScale } from "@/components/motion";
import { Overline } from "@/components/Overline";
import { Screen } from "@/components/Screen";
import { ScreenTitle } from "@/components/ScreenTitle";
import { EstimateBadge, KitchenBadge, SourceBadge } from "@/components/SourceBadge";
import { noBrowserOutline } from "@/components/TextField";
import { featureFlags } from "@/config/features";
import { colors, fonts, gradients, radius, spacing } from "@/config/theme";
import { useDayLog } from "@/hooks/useDayLog";
import { useRecipes } from "@/hooks/useHousehold";
import { createClientId } from "@/repositories/diaryRepository";
import { FoodPortion, foodRepository } from "@/repositories/foodRepository";
import { Recipe } from "@/repositories/householdRepository";
import { formatAmount, mealPlural, mealWord } from "@/services/amounts";
import { previewNutrition } from "@/services/foodEntry";
import { useAppStore } from "@/store/useAppStore";
import { DatabaseFood } from "@/types/domain";
import { RootStackParamList } from "@/types/navigation";

type Props = NativeStackScreenProps<RootStackParamList, "FoodSearch">;

const DEBOUNCE_MS = 250;
const MIN_QUERY_LENGTH = 2;

type SearchState =
  | { status: "idle" }
  | { status: "searching" }
  /** The search did not run, or the food database did not answer. */
  | { status: "down"; foods: DatabaseFood[] }
  | { status: "done"; foods: DatabaseFood[] };

/**
 * Add to a meal (Penpot B3), with its two dead ends: no match (E2) and food
 * search down (E4). With no search text it lists the person's usual foods for
 * this meal. One tap on + logs the usual portion.
 */
export function FoodSearchScreen({ navigation, route }: Props) {
  const { mealType, date } = route.params;
  const userId = authClient.useSession().data?.user.id;
  const day = useDayLog(date);
  const cacheFood = useAppStore((state) => state.cacheFood);
  const [query, setQuery] = useState("");
  const [focused, setFocused] = useState(false);
  const [search, setSearch] = useState<SearchState>({ status: "idle" });
  const [attempt, setAttempt] = useState(0);
  const [savingFoodId, setSavingFoodId] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const trimmed = query.trim();
  const meal = mealWord(mealType);
  const meals = mealPlural(mealType);

  const usualFoods = useQuery({
    // Under "diary" and the user id, so sign-out clears it with the diary.
    queryKey: ["diary", userId, "usual-foods", mealType],
    enabled: Boolean(userId),
    queryFn: ({ signal }) => foodRepository.usual(mealType, signal)
  });
  const usual: FoodPortion[] = usualFoods.data?.usual ?? [];
  const recipes = useRecipes();
  const recipeList: Recipe[] = recipes.data ?? [];
  const needle = trimmed.toLowerCase();
  const matchingRecipes = needle.length >= MIN_QUERY_LENGTH ? recipeList.filter((recipe) => recipe.name.toLowerCase().includes(needle)) : [];
  const recent: FoodPortion[] = usualFoods.data?.recent ?? [];

  // Typing does not send a request per key. Each new search cancels the one in flight.
  const abortRef = useRef<AbortController>();
  useEffect(() => {
    abortRef.current?.abort();
    if (trimmed.length < MIN_QUERY_LENGTH) {
      setSearch({ status: "idle" });
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setSearch({ status: "searching" });
    const timer = setTimeout(async () => {
      try {
        const result = await foodRepository.search(trimmed, controller.signal);
        if (controller.signal.aborted) return;
        setSearch({ status: result.warnings.length > 0 ? "down" : "done", foods: result.foods });
      } catch (error) {
        if (controller.signal.aborted || (error instanceof Error && error.name === "AbortError")) return;
        setSearch({ status: "down", foods: [] });
      }
    }, DEBOUNCE_MS);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [trimmed, attempt]);

  function openFood(food: DatabaseFood, portion?: FoodPortion) {
    // Cache before navigating so the portion screen can show the food at once.
    cacheFood(food);
    navigation.navigate("FoodDetail", {
      mode: "add",
      date,
      mealType,
      foodId: food.id,
      ...(portion ? { servingId: portion.servingId, quantity: portion.quantity } : {})
    });
  }

  // A failed add keeps its id, so the next tap on the same food retries it and cannot log it twice.
  const retryIds = useRef(new Map<string, string>());
  async function logUsualPortion(portion: FoodPortion) {
    if (savingFoodId) return;
    setSavingFoodId(portion.food.id);
    setNotice(undefined);
    const clientId = retryIds.current.get(portion.food.id) ?? createClientId();
    retryIds.current.set(portion.food.id, clientId);
    try {
      const nutrition = previewNutrition(portion.food, portion.servingId, portion.quantity);
      const result = await day.createEntry(
        { foodId: portion.food.id, servingId: portion.servingId, quantity: portion.quantity, mealType, clientId },
        {
          name: portion.food.name,
          detail: formatAmount(portion.quantity, portion.servingLabel),
          calories: portion.calories,
          proteinGrams: nutrition.proteinGrams,
          carbGrams: nutrition.carbGrams,
          fatGrams: nutrition.fatGrams
        }
      );
      retryIds.current.delete(portion.food.id);
      setNotice(
        result.queued
          ? `${portion.food.name} is saved on this phone. It syncs when you're back online.`
          : `Added ${portion.food.name} to ${meal}.`
      );
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "That food was not added. Try again.");
    } finally {
      setSavingFoodId(undefined);
    }
  }

  function openRecipe(recipe: Recipe) {
    navigation.navigate("RecipePortion", { recipeId: recipe.id, date, mealType });
  }

  function openQuickAdd(name?: string) {
    navigation.navigate("QuickAdd", { date, mealType, ...(name ? { name } : {}) });
  }

  const usualList = (title: string) => (
    <PortionList
      title={title}
      portions={usual}
      savingFoodId={savingFoodId}
      onOpen={(portion) => openFood(portion.food, portion)}
      onAdd={logUsualPortion}
      meal={meal}
    />
  );

  return (
    <Screen contentStyle={styles.screen}>
      <ScreenTitle title={`Add to ${meal}`} onBack={() => navigation.goBack()} />

      <View style={[styles.searchRow, focused ? styles.searchRowFocused : null]}>
        <Ionicons name="search" size={20} color={colors.muted} />
        <TextInput
          accessibilityLabel="Search foods"
          value={query}
          onChangeText={setQuery}
          placeholder="Search foods"
          placeholderTextColor={colors.subtle}
          style={[styles.searchInput, noBrowserOutline]}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          selectionColor={colors.primary}
          autoCorrect={false}
          returnKeyType="search"
        />
        {search.status === "searching" ? <ActivityIndicator color={colors.primary} size="small" /> : null}
        {query && search.status !== "searching" ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Clear search" hitSlop={10} onPress={() => setQuery("")}>
            <Ionicons name="close" size={22} color={colors.muted} />
          </Pressable>
        ) : null}
      </View>

      {notice ? (
        <View accessibilityRole="alert" style={styles.notice}>
          <AppText variant="small">{notice}</AppText>
        </View>
      ) : null}

      {trimmed.length === 0 ? (
        <>
          <View style={styles.chips}>
            <Chip icon="flash" label="Quick add" onPress={() => openQuickAdd()} />
            <Chip icon="basket-outline" label="Recipes" onPress={() => navigation.navigate("Recipes", { mode: "log", date, mealType })} />
            {featureFlags.barcode.enabled ? (
              <Chip icon="barcode-outline" label="Barcode" onPress={() => navigation.navigate("AddMeal", { preferredMode: "barcode", mealType, date })} />
            ) : null}
            {featureFlags.mealPhoto.enabled ? (
              <Chip icon="camera-outline" label="Photo" onPress={() => navigation.navigate("AddMeal", { preferredMode: "photo", mealType, date })} />
            ) : null}
          </View>

          {usual.length > 0 ? (
            <>
              {usualList(`Your usual ${meals}`)}
              <AppText variant="small" color={colors.muted}>
                Tap + to log your usual portion. Tap the name to change it.
              </AppText>
            </>
          ) : null}

          {recent.length > 0 ? (
            <Section title="Recent">
              <Card style={styles.list}>
                {recent.map((portion, index) => (
                  <PortionRow key={portion.food.id} portion={portion} divider={index > 0} onOpen={() => openFood(portion.food, portion)} />
                ))}
              </Card>
            </Section>
          ) : null}

          {usualFoods.isLoading ? (
            <View style={styles.centered}>
              <ActivityIndicator color={colors.primary} />
            </View>
          ) : usual.length === 0 && recent.length === 0 ? (
            <Card style={styles.hint}>
              <AppText weight="700">Search for what you ate</AppText>
              <AppText variant="small" color={colors.muted}>
                After a few days, your usual {meals} show here. One tap on + logs your normal portion.
              </AppText>
            </Card>
          ) : null}
        </>
      ) : null}

      {trimmed.length === 1 ? (
        <AppText variant="small" color={colors.muted}>Type at least 2 letters to search.</AppText>
      ) : null}

      {search.status === "down" ? (
        <>
          <Card style={styles.deadEnd}>
            <IconCircle icon="cloud-offline-outline" />
            <AppText weight="700" style={styles.center}>Food search is taking a break</AppText>
            <AppText variant="small" color={colors.muted} style={styles.center}>
              The food database isn't answering right now. Your usual foods still work.
            </AppText>
          </Card>
          {search.foods.length > 0 ? <ResultList title="Saved foods that match" foods={search.foods} onOpen={openFood} /> : null}
          {usual.length > 0 ? usualList(`Still available · your usual ${meals}`) : null}
          <Button label="Try search again" icon="refresh" variant="secondary" onPress={() => setAttempt((value) => value + 1)} />
        </>
      ) : null}

      {matchingRecipes.length > 0 ? (
        <Section title="Your kitchen's recipes">
          <Card style={styles.list}>
            {matchingRecipes.map((recipe, index) => (
              <Pressable
                key={recipe.id}
                accessibilityRole="button"
                accessibilityLabel={`${recipe.name}, recipe`}
                onPress={() => openRecipe(recipe)}
                style={({ pressed }) => [styles.row, index > 0 ? styles.rowDivider : null, pressed ? styles.pressed : null]}
              >
                <View style={styles.rowCopy}>
                  <AppText weight="700" numberOfLines={1}>{recipe.name}</AppText>
                  <View style={styles.rowMeta}>
                    <AppText variant="small" color={colors.muted} numberOfLines={1} style={styles.shrink}>
                      {Math.round(Number(recipe.calorieTotal) / Number(recipe.servings))} kcal a serving
                    </AppText>
                    <KitchenBadge label={recipe.shared ? "Shared recipe" : "Your recipe"} />
                  </View>
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.subtle} />
              </Pressable>
            ))}
          </Card>
        </Section>
      ) : null}

      {search.status === "done" && search.foods.length > 0 ? (
        <ResultList title="Results" foods={search.foods} onOpen={openFood} />
      ) : null}

      {search.status === "done" && search.foods.length === 0 && matchingRecipes.length === 0 ? (
        <>
          <View style={styles.noMatch}>
            <IconCircle icon="search" />
            <AppText variant="h1" style={styles.center}>No match for “{trimmed}”</AppText>
            <AppText color={colors.muted} style={styles.center}>It's not in the food database or your kitchen's recipes yet.</AppText>
          </View>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="Create it as a recipe"
            onPress={() => navigation.navigate("NewRecipe", { name: trimmed, date, mealType })}
            pressedScale={0.98}
          >
            <Card style={styles.action}>
              <View style={styles.actionIcon}>
                <Ionicons name="basket-outline" size={20} color={colors.primaryDeep} />
              </View>
              <View style={styles.flex}>
                <AppText weight="700">Create it as a recipe</AppText>
                <AppText variant="small" color={colors.muted}>Add it once, share with the kitchen.</AppText>
              </View>
              <Ionicons name="chevron-forward" size={18} color={colors.subtle} />
            </Card>
          </PressableScale>
          <PressableScale accessibilityRole="button" accessibilityLabel="Quick add calories" onPress={() => openQuickAdd(trimmed)} pressedScale={0.98}>
            <Card style={styles.action}>
              <View style={styles.actionIcon}>
                <Ionicons name="flash" size={20} color={colors.primaryDeep} />
              </View>
              <View style={styles.flex}>
                <AppText weight="700">Quick add calories</AppText>
                <AppText variant="small" color={colors.muted}>Just a number. Marked as an estimate.</AppText>
              </View>
              <Ionicons name="chevron-forward" size={18} color={colors.subtle} />
            </Card>
          </PressableScale>
          <Card style={styles.hint}>
            <EstimateBadge />
            <AppText variant="small" color={colors.muted}>
              Estimates stay labeled so they never mix with verified numbers.
            </AppText>
          </Card>
        </>
      ) : null}
    </Screen>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <View style={styles.sectionTitle}>
        <Overline>{title}</Overline>
      </View>
      {children}
    </View>
  );
}

function PortionList({
  title,
  portions,
  savingFoodId,
  onOpen,
  onAdd,
  meal
}: {
  title: string;
  portions: FoodPortion[];
  savingFoodId: string | undefined;
  onOpen: (portion: FoodPortion) => void;
  onAdd: (portion: FoodPortion) => void;
  meal: string;
}) {
  return (
    <Section title={title}>
      <Card style={styles.list}>
        {portions.map((portion, index) => (
          <PortionRow
            key={portion.food.id}
            portion={portion}
            divider={index > 0}
            onOpen={() => onOpen(portion)}
            add={{
              label: `Add ${portion.food.name}, ${portionLine(portion)}, to ${meal}`,
              saving: savingFoodId === portion.food.id,
              onPress: () => onAdd(portion)
            }}
          />
        ))}
      </Card>
    </Section>
  );
}

function PortionRow({
  portion,
  divider,
  onOpen,
  add
}: {
  portion: FoodPortion;
  divider: boolean;
  onOpen: () => void;
  add?: { label: string; saving: boolean; onPress: () => void };
}) {
  return (
    <View style={[styles.row, divider ? styles.rowDivider : null]}>
      <Pressable accessibilityRole="button" accessibilityLabel={`${portion.food.name}, ${portionLine(portion)}`} onPress={onOpen} style={styles.rowCopy}>
        <AppText weight="700" numberOfLines={1}>{portion.food.name}</AppText>
        <View style={styles.rowMeta}>
          <AppText variant="small" color={colors.muted} numberOfLines={1} style={styles.shrink}>
            {portionLine(portion)}
          </AppText>
          <SourceBadge food={portion.food} />
        </View>
      </Pressable>
      {add ? (
        <PressableScale accessibilityRole="button" accessibilityLabel={add.label} disabled={add.saving} onPress={add.onPress} style={styles.plus} pressedScale={0.88}>
          <GradientFill gradient={gradients.action} fill />
          {add.saving ? <ActivityIndicator color={colors.onPrimary} size="small" /> : <Ionicons name="add" size={22} color={colors.onPrimary} />}
        </PressableScale>
      ) : null}
    </View>
  );
}

function ResultList({ title, foods, onOpen }: { title: string; foods: DatabaseFood[]; onOpen: (food: DatabaseFood) => void }) {
  return (
    <Section title={title}>
      <Card style={styles.list}>
        {foods.map((food, index) => {
          const serving = food.servings[0];
          const line = `${serving.label} · ${Math.round(previewNutrition(food, serving.id, 1).calories)} kcal`;
          return (
            <Pressable
              key={food.id}
              accessibilityRole="button"
              accessibilityLabel={`${food.name}, ${line}`}
              onPress={() => onOpen(food)}
              style={({ pressed }) => [styles.row, index > 0 ? styles.rowDivider : null, pressed ? styles.pressed : null]}
            >
              <View style={styles.rowCopy}>
                <AppText weight="700" numberOfLines={2}>{food.name}</AppText>
                <View style={styles.rowMeta}>
                  <AppText variant="small" color={colors.muted} numberOfLines={1} style={styles.shrink}>
                    {food.brand ? `${line} · ${food.brand}` : line}
                  </AppText>
                  <SourceBadge food={food} />
                </View>
              </View>
              <Ionicons name="chevron-forward" size={18} color={colors.subtle} />
            </Pressable>
          );
        })}
      </Card>
    </Section>
  );
}

function Chip({ icon, label, onPress }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void }) {
  return (
    <PressableScale accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={styles.chip} pressedScale={0.96}>
      <Ionicons name={icon} size={18} color={colors.ink} />
      <AppText weight="600">{label}</AppText>
    </PressableScale>
  );
}

function IconCircle({ icon }: { icon: keyof typeof Ionicons.glyphMap }) {
  return (
    <View style={styles.iconCircle}>
      <Ionicons name={icon} size={28} color={colors.muted} />
    </View>
  );
}

/** "150 g · 248 kcal" */
function portionLine(portion: FoodPortion): string {
  return `${formatAmount(portion.quantity, portion.servingLabel)} · ${Math.round(portion.calories)} kcal`;
}

const styles = StyleSheet.create({
  screen: { gap: spacing.lg },
  flex: { flex: 1, minWidth: 0 },
  shrink: { flexShrink: 1 },
  center: { textAlign: "center" },
  centered: { alignItems: "center", padding: spacing.xl },
  searchRow: {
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
  searchRowFocused: { borderColor: colors.primary },
  searchInput: {
    flex: 1,
    minWidth: 0,
    color: colors.ink,
    fontFamily: fonts["500"],
    fontSize: 16,
    paddingVertical: spacing.sm
  },
  notice: { padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.surfaceRaised },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  chip: {
    minHeight: 40,
    borderRadius: radius.chip,
    paddingHorizontal: spacing.lg,
    backgroundColor: colors.surfaceRaised,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm
  },
  section: { gap: spacing.sm },
  sectionTitle: { paddingHorizontal: spacing.xs },
  list: { paddingVertical: 0 },
  row: { minHeight: 68, paddingVertical: spacing.md, flexDirection: "row", alignItems: "center", gap: spacing.md },
  rowDivider: { borderTopWidth: 1, borderTopColor: colors.border },
  rowCopy: { flex: 1, minWidth: 0, gap: 4 },
  rowMeta: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  pressed: { opacity: 0.6 },
  plus: { width: 36, height: 36, borderRadius: 18, overflow: "hidden", alignItems: "center", justifyContent: "center" },
  hint: { gap: spacing.sm },
  deadEnd: { alignItems: "center", gap: spacing.sm, paddingVertical: spacing.xl },
  noMatch: { alignItems: "center", gap: spacing.sm, paddingVertical: spacing.lg },
  iconCircle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.surfaceRaised,
    marginBottom: spacing.sm
  },
  action: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  actionIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.primarySoft
  }
});
