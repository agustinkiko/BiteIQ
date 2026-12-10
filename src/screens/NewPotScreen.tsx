import { Ionicons } from "@expo/vector-icons";
import { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { ActivityIndicator, StyleSheet, TextInput, View } from "react-native";

import { AppText } from "@/components/AppText";
import { Button } from "@/components/Button";
import { Card } from "@/components/Card";
import { Overline } from "@/components/Overline";
import { Screen } from "@/components/Screen";
import { ScreenTitle } from "@/components/ScreenTitle";
import { KitchenBadge } from "@/components/SourceBadge";
import { noBrowserOutline } from "@/components/TextField";
import { colors, displayFont, radius, spacing } from "@/config/theme";
import { householdKeys, useHousehold, useRefreshHousehold } from "@/hooks/useHousehold";
import { createClientId } from "@/repositories/diaryRepository";
import { RecipeDetail, RecipeIngredient, householdRepository } from "@/repositories/householdRepository";
import { formatAmount } from "@/services/amounts";
import { RootStackParamList } from "@/types/navigation";

type Props = NativeStackScreenProps<RootStackParamList, "NewPot">;

const MAX_POT_GRAMS = 100_000;

/** New shared pot (Penpot H2): the recipe, its cooked weight, and kcal per 100 g cooked. */
export function NewPotScreen({ navigation, route }: Props) {
  const { recipeId } = route.params;
  const { household, userId } = useHousehold();
  const refreshHousehold = useRefreshHousehold();
  const recipe = useQuery<RecipeDetail | null>({
    queryKey: householdKeys.recipe(userId, recipeId),
    enabled: Boolean(userId),
    queryFn: ({ signal }) => householdRepository.recipe(recipeId, signal)
  });
  const [cookedText, setCookedText] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const clientId = useRef(createClientId());

  const cooked = Number(cookedText.replace(/[,\s]/g, ""));
  const validCooked = Number.isFinite(cooked) && cooked > 0 && cooked <= MAX_POT_GRAMS;
  const others = (household?.members ?? []).filter((member) => !member.isYou);
  const tell = others.length === 0 ? undefined : others.length === 1 ? others[0]!.name : others.length === 2 ? `${others[0]!.name} and ${others[1]!.name}` : "the kitchen";

  async function save() {
    if (saving || !recipe.data) return;
    if (!validCooked) {
      setError("Enter the cooked weight in grams.");
      return;
    }
    setSaving(true);
    setError(undefined);
    try {
      const pot = await householdRepository.createPot({ clientId: clientId.current, recipeId, cookedGrams: Math.round(cooked) });
      void refreshHousehold();
      navigation.replace("PotShare", { potId: pot.id });
    } catch (failure) {
      setError(
        failure instanceof TypeError
          ? "Shared pots need a connection. Reconnect, then save the pot."
          : failure instanceof Error
            ? failure.message
            : "The pot was not saved. Try again."
      );
    } finally {
      setSaving(false);
    }
  }

  if (!recipe.data) {
    return (
      <Screen contentStyle={styles.screen}>
        <ScreenTitle title="New shared pot" onBack={() => navigation.goBack()} />
        {recipe.isLoading ? (
          <View style={styles.centered}>
            <ActivityIndicator color={colors.primary} />
          </View>
        ) : (
          <AppText color={colors.muted}>This recipe is not in your kitchen any more.</AppText>
        )}
      </Screen>
    );
  }

  const data: RecipeDetail = recipe.data;
  const perHundred = validCooked ? (Number(data.calorieTotal) / cooked) * 100 : undefined;
  return (
    <Screen contentStyle={styles.screen}>
      <ScreenTitle title="New shared pot" onBack={() => navigation.goBack()} />

      <Card style={styles.head}>
        <AppText variant="h1" numberOfLines={2}>{data.name}</AppText>
        <View style={styles.meta}>
          {data.shared ? <KitchenBadge label="Shared recipe" /> : null}
          <AppText variant="small" color={colors.muted}>
            {data.author.isYou ? "by you" : `by ${data.author.name}`} · {data.ingredientCount} {data.ingredientCount === 1 ? "ingredient" : "ingredients"}
          </AppText>
        </View>
      </Card>

      <View style={styles.section}>
        <Overline>Ingredients</Overline>
        <Card style={styles.list}>
          {data.ingredients.map((item, index) => (
            <View key={item.id} style={[styles.row, index > 0 ? styles.divider : null]}>
              <AppText numberOfLines={1} style={styles.flex}>{item.name}</AppText>
              <AppText variant="small" color={colors.muted}>{ingredientAmount(item)}</AppText>
              <AppText weight="700" style={styles.kcal}>{Math.round(Number(item.calories)).toLocaleString("en-US")} kcal</AppText>
            </View>
          ))}
          <View style={[styles.row, styles.divider, styles.total]}>
            <AppText weight="700" style={styles.flex}>Raw total</AppText>
            <AppText weight="700">{Math.round(Number(data.calorieTotal)).toLocaleString("en-US")} kcal</AppText>
          </View>
        </Card>
      </View>

      <View style={styles.section}>
        <Overline>Cooked weight</Overline>
        <View style={[styles.weigh, validCooked ? styles.weighFilled : null]}>
          <Ionicons name="scale-outline" size={22} color={colors.primary} />
          <View style={styles.flex}>
            <TextInput
              accessibilityLabel="Cooked weight in grams"
              value={cookedText}
              onChangeText={setCookedText}
              keyboardType="number-pad"
              placeholder="0"
              placeholderTextColor={colors.subtle}
              style={[styles.weighInput, noBrowserOutline]}
            />
          </View>
          <AppText color={colors.muted}>grams</AppText>
        </View>
        <AppText variant="small" color={colors.muted}>Weigh the pot after cooking, minus the pot itself.</AppText>
      </View>

      {perHundred !== undefined ? (
        <View style={styles.density}>
          <AppText variant="display" color={colors.primary} style={styles.densityNumber}>{Math.round(perHundred).toLocaleString("en-US")}</AppText>
          <AppText color={colors.muted}>kcal per 100 g cooked</AppText>
        </View>
      ) : null}

      {error ? <AppText accessibilityRole="alert" color={colors.danger}>{error}</AppText> : null}
      <Button label={saving ? "Saving…" : tell ? `Save pot & tell ${tell}` : "Save pot"} disabled={saving || !validCooked} onPress={() => void save()} />
      {tell ? (
        <AppText variant="small" color={colors.muted} style={styles.center}>
          The pot shows on {tell}'s Today. They see grams taken, never your calories.
        </AppText>
      ) : null}
    </Screen>
  );
}

function ingredientAmount(item: RecipeIngredient): string {
  if (item.consumedGrams) return `${Math.round(Number(item.consumedGrams)).toLocaleString("en-US")} g`;
  if (item.consumedMilliliters) return `${Math.round(Number(item.consumedMilliliters)).toLocaleString("en-US")} ml`;
  return formatAmount(Number(item.quantity), item.servingName);
}

const styles = StyleSheet.create({
  screen: { gap: spacing.lg },
  flex: { flex: 1, minWidth: 0 },
  center: { textAlign: "center" },
  centered: { alignItems: "center", padding: spacing.xl },
  head: { gap: spacing.sm },
  meta: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: spacing.sm },
  section: { gap: spacing.sm },
  list: { paddingVertical: 0 },
  row: { minHeight: 44, paddingVertical: spacing.md, flexDirection: "row", alignItems: "center", gap: spacing.md },
  divider: { borderTopWidth: 1, borderTopColor: colors.border },
  kcal: { minWidth: 72, textAlign: "right" },
  total: { marginHorizontal: -spacing.lg, paddingHorizontal: spacing.lg, backgroundColor: colors.surfaceRaised },
  weigh: {
    minHeight: 60,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.button,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.surface
  },
  weighFilled: { borderColor: colors.primary },
  weighInput: { minHeight: 44, color: colors.ink, fontFamily: displayFont, fontSize: 26, padding: 0 },
  density: { flexDirection: "row", alignItems: "baseline", gap: spacing.md },
  densityNumber: { fontSize: 44, lineHeight: 50 }
});
