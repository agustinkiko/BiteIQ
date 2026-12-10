import { Ionicons } from "@expo/vector-icons";
import { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { authClient } from "@/auth/authClient";
import { AppText } from "@/components/AppText";
import { Button } from "@/components/Button";
import { Card } from "@/components/Card";
import { GradientFill } from "@/components/GradientFill";
import { Chip, Note, NumberBadge, PhotoBanner } from "@/components/PhotoParts";
import { Screen } from "@/components/Screen";
import { SourceBadge } from "@/components/SourceBadge";
import { colors, gradients, radius, spacing } from "@/config/theme";
import { useDayLog } from "@/hooks/useDayLog";
import { aiRepository } from "@/repositories/aiRepository";
import { createClientId, DiaryDay } from "@/repositories/diaryRepository";
import { CookingFat, foodRepository } from "@/repositories/foodRepository";
import { mealWord } from "@/services/amounts";
import { previewNutrition } from "@/services/foodEntry";
import {
  CheckItem,
  FatChoice,
  changedPortions,
  fatPortion,
  grams,
  itemNutrition,
  kcal,
  mealTotals,
  servingForGrams
} from "@/services/photoMeal";
import { usePhotoQueue } from "@/store/usePhotoQueue";
import { usePhotoSession } from "@/store/usePhotoSession";
import { RootStackParamList } from "@/types/navigation";

type Props = NativeStackScreenProps<RootStackParamList, "PhotoCheck">;

/** Check it (Penpot P4): what the AI found, with calories from the food database. */
export function PhotoCheckScreen({ navigation }: Props) {
  const session = usePhotoSession((state) => state.session);
  const setFat = usePhotoSession((state) => state.setFat);
  const finish = usePhotoSession((state) => state.finish);
  const setLastLogged = usePhotoSession((state) => state.setLastLogged);
  const userId = authClient.useSession().data?.user.id;
  const day = useDayLog(session?.date);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string>();
  // The fat keeps one id, so a retry after a failed save never adds it twice.
  const fatClientId = useRef(createClientId());

  const cookingFats = useQuery({
    // Under "diary" and the user id, so sign-out clears it with the diary.
    queryKey: ["diary", userId, "cooking-fats"],
    enabled: Boolean(userId),
    staleTime: 60 * 60 * 1000,
    queryFn: ({ signal }) => foodRepository.cookingFats(signal)
  });
  const fats: CookingFat[] = cookingFats.data ?? [];

  if (!session) {
    return (
      <Screen contentStyle={styles.body}>
        <AppText variant="title">Nothing to check</AppText>
        <Button label="Back to Today" variant="secondary" onPress={() => navigation.navigate("MainTabs")} />
      </Screen>
    );
  }

  const current = session;
  const fat = fatPortion(fats, current.fat);
  const fatNutrition = fat ? previewNutrition(fat.fat.food, fat.fat.servingId, fat.quantity) : undefined;
  const totals = mealTotals(current.items, fat?.calories ?? 0, fatNutrition?.fatGrams ?? 0);
  const unmatched = current.items.findIndex((item) => !item.food);
  const meal = mealWord(current.mealType);
  const canSave = current.items.length > 0 && unmatched === -1 && !saving;
  const photoUri = current.source.type === "photo" ? current.source.previewUri : undefined;
  const tablespoon = fats.find((option) => option.key === "olive_oil_tbsp");

  async function save() {
    if (!canSave) return;
    setSaving(true);
    setSaveError(undefined);
    const captureMethod = current.source.type === "photo" ? "photo" : "words";
    const photo = current.photoId ? { photoId: current.photoId } : {};
    const clientIds: string[] = [];
    let lastDay: DiaryDay | undefined;
    try {
      for (const item of current.items) {
        if (!item.food) continue;
        const portion = servingForGrams(item.food, item.grams);
        if (!portion) throw new Error(`${item.food.name} has no serving to log. Fix it or remove it.`);
        const nutrition = itemNutrition(item);
        const result = await day.createEntry(
          { foodId: item.food.id, ...portion, mealType: current.mealType, clientId: item.key, captureMethod, ...photo },
          {
            name: item.food.name,
            detail: grams(item.grams),
            calories: nutrition?.calories ?? 0,
            proteinGrams: nutrition?.proteinGrams,
            carbGrams: nutrition?.carbGrams,
            fatGrams: nutrition?.fatGrams
          }
        );
        clientIds.push(item.key);
        if (!result.queued) lastDay = result.day;
      }
      if (fat) {
        const result = await day.createEntry(
          {
            foodId: fat.fat.food.id,
            servingId: fat.fat.servingId,
            quantity: fat.quantity,
            mealType: current.mealType,
            clientId: fatClientId.current,
            captureMethod,
            ...photo
          },
          { name: fat.fat.food.name, detail: current.fat === "lot" ? "1 tbsp oil" : "½ tbsp oil", calories: fat.calories, fatGrams: fatNutrition?.fatGrams }
        );
        clientIds.push(fatClientId.current);
        if (!result.queued) lastDay = result.day;
      }
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "That did not save. Try again.");
      setSaving(false);
      return;
    }

    let noted: { name: string; grams: number } | undefined;
    for (const item of changedPortions(current.items)) {
      if (!item.food) continue;
      try {
        const saved = await aiRepository.saveUsualPortion({ foodId: item.food.id, grams: item.grams });
        noted ??= { name: item.name.toLocaleLowerCase("en-US"), grams: saved.grams };
      } catch {
        // The meal is logged. A usual portion that did not save is only a missed hint.
      }
    }

    const entryIds = (lastDay?.entries ?? []).filter((entry) => clientIds.includes(entry.clientId)).map((entry) => entry.id);
    setLastLogged({ date: current.date, mealType: current.mealType, calories: totals.calories, entryIds, ...(noted ? { noted } : {}) });
    if (current.queuedClientId && userId) usePhotoQueue.getState().remove(userId, current.queuedClientId);
    finish();
    navigation.navigate("MainTabs", { screen: "Home" });
  }

  async function retake() {
    const { photoId, mealType, date } = current;
    finish();
    navigation.replace("PhotoCapture", { mealType, date });
    // A photo that was read but never logged is deleted now, not after a day.
    if (photoId) await aiRepository.discardPhoto(photoId).catch(() => undefined);
  }

  return (
    <Screen contentStyle={styles.screen}>
      {photoUri ? <PhotoBanner uri={photoUri} height={200} onClose={() => navigation.goBack()} closeIcon="chevron-back" closeLabel="Back" /> : null}
      <View style={styles.body}>
        {photoUri ? null : (
          <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={() => navigation.goBack()} hitSlop={12}>
            <Ionicons name="chevron-back" size={26} color={colors.ink} />
          </Pressable>
        )}
        <Card style={styles.summary}>
          <View style={styles.flex}>
            <AppText variant="tiny" weight="700" color={colors.muted}>{`${meal.toUpperCase()} · ABOUT`}</AppText>
            <AppText variant="display" color={colors.primary} style={styles.total}>{kcal(totals.calories)}</AppText>
          </View>
          <View style={styles.range}>
            <AppText variant="small" weight="700">{`likely ${Math.round(totals.low)} to ${Math.round(totals.high)}`}</AppText>
            <View style={styles.rangeTrack}>
              <GradientFill gradient={gradients.action} fill />
            </View>
            <AppText variant="tiny" color={colors.muted}>
              {`P ${Math.round(totals.proteinGrams)} g · C ${Math.round(totals.carbGrams)} g · F ${Math.round(totals.fatGrams)} g`}
            </AppText>
          </View>
        </Card>

        <Card style={styles.items}>
          {current.items.length === 0 ? (
            <AppText color={colors.muted}>No foods left. Add one, or retake the photo.</AppText>
          ) : null}
          {current.items.map((item, index) => (
            <ItemRow
              key={item.key}
              item={item}
              number={index + 1}
              divider={index > 0}
              onOpen={() => navigation.navigate("PhotoFix", { itemKey: item.key })}
            />
          ))}
        </Card>

        {tablespoon ? (
          <View style={styles.fatCard}>
            <View style={styles.fatHeading}>
              <Ionicons name="help-circle-outline" size={20} color={colors.primaryDeep} />
              <View style={styles.flex}>
                <AppText weight="700" color={colors.primaryDeep}>Cooked with oil or butter?</AppText>
                <AppText variant="small" color={colors.primaryDeep}>A photo cannot show it.</AppText>
              </View>
            </View>
            <View style={styles.fatChoices}>
              {(["none", "little", "lot"] as FatChoice[]).map((choice) => (
                <Chip
                  key={choice}
                  label={fatLabel(choice, tablespoon)}
                  selected={current.fat === choice}
                  onPress={() => setFat(choice)}
                  style={styles.fatChip}
                />
              ))}
            </View>
          </View>
        ) : null}

        <Pressable accessibilityRole="button" onPress={() => navigation.navigate("PhotoFix")} hitSlop={8}>
          <AppText weight="700" color={colors.primary}>+ Add something I missed</AppText>
        </Pressable>
        <AppText variant="small" color={colors.muted}>
          Calories come from the food database. The AI names the food and guesses the grams.
        </AppText>

        {unmatched !== -1 ? (
          <Note icon="alert-circle-outline" tone="warn">
            <AppText variant="small" color={colors.primaryDeep}>
              {`Item ${unmatched + 1} is not in the food database. Fix it or remove it before you add the meal.`}
            </AppText>
          </Note>
        ) : null}
        {saveError ? <AppText accessibilityRole="alert" color={colors.danger}>{saveError}</AppText> : null}
        <Button label={saving ? "Saving…" : `Add to ${meal} · ${kcal(totals.calories)}`} onPress={() => void save()} disabled={!canSave} />
        <Pressable accessibilityRole="button" onPress={() => void retake()} hitSlop={8} style={styles.center}>
          <AppText weight="700" color={colors.primary}>{photoUri ? "Retake photo" : "Start again"}</AppText>
        </Pressable>
      </View>
    </Screen>
  );
}

