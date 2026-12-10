import { Ionicons } from "@expo/vector-icons";
import { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MutableRefObject, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Switch, View } from "react-native";

import { authClient } from "@/auth/authClient";
import { AppText } from "@/components/AppText";
import { Button } from "@/components/Button";
import { Card } from "@/components/Card";
import { macroColors } from "@/components/MacroRings";
import { Overline } from "@/components/Overline";
import { Screen } from "@/components/Screen";
import { ScreenTitle } from "@/components/ScreenTitle";
import { Segmented } from "@/components/Segmented";
import { TextField } from "@/components/TextField";
import { waterServingMl } from "@/config/defaults";
import { featureFlags } from "@/config/features";
import { colors, radius, spacing } from "@/config/theme";
import { GoalConfirmationRequiredError, profileRepository } from "@/repositories/profileRepository";
import { formatGoalExplanation, kilogramsFromPounds, poundsFromKilograms } from "@/services/goalPresentation";
import { goalFromSplit } from "@/services/nutritionMath";
import { useAppStore } from "@/store/useAppStore";
import {
  captureUserSessionEpoch,
  isUserSessionEpochCurrent
} from "@/store/useOfflineStore";
import { CalculatedGoal, GoalInput, GoalType, StoredGoal } from "@/types/domain";
import { RootStackParamList } from "@/types/navigation";

type Props = NativeStackScreenProps<RootStackParamList, "Goals">;

const presets = [
  { label: "Balanced", carbs: 50, fat: 30, protein: 20 },
  { label: "High protein", carbs: 40, fat: 25, protein: 35 },
  { label: "Low carb", carbs: 25, fat: 45, protein: 30 },
  { label: "Keto", carbs: 10, fat: 70, protein: 20 }
];

type Split = { carbs: number; fat: number; protein: number };
type SessionOwner = { userId: string; epoch: number };

export function GoalsScreen(props: Props) {
  const session = authClient.useSession();
  const userId = session.data?.user.id;
  const liveUserId = useRef(userId);
  liveUserId.current = userId;
  return <GoalsContent key={userId ?? "signed-out"} {...props} userId={userId} liveUserId={liveUserId} />;
}

