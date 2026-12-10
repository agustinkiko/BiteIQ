import { Ionicons } from "@expo/vector-icons";
import { NativeStackScreenProps } from "@react-navigation/native-stack";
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
import { usePot, useRefreshHousehold } from "@/hooks/useHousehold";
import { createClientId } from "@/repositories/diaryRepository";
import { Pot } from "@/repositories/householdRepository";
import { formatNumber, mealWord } from "@/services/amounts";
import { todayKey } from "@/services/dates";
import { mealTypeForNow } from "@/services/meals";
import { RootStackParamList } from "@/types/navigation";

type Props = NativeStackScreenProps<RootStackParamList, "PotShare">;
type ShareUnit = "g" | "bowls" | "pct";

const OTHER_COLORS = [colors.accent, dataColors.carbs, dataColors.fat, dataColors.protein];

/** Log your share (Penpot H4): grams, bowls or a share of the pot, priced from the cooked weight. */
export function PotShareScreen({ navigation, route }: Props) {
  const { potId } = route.params;
  const date = route.params.date ?? todayKey();
  const mealType = route.params.mealType ?? mealTypeForNow();
  const pot = usePot(potId);
  const day = useDayLog(date);
  const refreshHousehold = useRefreshHousehold();
  const [unit, setUnit] = useState<ShareUnit>("g");
  const [amountText, setAmountText] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const clientId = useRef(createClientId());
  const amountInput = useRef<TextInput>(null);

  const filled = useRef(false);
  useEffect(() => {
    if (filled.current || !pot.data) return;
    filled.current = true;
    setAmountText(String(Math.round(Number(pot.data.suggestedGrams))));
  }, [pot.data]);

  if (!pot.data) {
    return (
      <Screen contentStyle={styles.screen}>
        <ScreenTitle title="Shared pot" onBack={() => navigation.goBack()} />
        {pot.isLoading ? (
          <View style={styles.centered}>
            <ActivityIndicator color={colors.primary} />
          </View>
        ) : (
          <AppText color={colors.muted}>
            {pot.isError ? "Shared pots need a connection. Reconnect to log your share." : "This pot is not in your kitchen any more."}
          </AppText>
        )}
      </Screen>
    );
  }

  const data: Pot = pot.data;
  const cooked = Number(data.cookedGrams);
  const left = Number(data.leftGrams);
  const bowl = cooked / Number(data.servings);
  const amount = parseAmount(amountText);
  const grams = unit === "g" ? amount : unit === "bowls" ? amount * bowl : (amount / 100) * cooked;
  const factor = cooked > 0 ? grams / cooked : 0;
  const calories = Number(data.calorieTotal) * factor;
  const macro = (name: string) => Number(data.nutrientTotals[name]?.amount ?? 0) * factor;
  const lastOther = [...data.shares].reverse().find((share) => !share.isYou);
  const others = data.shares.filter((share) => !share.isYou).map((share) => share.name);
  const watchers = [...new Set([...(data.cook.isYou ? [] : [data.cook.name]), ...others])];

  function setGrams(value: number) {
    const rounded = Math.round(value);
    setUnit("g");
    setAmountText(String(rounded));
  }

  function changeUnit(next: ShareUnit) {
    if (next === unit) return;
    const value = next === "g" ? grams : next === "bowls" ? grams / bowl : (grams / cooked) * 100;
    setUnit(next);
    setAmountText(formatNumber(next === "g" ? Math.round(value) : Math.round(value * 10) / 10));
  }

  async function add() {
    if (saving) return;
    const rounded = Math.round(grams * 10) / 10;
    if (rounded <= 0) {
      setError("Enter how much you took.");
      return;
    }
    if (rounded > left) {
      setError(`Only ${Math.floor(left).toLocaleString("en-US")} g is left in the pot.`);
      return;
    }
    setSaving(true);
    setError(undefined);
    try {
      await day.createPotShare({ potId, grams: rounded, mealType, clientId: clientId.current });
      void refreshHousehold();
      navigation.navigate("MainTabs");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Your share was not added. Try again.");
      void pot.refetch();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Screen contentStyle={styles.screen}>
      <ScreenTitle title={data.name} titleLines={2} onBack={() => navigation.goBack()} />
      <KitchenBadge label={`Shared pot · cooked by ${data.cook.isYou ? "you" : data.cook.name}, ${cookedTime(data.cookedAt)}`} />

      <Card style={styles.potCard}>
        <Overline>The pot · {Math.round(cooked).toLocaleString("en-US")} g</Overline>
        <PotBar pot={data} />
        <View style={styles.legend}>
          {data.shares.map((share, index) => (
            <Legend key={share.userId} color={share.isYou ? colors.primary : OTHER_COLORS[index % OTHER_COLORS.length]!} label={`${share.isYou ? "You" : share.name} ${Math.round(Number(share.grams)).toLocaleString("en-US")} g`} />
          ))}
          <Legend color={colors.track} label={`Left ${Math.round(left).toLocaleString("en-US")} g`} />
        </View>
      </Card>

      <View style={styles.section}>
        <Overline>Your portion</Overline>
        <View style={styles.chips}>
          <Chip label={`1 bowl · ${Math.round(bowl).toLocaleString("en-US")} g`} selected={unit === "g" && Math.round(amount) === Math.round(bowl)} onPress={() => setGrams(bowl)} />
          {lastOther ? <Chip label={`Same as ${lastOther.name}'s`} selected={false} onPress={() => setGrams(Number(lastOther.grams))} /> : null}
          <Chip
            label="Weigh"
            icon
            selected={false}
            onPress={() => {
              changeUnit("g");
              amountInput.current?.focus();
            }}
          />
        </View>
        <Card style={styles.amountCard}>
          <View style={styles.flex}>
            <TextInput
              ref={amountInput}
              accessibilityLabel="Your share"
              value={amountText}
              onChangeText={setAmountText}
              keyboardType="decimal-pad"
              selectTextOnFocus
              editable={!saving}
              style={[styles.amountInput, noBrowserOutline]}
            />
          </View>
          <View style={styles.units}>
            <Segmented
              value={unit}
              onChange={changeUnit}
              options={[
                { value: "g", label: "g" },
                { value: "bowls", label: "bowls" },
                { value: "pct", label: "% pot" }
              ]}
            />
          </View>
        </Card>
      </View>

      <Card style={styles.calorieCard}>
        <View style={styles.calorieRow}>
          <AppText variant="display" color={colors.primary} style={styles.calorieNumber}>{Math.round(calories).toLocaleString("en-US")}</AppText>
          <AppText color={colors.muted}>kcal</AppText>
        </View>
        <View style={styles.macroRow}>
          <Legend color={dataColors.protein} label={`Protein ${Math.round(macro("protein"))} g`} />
          <Legend color={dataColors.carbs} label={`Carbs ${Math.round(macro("carbohydrate"))} g`} />
          <Legend color={dataColors.fat} label={`Fat ${Math.round(macro("fat"))} g`} />
        </View>
      </Card>

      <View style={styles.note}>
        <AppText variant="small" weight="700">From the recipe and the cooked weight.</AppText>
        <AppText variant="small" color={colors.muted}>Added toppings? Log them on their own so the pot stays exact.</AppText>
      </View>

      {error ? <AppText accessibilityRole="alert" color={colors.danger}>{error}</AppText> : null}
      <Button
        label={saving ? "Adding…" : left <= 0 ? "The pot is empty" : `Add to ${mealWord(mealType)} · ${Math.round(calories).toLocaleString("en-US")} kcal`}
        disabled={saving || left <= 0}
        onPress={() => void add()}
      />
      {watchers.length > 0 ? (
        <AppText variant="small" color={colors.muted} style={styles.center}>
          {listNames(watchers)} {watchers.length === 1 ? "sees" : "see"} “{Math.round(grams).toLocaleString("en-US")} g taken”. Never your calories or goals.
        </AppText>
      ) : null}
    </Screen>
  );
}

/** Each person's grams, then what is left, as one bar. */
function PotBar({ pot }: { pot: Pot }) {
  const cooked = Number(pot.cookedGrams);
  return (
    <View style={styles.bar} accessibilityLabel={`${Math.round(Number(pot.takenGrams))} g taken, ${Math.round(Number(pot.leftGrams))} g left`}>
      {pot.shares.map((share, index) => (
        <View
          key={share.userId}
          style={{
            width: `${Math.min(100, (Number(share.grams) / cooked) * 100)}%`,
            backgroundColor: share.isYou ? colors.primary : OTHER_COLORS[index % OTHER_COLORS.length]
          }}
        />
      ))}
    </View>
  );
}

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <View style={styles.legendItem}>
      <View style={[styles.dot, { backgroundColor: color }]} />
      <AppText variant="small">{label}</AppText>
    </View>
  );
}

