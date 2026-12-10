import { Ionicons } from "@expo/vector-icons";
import { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, TextInput, View } from "react-native";

import { authClient } from "@/auth/authClient";
import { AppText } from "@/components/AppText";
import { Button } from "@/components/Button";
import { Card } from "@/components/Card";
import { Chip, NumberBadge } from "@/components/PhotoParts";
import { Overline } from "@/components/Overline";
import { Screen } from "@/components/Screen";
import { ScreenTitle } from "@/components/ScreenTitle";
import { noBrowserOutline } from "@/components/TextField";
import { colors, displayFont, radius, spacing } from "@/config/theme";
import { createClientId } from "@/repositories/diaryRepository";
import { foodRepository } from "@/repositories/foodRepository";
import { sourceLabels } from "@/services/food/foodSources";
import { grams, kcal, kcalPer100 } from "@/services/photoMeal";
import { usePhotoSession } from "@/store/usePhotoSession";
import { DatabaseFood } from "@/types/domain";
import { RootStackParamList } from "@/types/navigation";

type Props = NativeStackScreenProps<RootStackParamList, "PhotoFix">;

const MAX_GRAMS = 5000;

/** Fix an item (Penpot P5): the right food and how much. Without an item it adds one the AI missed. */
export function PhotoFixScreen({ navigation, route }: Props) {
  const itemKey = route.params?.itemKey;
  const session = usePhotoSession((state) => state.session);
  const updateItem = usePhotoSession((state) => state.updateItem);
  const removeItem = usePhotoSession((state) => state.removeItem);
  const addItem = usePhotoSession((state) => state.addItem);
  const userId = authClient.useSession().data?.user.id;
  const index = session?.items.findIndex((item) => item.key === itemKey) ?? -1;
  const item = index === -1 ? undefined : session?.items[index];

  const [food, setFood] = useState<DatabaseFood | null>(item?.food ?? null);
  const [amount, setAmount] = useState(item ? Math.round(item.grams) : 100);
  const [typing, setTyping] = useState(false);
  const [typed, setTyped] = useState("");
  const [searching, setSearching] = useState(!item);
  const [query, setQuery] = useState(item && !item.food ? item.name : "");
  const [debounced, setDebounced] = useState(query.trim());
  const [error, setError] = useState<string>();

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(query.trim()), 300);
    return () => clearTimeout(timer);
  }, [query]);

  const search = useQuery({
    // Under "diary" and the user id, so sign-out clears it with the diary.
    queryKey: ["diary", userId, "photo-fix-search", debounced],
    enabled: Boolean(userId) && searching && debounced.length >= 2,
    staleTime: 5 * 60 * 1000,
    queryFn: ({ signal }) => foodRepository.search(debounced, signal)
  });

  const choices = useMemo<DatabaseFood[]>(() => {
    const listed: DatabaseFood[] = searching ? search.data?.foods ?? [] : item?.alternatives ?? [];
    // The food picked from a search stays on the list after the search closes.
    return food && !listed.some((option) => option.id === food.id) ? [food, ...listed] : listed;
  }, [food, item, searching, search.data]);

  if (!session || (itemKey && !item)) {
    return (
      <Screen contentStyle={styles.screen}>
        <ScreenTitle title="Item not found" onBack={() => navigation.goBack()} />
      </Screen>
    );
  }

  const typedGrams = Number(typed.replace(",", "."));
  const currentGrams = typing && typed.trim() ? typedGrams : amount;
  const calories = food ? (food.per100g.calories * (Number.isFinite(currentGrams) ? currentGrams : 0)) / 100 : 0;
  const suggestions = item ? amountChips(item.lowGrams, item.grams, item.highGrams) : [100, 150, 200];

  function save() {
    setError(undefined);
    if (!food) {
      setError("Pick a food first.");
      return;
    }
    if (!Number.isFinite(currentGrams) || currentGrams <= 0 || currentGrams > MAX_GRAMS) {
      setError("Enter the grams, as a number from 1 to 5,000.");
      return;
    }
    const value = Math.round(currentGrams * 10) / 10;
    if (item) {
      updateItem(item.key, {
        food,
        grams: value,
        fixed: item.fixed || value !== item.grams
      });
    } else {
      addItem({
        key: createClientId(),
        name: food.name,
        aiGrams: value,
        lowGrams: value,
        highGrams: value,
        grams: value,
        food,
        alternatives: [food],
        fixed: true
      });
    }
    navigation.goBack();
  }

  return (
    <Screen contentStyle={styles.screen}>
      <ScreenTitle title={item ? "Is this right?" : "Add something"} onBack={() => navigation.goBack()} />
      {item ? (
        <View style={styles.aiName}>
          <NumberBadge value={index + 1} />
          <AppText color={colors.muted}>{`The AI saw: ${item.name}`}</AppText>
        </View>
      ) : null}

      {searching ? (
        <View style={styles.searchRow}>
          <Ionicons name="search" size={20} color={colors.muted} />
          <TextInput
            accessibilityLabel="Search foods"
            value={query}
            onChangeText={setQuery}
            placeholder="Search foods"
            placeholderTextColor={colors.subtle}
            style={[styles.searchInput, noBrowserOutline]}
            selectionColor={colors.primary}
            autoCorrect={false}
            autoFocus={!item}
          />
          {search.isFetching ? <ActivityIndicator color={colors.primary} size="small" /> : null}
        </View>
      ) : null}
      {searching && search.isError ? (
        <AppText accessibilityRole="alert" variant="small" color={colors.danger}>Search did not answer. Try again.</AppText>
      ) : null}

      <View style={styles.choices} accessibilityRole="radiogroup">
        {choices.map((option) => {
          const selected = option.id === food?.id;
          return (
            <Pressable
              key={option.id}
              accessibilityRole="radio"
              accessibilityLabel={option.name}
              accessibilityState={{ checked: selected }}
              onPress={() => setFood(option)}
            >
              <Card style={[styles.choice, selected ? styles.choiceSelected : null]}>
                <View style={styles.flex}>
                  <AppText weight="700">{option.name}</AppText>
                  <AppText variant="small" color={colors.muted}>
                    {`${sourceLabels[option.source]} · ${kcalPer100(option)} kcal per 100 ${option.nutritionBasisUnit ?? "g"}`}
                  </AppText>
                </View>
                <Ionicons name={selected ? "checkmark-circle" : "ellipse-outline"} size={24} color={selected ? colors.primary : colors.subtle} />
              </Card>
            </Pressable>
          );
        })}
      </View>
      {!searching ? (
        <Pressable accessibilityRole="button" onPress={() => setSearching(true)} style={styles.link} hitSlop={8}>
          <Ionicons name="search" size={16} color={colors.primary} />
          <AppText weight="700" color={colors.primary}>Search for something else</AppText>
        </Pressable>
      ) : null}

      <View style={styles.section}>
        <Overline>How much?</Overline>
        <View style={styles.amountRow}>
          <AppText variant="display" color={colors.primary} style={styles.amount}>
            {Number.isFinite(currentGrams) && currentGrams > 0 ? grams(currentGrams) : "– g"}
          </AppText>
          <AppText weight="700">{food ? kcal(calories) : ""}</AppText>
        </View>
        {item && !item.fixed ? (
          <AppText variant="small" color={colors.muted}>{`AI guess: ${Math.round(item.lowGrams)} to ${Math.round(item.highGrams)} g`}</AppText>
        ) : null}
        <View style={styles.chips}>
          {suggestions.map((value) => (
            <Chip
              key={value}
              label={grams(value)}
              selected={!typing && amount === value}
              onPress={() => {
                setTyping(false);
                setAmount(value);
              }}
            />
          ))}
        </View>
        {typing ? (
          <View style={styles.typedBox}>
            <TextInput
              accessibilityLabel="Grams"
              value={typed}
              onChangeText={setTyped}
              keyboardType="decimal-pad"
              placeholder="Grams"
              placeholderTextColor={colors.subtle}
              autoFocus
              style={[styles.typedInput, noBrowserOutline]}
              selectionColor={colors.primary}
            />
            <AppText color={colors.muted}>g</AppText>
          </View>
        ) : (
          <Pressable accessibilityRole="button" onPress={() => setTyping(true)} style={styles.weighed}>
            <Ionicons name="scale-outline" size={18} color={colors.ink} />
            <AppText weight="600">I weighed it. Type the grams.</AppText>
          </Pressable>
        )}
      </View>

      {error ? <AppText accessibilityRole="alert" color={colors.danger}>{error}</AppText> : null}
      <Button label={item ? "Update" : "Add it"} onPress={save} />
      {item ? (
        <Button
          label="Remove this item"
          variant="ghost"
          onPress={() => {
            removeItem(item.key);
            navigation.goBack();
          }}
        />
      ) : null}
    </Screen>
  );
}

/** The low guess, the guess and the high guess, rounded and without repeats. */
function amountChips(low: number, guess: number, high: number): number[] {
  return [...new Set([low, guess, high].map((value) => Math.round(value)).filter((value) => value > 0))];
}

const styles = StyleSheet.create({
  screen: { gap: spacing.lg },
  flex: { flex: 1, minWidth: 0 },
  aiName: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  searchRow: {
    minHeight: 52,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface
  },
  searchInput: { flex: 1, minHeight: 44, color: colors.ink, fontSize: 15 },
  choices: { gap: spacing.sm },
  choice: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingVertical: spacing.md },
  choiceSelected: { borderColor: colors.primary, borderWidth: 1.5 },
  link: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  section: { gap: spacing.sm },
  amountRow: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between" },
  amount: { fontSize: 44, lineHeight: 50 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  typedBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.md,
    borderWidth: 1.5,
    borderColor: colors.primary,
    backgroundColor: colors.surface
  },
  typedInput: { flex: 1, minHeight: 48, color: colors.ink, fontFamily: displayFont, fontSize: 24 },
  weighed: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceRaised
  }
});