function GoalsContent({
  navigation,
  userId,
  liveUserId
}: Props & {
  userId: string | undefined;
  liveUserId: MutableRefObject<string | undefined>;
}) {
  const queryClient = useQueryClient();
  const localGoal = useAppStore((state) => state.goal);
  const syncServerGoal = useAppStore((state) => state.syncServerGoal);
  const updateGoal = useAppStore((state) => state.updateGoal);
  const goalQuery = useQuery({
    queryKey: ["goal", userId],
    queryFn: profileRepository.getGoal,
    enabled: Boolean(userId)
  });
  const profileQuery = useQuery({
    queryKey: ["profile", userId],
    queryFn: profileRepository.get,
    enabled: Boolean(userId)
  });
  const serverGoal = goalQuery.data;
  const imperial = profileQuery.data?.measurementSystem === "imperial";

  const [calories, setCalories] = useState("");
  const [split, setSplit] = useState<Split>({ carbs: 40, fat: 30, protein: 30 });
  const [waterCups, setWaterCups] = useState(String(Math.round(localGoal.waterMl / waterServingMl)));
  const [goalWeight, setGoalWeight] = useState("");
  const [goalType, setGoalType] = useState<GoalType>("maintain");
  /** Weekly pace in kg, always positive; the goal type gives the direction. */
  const [rateKg, setRateKg] = useState(0);
  const [manualTarget, setManualTarget] = useState(false);
  const [edited, setEdited] = useState(false);
  const [openMacro, setOpenMacro] = useState<keyof Split>();
  const [calculation, setCalculation] = useState<CalculatedGoal>();
  const [confirmingWarnings, setConfirmingWarnings] = useState(false);

  useEffect(() => {
    if (!serverGoal || !userId) return;
    syncServerGoal(serverGoal, userId);
    setCalories(String(Math.round(Number(serverGoal.calorieTargetKcal))));
    setGoalWeight(String(roundWeight(imperial ? poundsFromKilograms(Number(serverGoal.targetWeightKg)) : Number(serverGoal.targetWeightKg))));
    setGoalType(serverGoal.goalType);
    setRateKg(Math.abs(Number(serverGoal.weeklyRateKg)) || 0);
    setSplit(splitFromServerGoal(serverGoal));
    setManualTarget(serverGoal.isManualCalorieTarget);
    setEdited(false);
  }, [imperial, serverGoal, syncServerGoal, userId]);

  const parsedCalories = Number(calories) || 0;
  const caloriesInvalid = manualTarget && (parsedCalories < 800 || parsedCalories > 10000);
  const displayedTarget = calculation
    ? Number(calculation.calorieTargetKcal)
    : manualTarget
      ? parsedCalories
      : Number(serverGoal?.calorieTargetKcal ?? 0);
  const grams = useMemo(() => goalFromSplit(displayedTarget, split), [displayedTarget, split]);
  const splitTotal = split.carbs + split.fat + split.protein;
  const weeklyRateKg = goalType === "maintain" ? 0 : goalType === "lose" ? -rateKg : rateKg;
  const unit = imperial ? "lb" : "kg";

  function goalInput(): GoalInput | undefined {
    if (!serverGoal) return undefined;
    return buildGoalInput(serverGoal, {
      goalType,
      weeklyRateKg,
      displayedTargetWeight: goalWeight,
      imperial,
      split,
      manualCalories: manualTarget ? parsedCalories : undefined
    });
  }

  const calculateMutation = useMutation({
    mutationFn: async ({ owner }: { owner: SessionOwner }) => {
      if (!isSessionOwnerCurrent(owner, liveUserId)) return undefined;
      const input = goalInput();
      if (!input) throw new Error("No saved goal was found.");
      const result = await profileRepository.calculateGoal(input);
      return isSessionOwnerCurrent(owner, liveUserId) ? result : undefined;
    },
    onSuccess: (value, { owner }) => {
      if (!value || !isSessionOwnerCurrent(owner, liveUserId)) return;
      setCalculation(value);
      setConfirmingWarnings(false);
    }
  });

  const adaptiveMutation = useMutation({
    mutationFn: async ({ enabled, owner }: { enabled: boolean; owner: SessionOwner }) => {
      const goal = await profileRepository.setAdaptiveTarget(enabled);
      return isSessionOwnerCurrent(owner, liveUserId) ? goal : undefined;
    },
    onSuccess: (goal, { owner }) => {
      if (!goal || !isSessionOwnerCurrent(owner, liveUserId)) return;
      queryClient.setQueryData(["goal", owner.userId], goal);
      void queryClient.invalidateQueries({ queryKey: ["weight", owner.userId] });
    }
  });

  const saveMutation = useMutation({
    mutationFn: async ({ confirmed, owner }: { confirmed: boolean; owner: SessionOwner }) => {
      if (!isSessionOwnerCurrent(owner, liveUserId)) return undefined;
      const input = goalInput();
      if (!input || !calculation) throw new Error("Review the calculated goal before saving.");
      const result = await profileRepository.saveGoal(input, calculation, confirmed ? calculation.warnings : []);
      return isSessionOwnerCurrent(owner, liveUserId) ? result : undefined;
    },
    onSuccess: (result, { owner }) => {
      if (!result || !isSessionOwnerCurrent(owner, liveUserId)) return;
      queryClient.setQueryData(["goal", owner.userId], result.goal);
      syncServerGoal(result.goal, owner.userId);
      if (featureFlags.water.enabled) {
        const cups = Number(waterCups);
        updateGoal({ waterMl: Number.isFinite(cups) && cups > 0 ? Math.round(cups) * waterServingMl : localGoal.waterMl });
      }
      navigation.goBack();
    },
    onError: (error, { owner }) => {
      if (!isSessionOwnerCurrent(owner, liveUserId)) return;
      if (error instanceof GoalConfirmationRequiredError) setConfirmingWarnings(true);
    }
  });

  /** Every edit makes the last review stale. */
  function changed() {
    setCalculation(undefined);
    setEdited(true);
  }

  function adjust(key: keyof Split, delta: number) {
    setSplit((current) => ({ ...current, [key]: Math.max(0, Math.min(100, current[key] + delta)) }));
    changed();
  }

  function chooseGoalType(next: GoalType) {
    setGoalType(next);
    if (next !== "maintain" && !rateKg) setRateKg(paceKg(paceChoices[unit][1], imperial));
    changed();
  }

  function toggleManual(on: boolean) {
    if (on && !manualTarget) setCalories(String(Math.round(displayedTarget)));
    setManualTarget(on);
    changed();
  }

  function review() {
    if (caloriesInvalid) return;
    if (splitTotal !== 100 || !Number(goalWeight)) return;
    const owner = captureSessionOwner(userId);
    if (owner) calculateMutation.mutate({ owner });
  }

  function setAdaptive(enabled: boolean) {
    const owner = captureSessionOwner(userId);
    if (owner) adaptiveMutation.mutate({ enabled, owner });
  }

  function save(confirmed: boolean) {
    const owner = captureSessionOwner(userId);
    if (owner) saveMutation.mutate({ confirmed, owner });
  }

  if ((goalQuery.isPending || profileQuery.isPending) && !serverGoal) {
    return <StatusScreen navigation={navigation} title="Loading goals" loading />;
  }

  if ((goalQuery.isError || profileQuery.isError) && !serverGoal) {
    return <StatusScreen navigation={navigation} title="We could not load your goals" message="Check your connection, then try again." actionLabel="Try again" onAction={() => { void goalQuery.refetch(); void profileQuery.refetch(); }} />;
  }

  if (!serverGoal) {
    return <StatusScreen navigation={navigation} title="No saved goal yet" message="Complete onboarding first so OpenBowl can calculate your estimate." />;
  }

  const busy = calculateMutation.isPending || saveMutation.isPending;
  const adaptive = adaptiveMutation.isPending ? adaptiveMutation.variables.enabled : serverGoal.adaptiveTarget !== false;
  const error = calculateMutation.error ?? saveMutation.error;
  const currentWeightKg = Number(serverGoal.currentWeightKg);
  const macroRows: { key: keyof Split; label: string; grams: number; detail: string }[] = [
    {
      key: "protein",
      label: "Protein",
      grams: grams.proteinGrams,
      detail: currentWeightKg > 0 ? `${roundWeight(grams.proteinGrams / currentWeightKg)} g per kg` : `${split.protein}% of kcal`
    },
    { key: "carbs", label: "Carbs", grams: grams.carbGrams, detail: `${split.carbs}% of kcal` },
    { key: "fat", label: "Fat", grams: grams.fatGrams, detail: `${split.fat}% of kcal` }
  ];

  return (
    <Screen contentStyle={styles.screen}>
      <ScreenTitle title="Goals" onBack={() => navigation.goBack()} />

      {(goalQuery.isError || profileQuery.isError) && serverGoal ? (
        <Card style={styles.warningCard}>
          <AppText color={colors.danger}>Offline. Showing the last synchronized goal. Saving is disabled.</AppText>
        </Card>
      ) : null}

      <Card style={styles.card}>
        <Overline>Daily target</Overline>
        <View style={styles.targetRow}>
          <AppText variant="display">{formatKcal(displayedTarget)}</AppText>
          <AppText color={colors.muted}>kcal</AppText>
        </View>
        {edited && !calculation && !manualTarget ? (
          <AppText variant="small" color={colors.muted}>Your changes may move this number. Review below to see it.</AppText>
        ) : null}
        <View style={styles.divider} />
        <View style={styles.toggleRow}>
          <View style={styles.flex}>
            <AppText weight="600">Adaptive</AppText>
            <AppText variant="small" color={colors.muted}>Adjusts weekly from your logs and weight</AppText>
          </View>
          <Switch
            accessibilityLabel="Adaptive"
            value={adaptive}
            disabled={adaptiveMutation.isPending || goalQuery.isError}
            onValueChange={setAdaptive}
            trackColor={{ false: colors.track, true: colors.primary }}
            thumbColor={colors.onPrimary}
          />
        </View>
        {adaptiveMutation.isError ? <AppText variant="small" color={colors.danger}>The switch did not save. Try again.</AppText> : null}
        <View style={styles.divider} />
        <View style={styles.toggleRow}>
          <View style={styles.flex}>
            <AppText weight="600">Set my own number</AppText>
            <AppText variant="small" color={colors.muted}>
              {manualTarget ? "This will be saved as a manual target." : "This target comes from the server estimate."}
            </AppText>
          </View>
          <Switch
            accessibilityLabel="Set my own number"
            value={manualTarget}
            onValueChange={toggleManual}
            trackColor={{ false: colors.track, true: colors.primary }}
            thumbColor={colors.onPrimary}
          />
        </View>
        {manualTarget ? (
          <TextField
            label="Calories per day"
            value={calories}
            onChangeText={(value) => {
              setCalories(value);
              changed();
            }}
            keyboardType="number-pad"
            error={caloriesInvalid ? "Enter 800 to 10,000 calories." : undefined}
          />
        ) : null}
      </Card>

      <View style={styles.section}>
        <Overline>Goal</Overline>
        <Segmented
          options={[{ value: "lose", label: "Lose" }, { value: "maintain", label: "Maintain" }, { value: "gain", label: "Gain" }]}
          value={goalType}
          onChange={chooseGoalType}
        />
        {goalType !== "maintain" ? (
          <PaceChips
            unit={unit}
            choices={paceChoices[unit]}
            selectedKg={rateKg}
            imperial={imperial}
            onChange={(rate) => {
              setRateKg(paceKg(rate, imperial));
              changed();
            }}
          />
        ) : null}
        <AppText variant="small" color={colors.muted}>{paceLine(goalType, rateKg, imperial, unit)}</AppText>
        <TextField
          label={`Goal weight (${unit})`}
          value={goalWeight}
          onChangeText={(value) => { setGoalWeight(value); changed(); }}
          keyboardType="decimal-pad"
        />
      </View>

      <View style={styles.section}>
        <View style={styles.sectionHeader}>
          <Overline>Macros</Overline>
          {splitTotal !== 100 ? <AppText variant="small" weight="700" color={colors.danger}>{splitTotal}%</AppText> : null}
        </View>
        <View style={styles.presetRow}>
          {presets.map((preset) => {
            const active = preset.carbs === split.carbs && preset.fat === split.fat && preset.protein === split.protein;
            return (
              <Pressable
                key={preset.label}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => { setSplit({ carbs: preset.carbs, fat: preset.fat, protein: preset.protein }); changed(); }}
                style={[styles.chip, active ? styles.chipSelected : null]}
              >
                <AppText variant="small" weight="700" color={active ? colors.primaryDeep : colors.ink}>{preset.label}</AppText>
              </Pressable>
            );
          })}
        </View>
        <Card style={styles.macroCard}>
          {macroRows.map((row, index) => (
            <MacroRow
              key={row.key}
              first={index === 0}
              label={row.label}
              detail={row.detail}
              grams={row.grams}
              percent={split[row.key]}
              color={macroColors[row.key]}
              open={openMacro === row.key}
              onToggle={() => setOpenMacro((current) => (current === row.key ? undefined : row.key))}
              onAdjust={(delta) => adjust(row.key, delta)}
            />
          ))}
        </Card>
        {splitTotal !== 100 ? <AppText variant="small" color={colors.danger}>Adjust the percentages until they add up to 100%.</AppText> : null}
      </View>

      <Pressable accessibilityRole="button" accessibilityLabel="Weekly check-in" onPress={() => navigation.navigate("CheckIn")} style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}>
        <Card style={styles.checkInRow}>
          <View style={styles.rowIcon}>
            <Ionicons name="sync" size={18} color={colors.ink} />
          </View>
          <View style={styles.flex}>
            <AppText weight="700">Weekly check-in</AppText>
            <AppText variant="small" color={colors.muted}>Mondays, after your weigh-in</AppText>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.subtle} />
        </Card>
      </Pressable>

      {featureFlags.water.enabled ? (
        <View style={styles.section}>
          <Overline>Water</Overline>
          <TextField label="Water goal (cups)" value={waterCups} onChangeText={setWaterCups} keyboardType="number-pad" />
        </View>
      ) : null}

      {!calculation ? (
        <Button label="Review calculated goal" icon="calculator" disabled={busy || goalQuery.isError || profileQuery.isError} onPress={review} />
      ) : !confirmingWarnings ? (
        <Card style={styles.card}>
          <AppText variant="h3" weight="800">Review this estimate</AppText>
          {formatGoalExplanation(calculation).map((line) => <AppText key={line} color={colors.muted}>{line}</AppText>)}
          <GoalWarnings calculation={calculation} />
          <Button label="Save goals" icon="checkmark" disabled={busy} onPress={() => save(false)} />
        </Card>
      ) : (
        <Card style={styles.warningCard}>
          <AppText variant="h3" weight="800" color={colors.danger}>Confirm safety warning</AppText>
          <GoalWarnings calculation={calculation} />
          <AppText color={colors.muted}>This is a second confirmation. Save only if you understand these warnings.</AppText>
          <Button label="I understand, save" disabled={busy} onPress={() => save(true)} />
        </Card>
      )}

      {error && !(error instanceof GoalConfirmationRequiredError) ? (
        <AppText color={colors.danger}>{error instanceof Error ? error.message : "Could not update your goal."}</AppText>
      ) : null}
    </Screen>
  );
}

