import { Ionicons } from "@expo/vector-icons";
import { NativeStackScreenProps } from "@react-navigation/native-stack";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";

import { AppText } from "@/components/AppText";
import { Button } from "@/components/Button";
import { Card } from "@/components/Card";
import { Screen } from "@/components/Screen";
import { ScreenTitle } from "@/components/ScreenTitle";
import { KitchenBadge } from "@/components/SourceBadge";
import { colors, spacing } from "@/config/theme";
import { useRecipes } from "@/hooks/useHousehold";
import { Recipe } from "@/repositories/householdRepository";
import { mealWord } from "@/services/amounts";
import { todayKey } from "@/services/dates";
import { mealTypeForNow } from "@/services/meals";
import { RootStackParamList } from "@/types/navigation";

type Props = NativeStackScreenProps<RootStackParamList, "Recipes">;

/**
 * The kitchen's recipes (Flow 5, "Recipes"). From Add to a meal, a tap logs a
 * portion. From Household, "pot" mode picks the recipe for a shared pot.
 */
export function RecipesScreen({ navigation, route }: Props) {
  const params = route.params;
  const recipes = useRecipes();
  const list: Recipe[] = recipes.data ?? [];
  const title = params.mode === "pot" ? "Pick a recipe" : params.mode === "log" ? `Recipes for ${mealWord(params.mealType)}` : "Recipes";

  function open(recipe: Recipe) {
    if (params.mode === "pot") {
      navigation.navigate("NewPot", { recipeId: recipe.id });
      return;
    }
    const date = params.mode === "log" ? params.date : todayKey();
    const mealType = params.mode === "log" ? params.mealType : mealTypeForNow();
    navigation.navigate("RecipePortion", { recipeId: recipe.id, date, mealType });
  }

  function newRecipe() {
    navigation.navigate("NewRecipe", params.mode === "log" ? { date: params.date, mealType: params.mealType } : {});
  }

  return (
    <Screen contentStyle={styles.screen}>
      <ScreenTitle
        title={title}
        onBack={() => navigation.goBack()}
        right={
          <Pressable accessibilityRole="button" accessibilityLabel="New recipe" hitSlop={10} onPress={newRecipe} style={styles.add}>
            <Ionicons name="add" size={26} color={colors.primary} />
          </Pressable>
        }
      />
      {params.mode === "pot" ? (
        <AppText color={colors.muted}>Cook a recipe, weigh the pot, and everyone in the kitchen logs their own share.</AppText>
      ) : null}

      {recipes.isLoading ? (
        <View style={styles.centered}>
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : recipes.isError ? (
        <Card style={styles.empty}>
          <AppText weight="700">Recipes didn't load</AppText>
          <AppText variant="small" color={colors.muted}>Recipes need a connection. Check it, then try again.</AppText>
          <Button label="Try again" variant="secondary" onPress={() => void recipes.refetch()} />
        </Card>
      ) : list.length === 0 ? (
        <Card style={styles.empty}>
          <View style={styles.emptyIcon}>
            <Ionicons name="basket-outline" size={28} color={colors.primaryDeep} />
          </View>
          <AppText variant="h2" style={styles.center}>No recipes yet</AppText>
          <AppText variant="small" color={colors.muted} style={styles.center}>
            Build one once from foods you search for. Then log it by the portion.
          </AppText>
        </Card>
      ) : (
        <Card style={styles.list}>
          {list.map((recipe, index) => (
            <Pressable
              key={recipe.id}
              accessibilityRole="button"
              accessibilityLabel={`${recipe.name}, ${perServing(recipe)} kcal a serving`}
              onPress={() => open(recipe)}
              style={({ pressed }) => [styles.row, index > 0 ? styles.divider : null, pressed ? styles.pressed : null]}
            >
              <View style={styles.rowCopy}>
                <AppText weight="700" numberOfLines={1}>{recipe.name}</AppText>
                <View style={styles.meta}>
                  <AppText variant="small" color={colors.muted} numberOfLines={1} style={styles.shrink}>
                    {perServing(recipe)} kcal a serving · {recipe.author.isYou ? "by you" : `by ${recipe.author.name}`}
                  </AppText>
                  {recipe.shared ? <KitchenBadge label="Shared recipe" /> : null}
                </View>
              </View>
              <Ionicons name="chevron-forward" size={18} color={colors.subtle} />
            </Pressable>
          ))}
        </Card>
      )}

      <Button label="New recipe" icon="add" variant={list.length === 0 ? "primary" : "secondary"} onPress={newRecipe} />
    </Screen>
  );
}

function perServing(recipe: Recipe): string {
  return Math.round(Number(recipe.calorieTotal) / Number(recipe.servings)).toLocaleString("en-US");
}

const styles = StyleSheet.create({
  screen: { gap: spacing.lg },
  centered: { alignItems: "center", padding: spacing.xl },
  center: { textAlign: "center" },
  add: { width: 40, height: 40, alignItems: "center", justifyContent: "center" },
  empty: { alignItems: "center", gap: spacing.sm, paddingVertical: spacing.xl },
  emptyIcon: { width: 64, height: 64, borderRadius: 32, alignItems: "center", justifyContent: "center", backgroundColor: colors.primarySoft },
  list: { paddingVertical: 0 },
  row: { minHeight: 68, paddingVertical: spacing.md, flexDirection: "row", alignItems: "center", gap: spacing.md },
  divider: { borderTopWidth: 1, borderTopColor: colors.border },
  pressed: { opacity: 0.6 },
  rowCopy: { flex: 1, minWidth: 0, gap: 4 },
  meta: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  shrink: { flexShrink: 1 }
});