function Chip({ label, selected, onPress, icon }: { label: string; selected: boolean; onPress: () => void; icon?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={[styles.chip, selected ? styles.chipSelected : null]}
    >
      {icon ? <Ionicons name="scale-outline" size={16} color={colors.ink} /> : null}
      <AppText variant="small" weight="700" color={selected ? colors.primaryDeep : colors.ink}>{label}</AppText>
    </Pressable>
  );
}

function listNames(names: string[]): string {
  if (names.length <= 2) return names.join(" and ");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** "6:40 pm", or "Mon 6:40 pm" for an earlier day. */
function cookedTime(iso: string): string {
  const date = new Date(iso);
  const time = date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).toLowerCase();
  return date.toDateString() === new Date().toDateString() ? time : `${date.toLocaleDateString("en-US", { weekday: "short" })} ${time}`;
}

function parseAmount(text: string): number {
  const parsed = Number(text.trim().replace(",", "."));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

const styles = StyleSheet.create({
  screen: { gap: spacing.lg },
  flex: { flex: 1, minWidth: 0 },
  center: { textAlign: "center" },
  centered: { alignItems: "center", padding: spacing.xl },
  section: { gap: spacing.sm },
  potCard: { gap: spacing.md },
  bar: { height: 14, flexDirection: "row", overflow: "hidden", borderRadius: radius.pill, backgroundColor: colors.track },
  legend: { flexDirection: "row", flexWrap: "wrap", columnGap: spacing.lg, rowGap: spacing.xs },
  legendItem: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  dot: { width: 8, height: 8, borderRadius: 4 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  chip: {
    minHeight: 40,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    borderRadius: radius.chip,
    paddingHorizontal: spacing.lg,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1.5,
    borderColor: colors.surfaceRaised
  },
  chipSelected: { backgroundColor: colors.primarySoft, borderColor: colors.primary },
  amountCard: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingVertical: spacing.sm },
  amountInput: { minHeight: 44, color: colors.ink, fontFamily: displayFont, fontSize: 30, padding: 0 },
  units: { width: 196 },
  calorieCard: { gap: spacing.sm },
  calorieRow: { flexDirection: "row", alignItems: "baseline", gap: spacing.sm },
  calorieNumber: { fontSize: 48, lineHeight: 52 },
  macroRow: { flexDirection: "row", flexWrap: "wrap", columnGap: spacing.lg, rowGap: spacing.xs },
  note: { gap: 2, padding: spacing.lg, borderRadius: radius.card, backgroundColor: colors.surfaceRaised }
});