function captureSessionOwner(userId: string | undefined): SessionOwner | undefined {
  return userId ? { userId, epoch: captureUserSessionEpoch(userId) } : undefined;
}

function isSessionOwnerCurrent(
  owner: SessionOwner,
  liveUserId: MutableRefObject<string | undefined>
): boolean {
  return liveUserId.current === owner.userId && isUserSessionEpochCurrent(owner.userId, owner.epoch);
}

type GoalEdits = {
  goalType: GoalType;
  /** Signed: negative to lose, 0 to maintain, positive to gain. */
  weeklyRateKg: number;
  displayedTargetWeight: string;
  imperial: boolean;
  split: Split;
  manualCalories?: number;
};

function buildGoalInput(goal: StoredGoal, edits: GoalEdits): GoalInput {
  const targetWeight = Number(edits.displayedTargetWeight);
  return {
    goalType: edits.goalType,
    startingWeightKg: Number(goal.startingWeightKg),
    currentWeightKg: Number(goal.currentWeightKg),
    targetWeightKg: edits.imperial ? kilogramsFromPounds(targetWeight) : targetWeight,
    weeklyRateKg: edits.weeklyRateKg,
    activityLevel: goal.activityLevel,
    plannedExerciseInActivity: goal.plannedExerciseInActivity,
    targetMode: "percentage",
    macros: { protein: edits.split.protein, carbohydrate: edits.split.carbs, fat: edits.split.fat },
    ...(edits.manualCalories ? { manualCalorieTargetKcal: edits.manualCalories } : {})
  };
}