function fatLabel(choice: FatChoice, tablespoon: CookingFat): string {
  if (choice === "none") return "No";
  if (choice === "little") return `A little +${Math.round(tablespoon.calories / 2)}`;
  return `A lot +${Math.round(tablespoon.calories)}`;
}

function ItemRow({ item, number, divider, onOpen }: { item: CheckItem; number: number; divider: boolean; onOpen: () => void }) {
  const nutrition = itemNutrition(item);
  return (
    <View style={[styles.item, divider ? styles.divider : null]}>
      <NumberBadge value={number} />
      <View style={styles.flex}>
        <AppText weight="700" numberOfLines={2}>{item.food?.name ?? item.name}</AppText>
        {item.food && nutrition ? (
          <View style={styles.itemMeta}>
            <SourceBadge food={item.food} />
            <AppText variant="small" color={colors.muted}>{kcal(nutrition.calories)}</AppText>
          </View>
        ) : (
          <AppText variant="small" color={colors.danger}>Not in the food database</AppText>
        )}
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Fix ${item.food?.name ?? item.name}, ${grams(item.grams)}`}
        onPress={onOpen}
        style={styles.gramsPill}
      >
        <AppText weight="700">{item.food ? grams(item.grams) : "Fix"}</AppText>
        <Ionicons name="chevron-down" size={14} color={colors.ink} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 0, gap: 0 },
  body: { padding: spacing.lg, gap: spacing.lg },
  flex: { flex: 1, minWidth: 0 },
  center: { alignSelf: "center", paddingVertical: spacing.sm },
  summary: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  total: { fontSize: 34, lineHeight: 40 },
  range: { alignItems: "flex-end", gap: spacing.xs, maxWidth: 150 },
  rangeTrack: { width: 120, height: 6, borderRadius: 3, overflow: "hidden" },
  items: { paddingVertical: spacing.xs },
  item: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingVertical: spacing.md },
  divider: { borderTopWidth: 1, borderTopColor: colors.border },
  itemMeta: { flexDirection: "row", alignItems: "center", gap: spacing.sm, marginTop: 2 },
  gramsPill: {
    minHeight: 40,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceRaised
  },
  fatCard: { gap: spacing.md, padding: spacing.lg, borderRadius: radius.lg, backgroundColor: colors.dangerSoft },
  fatHeading: { flexDirection: "row", gap: spacing.sm },
  fatChoices: { flexDirection: "row", gap: spacing.sm },
  fatChip: { flex: 1, paddingHorizontal: spacing.sm, backgroundColor: colors.surface, borderColor: colors.surface }
});