/** Pace chips in the user's unit, the same choices as onboarding. */
const paceChoices: Record<"kg" | "lb", number[]> = {
  kg: [0.25, 0.5, 0.75, 1],
  lb: [0.5, 1, 1.5, 2]
};

/** About 7,700 kcal per kg of body weight, spread over the week. */
const KCAL_PER_KG = 7700;

function paceKg(displayedRate: number, imperial: boolean): number {
  return imperial ? kilogramsFromPounds(displayedRate) : displayedRate;
}

function paceLine(goalType: GoalType, rateKg: number, imperial: boolean, unit: string): string {
  if (goalType === "maintain") return "Maintain aims to eat about what you burn each day.";
  const rate = Math.round((imperial ? poundsFromKilograms(rateKg) : rateKg) * 100) / 100;
  const kcal = formatKcal((rateKg * KCAL_PER_KG) / 7);
  return `${rate} ${unit} a week is about ${kcal} kcal a day ${goalType === "lose" ? "under" : "over"} your burn.`;
}

function formatKcal(value: number): string {
  return Math.round(value).toLocaleString("en-US");
}

function splitFromServerGoal(goal: StoredGoal): Split {
  const audit = goal.equationInputs as StoredGoal["equationInputs"] & { macros?: { protein: number; carbohydrate: number; fat: number } };
  if (goal.targetMode === "percentage" && audit.macros) {
    return { protein: audit.macros.protein, carbs: audit.macros.carbohydrate, fat: audit.macros.fat };
  }
  const calories = Number(goal.calorieTargetKcal);
  return {
    protein: Math.round((Number(goal.proteinTargetG) * 4 * 100) / calories),
    carbs: Math.round((Number(goal.carbohydrateTargetG) * 4 * 100) / calories),
    fat: Math.round((Number(goal.fatTargetG) * 9 * 100) / calories)
  };
}

function roundWeight(value: number): number {
  return Math.round(value * 10) / 10;
}

function GoalWarnings({ calculation }: { calculation: CalculatedGoal }) {
  return (
    <View style={styles.warningList}>
      {calculation.warnings.includes("LOW_CALORIE_TARGET") ? <AppText color={colors.danger}>Below 1,200 kcal/day. Consider speaking with a qualified clinician.</AppText> : null}
      {calculation.warnings.includes("EXTREME_RATE") ? <AppText color={colors.danger}>Faster than 1 kg/week. This may be unsafe or hard to sustain.</AppText> : null}
    </View>
  );
}

function PaceChips({ unit, choices, selectedKg, imperial, onChange }: { unit: string; choices: number[]; selectedKg: number; imperial: boolean; onChange: (rate: number) => void }) {
  return (
    <View style={styles.paceRow}>
      {choices.map((rate) => {
        const selected = Math.abs(paceKg(rate, imperial) - selectedKg) < 0.01;
        return (
          <Pressable
            key={rate}
            accessibilityRole="button"
            accessibilityLabel={`${rate} ${unit} a week`}
            accessibilityState={{ selected }}
            onPress={() => onChange(rate)}
            style={[styles.chip, styles.paceChip, selected ? styles.chipSelected : null]}
          >
            <AppText variant="small" weight="700" color={selected ? colors.primaryDeep : colors.ink}>{rate} {unit}/wk</AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

/** One macro: dot, name and a detail line, grams on the right. Tap to change its share. */
function MacroRow({ label, detail, grams, percent, color, open, first, onToggle, onAdjust }: { label: string; detail: string; grams: number; percent: number; color: string; open: boolean; first: boolean; onToggle: () => void; onAdjust: (delta: number) => void }) {
  return (
    <View style={[styles.macroRow, first ? null : styles.macroRowLine]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}, ${grams} g, ${detail}`}
        accessibilityState={{ expanded: open }}
        onPress={onToggle}
        style={styles.macroHead}
      >
        <View style={[styles.dot, { backgroundColor: color }]} />
        <View style={styles.flex}>
          <AppText weight="600">{label}</AppText>
          <AppText variant="small" color={colors.muted}>{detail}</AppText>
        </View>
        <AppText variant="h3" weight="700">{grams} g</AppText>
        <Ionicons name={open ? "chevron-down" : "chevron-forward"} size={18} color={colors.subtle} />
      </Pressable>
      {open ? (
        <View style={styles.stepperRow}>
          <AppText variant="small" color={colors.muted} style={styles.flex}>Share of calories</AppText>
          <Pressable accessibilityRole="button" accessibilityLabel={`Decrease ${label}`} onPress={() => onAdjust(-5)} style={styles.stepper}><AppText weight="800">−</AppText></Pressable>
          <AppText variant="h3" weight="700" style={styles.percent}>{percent}%</AppText>
          <Pressable accessibilityRole="button" accessibilityLabel={`Increase ${label}`} onPress={() => onAdjust(5)} style={styles.stepper}><AppText weight="800">+</AppText></Pressable>
        </View>
      ) : null}
    </View>
  );
}

function StatusScreen({ navigation, title, message, loading, actionLabel, onAction }: { navigation: Props["navigation"]; title: string; message?: string; loading?: boolean; actionLabel?: string; onAction?: () => void }) {
  return (
    <Screen contentStyle={styles.screen}>
      <ScreenTitle title="Goals" onBack={() => navigation.goBack()} />
      <Card style={styles.statusCard}>
        {loading ? <ActivityIndicator color={colors.primary} /> : null}
        <AppText variant="h3" weight="800">{title}</AppText>
        {message ? <AppText color={colors.muted}>{message}</AppText> : null}
        {actionLabel && onAction ? <Button label={actionLabel} onPress={onAction} /> : null}
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: { gap: spacing.lg },
  card: { gap: spacing.md },
  section: { gap: spacing.md },
  sectionHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  flex: { flex: 1 },
  statusCard: { gap: spacing.md, alignItems: "center" },
  warningCard: { gap: spacing.md, borderColor: colors.danger },
  warningList: { gap: spacing.sm },
  targetRow: { flexDirection: "row", alignItems: "baseline", gap: spacing.sm },
  divider: { height: 1, backgroundColor: colors.border },
  checkInRow: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  rowIcon: { width: 40, height: 40, borderRadius: radius.pill, alignItems: "center", justifyContent: "center", backgroundColor: colors.surfaceRaised },
  toggleRow: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  paceRow: { flexDirection: "row", gap: spacing.sm },
  presetRow: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  chip: { minHeight: 40, paddingHorizontal: spacing.md, borderRadius: radius.chip, alignItems: "center", justifyContent: "center", backgroundColor: colors.track, borderWidth: 1, borderColor: colors.track },
  paceChip: { flex: 1, paddingHorizontal: spacing.xs },
  chipSelected: { backgroundColor: colors.primarySoft, borderColor: colors.primary },
  macroCard: { paddingVertical: spacing.xs },
  macroRow: { paddingVertical: spacing.md, gap: spacing.md },
  macroRowLine: { borderTopWidth: 1, borderTopColor: colors.border },
  macroHead: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  dot: { width: 8, height: 8, borderRadius: radius.pill },
  stepperRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  stepper: { width: 40, height: 40, borderRadius: radius.pill, alignItems: "center", justifyContent: "center", backgroundColor: colors.surfaceRaised, borderWidth: 1, borderColor: colors.border },
  percent: { minWidth: 54, textAlign: "center" }
});
