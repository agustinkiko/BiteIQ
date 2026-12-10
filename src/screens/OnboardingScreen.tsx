import { Ionicons } from "@expo/vector-icons";
import { zodResolver } from "@hookform/resolvers/zod";
import { QueryClient, QueryClientContext, QueryClientProvider, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MutableRefObject, ReactNode, useContext, useEffect, useRef, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { ActivityIndicator, Modal, Pressable, StyleProp, StyleSheet, View, ViewStyle } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";
import { z } from "zod";

import { authClient } from "@/auth/authClient";
import { AppText } from "@/components/AppText";
import { Button } from "@/components/Button";
import { Card } from "@/components/Card";
import { DateField } from "@/components/DateField";
import { GradientFill } from "@/components/GradientFill";
import { Reveal } from "@/components/motion";
import { Overline } from "@/components/Overline";
import { Screen } from "@/components/Screen";
import { Segmented } from "@/components/Segmented";
import { TextField } from "@/components/TextField";
import { colors, dataColors, elevation, gradients, layout, motion, radius, spacing } from "@/config/theme";
import { createClientId } from "@/repositories/diaryRepository";
import { InvitePreview, householdRepository } from "@/repositories/householdRepository";
import {
  GoalConfirmationRequiredError,
  ProfileConfirmationRequiredError,
  profileRepository
} from "@/repositories/profileRepository";
import {
  centimetersFromFeetAndInches,
  feetAndInchesFromCentimeters,
  kilogramsFromPounds
} from "@/services/goalPresentation";
import { useInviteStore } from "@/services/inviteLink";
import { useAppStore } from "@/store/useAppStore";
import {
  captureUserSessionEpoch,
  isUserSessionEpochCurrent
} from "@/store/useOfflineStore";
import {
  CalculatedGoal,
  GoalActivityLevel,
  StoredGoal,
  GoalInput,
  GoalType,
  GoalWarning,
  MeasurementSystem,
  ProfileInput,
  UserProfile
} from "@/types/domain";

const schema = z
  .object({
    displayName: z.string().trim().min(1, "Enter your name."),
    dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick your date of birth."),
    /** "unspecified" means not picked yet. The burn formula needs one of the two. */
    biologicalSex: z.enum(["female", "male", "unspecified"]),
    measurementSystem: z.enum(["metric", "imperial"]),
    heightCm: z.coerce.number().positive(),
    heightFeet: z.coerce.number().min(2).max(8),
    heightInches: z.coerce.number().min(0).max(11.99),
    countryCode: z.string().trim().length(2, "Use a two-letter country code."),
    currentWeight: z.coerce.number().positive(),
    targetWeight: z.coerce.number().positive(),
    weeklyRate: z.coerce.number().min(0).max(5),
    manualTarget: z.boolean(),
    manualCalories: z.coerce.number().positive().optional(),
    proteinPercent: z.coerce.number().min(0).max(100),
    carbohydratePercent: z.coerce.number().min(0).max(100),
    fatPercent: z.coerce.number().min(0).max(100)
  })
  .refine(
    (value) => value.proteinPercent + value.carbohydratePercent + value.fatPercent === 100,
    { path: ["proteinPercent"], message: "Macro percentages must total 100%." }
  )
  .refine((value) => value.biologicalSex !== "unspecified" || value.manualTarget, {
    path: ["biologicalSex"],
    message: "Pick the closer fit, or set your own calories on the next step."
  })
  .refine((value) => !value.manualTarget || value.manualCalories !== undefined, {
    path: ["manualCalories"],
    message: "Enter your calories per day."
  });

type FormValues = z.infer<typeof schema>;
type Step = "about" | "goal" | "activity" | "profileSafety" | "target" | "household";
type SessionOwner = { userId: string; epoch: number };
/** A target the server flagged, plus a gentler pace to compare it with. */
type PaceCheck = { chosen: CalculatedGoal; gentler?: { rate: number; calculation: CalculatedGoal } };

/** Everyday movement, with examples instead of labels like "moderate". Workouts are asked separately. */
const activityOptions: { value: GoalActivityLevel; title: string; example: string }[] = [
  { value: "sedentary", title: "Mostly sitting", example: "Desk job, drive most places" },
  { value: "lightly_active", title: "On my feet some", example: "Walk to errands, light chores" },
  { value: "moderately_active", title: "On my feet all day", example: "Retail, nursing, a busy kitchen" },
  { value: "very_active", title: "Hard physical work", example: "Construction, farm, moving" }
];

const paceChoices: Record<MeasurementSystem, number[]> = {
  metric: [0.25, 0.5, 0.75, 1],
  imperial: [0.5, 1, 1.5, 2]
};

export function OnboardingScreen() {
  const parentQueryClient = useContext(QueryClientContext);
  const [fallbackQueryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } }));
  const fallbackLiveUserId = useRef<string>();
  if (parentQueryClient) return <AuthenticatedOnboardingContent />;
  return (
    <QueryClientProvider client={fallbackQueryClient}>
      <OnboardingContent serverEnabled={false} userId={undefined} accountName={undefined} liveUserId={fallbackLiveUserId} />
    </QueryClientProvider>
  );
}

function AuthenticatedOnboardingContent() {
  const session = authClient.useSession();
  const userId = session.data?.user.id;
  const liveUserId = useRef(userId);
  liveUserId.current = userId;
  return (
    <OnboardingContent
      key={userId ?? "signed-out"}
      serverEnabled
      userId={userId}
      accountName={session.data?.user.name}
      liveUserId={liveUserId}
    />
  );
}

function OnboardingContent({
  serverEnabled,
  userId,
  accountName,
  liveUserId
}: {
  serverEnabled: boolean;
  userId: string | undefined;
  accountName: string | undefined;
  liveUserId: MutableRefObject<string | undefined>;
}) {
  const queryClient = useQueryClient();
  const completeOnboarding = useAppStore((state) => state.completeOnboarding);
  const [step, setStep] = useState<Step>("about");
  const [goalType, setGoalType] = useState<GoalType>("lose");
  const [activityLevel, setActivityLevel] = useState<GoalActivityLevel>("lightly_active");
  const [plannedExercise, setPlannedExercise] = useState(false);
  const [calculation, setCalculation] = useState<CalculatedGoal>();
  const [paceCheck, setPaceCheck] = useState<PaceCheck>();
  /** The person saw the warnings in the pace check and chose to keep their pace. */
  const [warningsAccepted, setWarningsAccepted] = useState(false);
  const [profileWarnings, setProfileWarnings] = useState<GoalWarning[]>([]);
  const [savedProfile, setSavedProfile] = useState<UserProfile>();
  /** The goal saved on step 4. Onboarding ends after step 5, Household. */
  const [savedGoal, setSavedGoal] = useState<StoredGoal>();
  const finishing = useRef(false);
  const loadedProfileUserId = useRef<string>();

  const profileQuery = useQuery({
    queryKey: ["profile", userId],
    queryFn: profileRepository.get,
    enabled: serverEnabled && Boolean(userId),
    retry: false
  });
  const goalQuery = useQuery({
    queryKey: ["goal", userId],
    queryFn: profileRepository.getGoal,
    enabled: serverEnabled && Boolean(userId && profileQuery.data),
    retry: false
  });

  const { control, getValues, handleSubmit, formState, reset, setValue, trigger, watch } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      // Google already told us the name; a saved profile replaces it below.
      displayName: accountName?.trim() ?? "",
      dateOfBirth: "1990-01-01",
      biologicalSex: "unspecified",
      measurementSystem: "metric",
      heightCm: 170,
      heightFeet: 5,
      heightInches: 7,
      countryCode: deviceCountry(),
      currentWeight: 75,
      targetWeight: 70,
      weeklyRate: 0.5,
      manualTarget: false,
      manualCalories: 2200,
      proteinPercent: 30,
      carbohydratePercent: 40,
      fatPercent: 30
    }
  });

  const measurementSystem = watch("measurementSystem");
  const manualTarget = watch("manualTarget");
  const weightUnit = measurementSystem === "metric" ? "kg" : "lb";

  useEffect(() => {
    if (!profileQuery.data || !userId || loadedProfileUserId.current === userId) return;
    loadedProfileUserId.current = userId;
    const height = feetAndInchesFromCentimeters(Number(profileQuery.data.heightCm));
    reset({
      ...getValues(),
      displayName: profileQuery.data.displayName,
      dateOfBirth: profileQuery.data.dateOfBirth,
      biologicalSex: profileQuery.data.biologicalSex,
      measurementSystem: profileQuery.data.measurementSystem,
      heightCm: Number(profileQuery.data.heightCm),
      heightFeet: height.feet,
      heightInches: height.inches,
      countryCode: profileQuery.data.countryCode,
      // A saved profile without a sex can only have had its own calorie number.
      manualTarget: profileQuery.data.biologicalSex === "unspecified"
    });
  }, [getValues, profileQuery.data, reset, userId]);

  // A person who already saved a goal skips setup. One who just saved it here still has step 5.
  useEffect(() => {
    if (profileQuery.data && goalQuery.data && userId && !finishing.current) {
      completeOnboarding(profileQuery.data, goalQuery.data, userId);
    }
  }, [completeOnboarding, goalQuery.data, profileQuery.data, userId]);

  const reviewMutation = useMutation({
    mutationFn: async ({ values, confirmedWarnings = [], owner }: { values: FormValues; confirmedWarnings?: GoalWarning[]; owner: SessionOwner }) => {
      if (!isSessionOwnerCurrent(owner, liveUserId)) return undefined;
      const profile = await profileRepository.update(profileFromForm(values), confirmedWarnings);
      if (!isSessionOwnerCurrent(owner, liveUserId)) return undefined;
      const calculated = await profileRepository.calculateGoal(goalFromForm(values, goalType, activityLevel, plannedExercise));
      if (!isSessionOwnerCurrent(owner, liveUserId)) return undefined;
      const rate = gentlerRate(values, goalType);
      const gentler = calculated.warnings.length && rate !== undefined
        ? { rate, calculation: await profileRepository.calculateGoal(goalFromForm({ ...values, weeklyRate: rate }, goalType, activityLevel, plannedExercise)) }
        : undefined;
      if (!isSessionOwnerCurrent(owner, liveUserId)) return undefined;
      return { profile, calculated, gentler };
    },
    onSuccess: (result, { owner }) => {
      if (!result || !isSessionOwnerCurrent(owner, liveUserId)) return;
      const { profile, calculated, gentler } = result;
      setProfileWarnings([]);
      setSavedProfile(profile);
      setCalculation(calculated);
      setWarningsAccepted(false);
      setPaceCheck(calculated.warnings.length ? { chosen: calculated, gentler } : undefined);
      queryClient.setQueryData(["profile", owner.userId], profile);
      setStep("target");
    },
    onError: (error, { owner }) => {
      if (!isSessionOwnerCurrent(owner, liveUserId)) return;
      if (error instanceof ProfileConfirmationRequiredError) {
        setProfileWarnings(error.warnings);
        setStep("profileSafety");
      }
    }
  });

  const saveMutation = useMutation({
    mutationFn: async ({ confirmed, owner }: { confirmed: boolean; owner: SessionOwner }) => {
      if (!isSessionOwnerCurrent(owner, liveUserId)) return undefined;
      if (!calculation || !savedProfile) throw new Error("Calculate the goal before saving.");
      const values = schema.parse(getValues());
      const goal = goalFromForm(values, goalType, activityLevel, plannedExercise);
      const result = await profileRepository.saveGoal(goal, calculation, confirmed ? calculation.warnings : []);
      return isSessionOwnerCurrent(owner, liveUserId) ? result : undefined;
    },
    onSuccess: (result, { owner }) => {
      if (!result || !savedProfile || !isSessionOwnerCurrent(owner, liveUserId)) return;
      finishing.current = true;
      queryClient.setQueryData(["goal", owner.userId], result.goal);
      setSavedGoal(result.goal);
      setStep("household");
    },
    onError: (error, { owner }) => {
      if (!isSessionOwnerCurrent(owner, liveUserId)) return;
      if (error instanceof GoalConfirmationRequiredError && calculation) setPaceCheck({ chosen: calculation });
    }
  });

  function mutateReview(values: FormValues, confirmedWarnings: GoalWarning[] = []) {
    const owner = captureSessionOwner(userId);
    if (owner) reviewMutation.mutate({ values, confirmedWarnings, owner });
  }

  function mutateSave(confirmed: boolean) {
    const owner = captureSessionOwner(userId);
    if (owner) saveMutation.mutate({ confirmed, owner });
  }

  function applyGentlerPace(gentler: NonNullable<PaceCheck["gentler"]>) {
    setValue("weeklyRate", gentler.rate);
    setCalculation(gentler.calculation);
    setWarningsAccepted(false);
    setPaceCheck(undefined);
  }

  if (profileQuery.isError || goalQuery.isError) {
    return (
      <StatusCard
        title="We could not load your profile"
        message="Check your connection, then try again."
        actionLabel="Try again"
        onAction={() => {
          void profileQuery.refetch();
          void goalQuery.refetch();
        }}
      />
    );
  }

  const busy = reviewMutation.isPending || saveMutation.isPending;
  const error = reviewMutation.error ?? saveMutation.error;
  const profileLookupPending = serverEnabled && profileQuery.isPending;
  const back = previousStep(step);

  return (
    <Screen contentStyle={styles.screen} maxWidth={layout.maxFormWidth}>
      <Reveal index={0} style={styles.header}>
        {back ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={12} onPress={() => setStep(back)} style={styles.back}>
            <Ionicons name="chevron-back" size={24} color={colors.ink} />
          </Pressable>
        ) : null}
        <StepProgress step={stepNumber(step)} total={STEP_COUNT} />
        <AppText variant="small" weight="700" color={colors.muted}>Step {stepNumber(step)} of {STEP_COUNT} · {stepTitle(step)}</AppText>
      </Reveal>

      {serverEnabled && (profileQuery.isPending || (profileQuery.data && goalQuery.isPending)) ? (
        <View style={styles.loadingRow}>
          <ActivityIndicator color={colors.primary} />
          <AppText variant="small" color={colors.muted}>Loading any saved profile…</AppText>
        </View>
      ) : null}

      <Reveal key={step} index={1} style={styles.body}>
        {step === "about" ? (
          <StepBody
            title="About you"
            intro="Used to estimate your burn. Never shared with anyone."
            action={
              <Button
                label="Continue"
                disabled={profileLookupPending}
                onPress={() => void trigger(["displayName", "dateOfBirth", "measurementSystem", "heightCm", "heightFeet", "heightInches", "countryCode"]).then((valid) => valid && setStep("goal"))}
              />
            }
          >
            <Field control={control} name="displayName" label="Name" error={formState.errors.displayName?.message} />
            <View style={styles.row}>
              <Controller
                control={control}
                name="dateOfBirth"
                render={({ field }) => (
                  <View style={styles.rowField}>
                    <DateField label="Born" value={field.value} onChange={field.onChange} error={formState.errors.dateOfBirth?.message} />
                  </View>
                )}
              />
              {measurementSystem === "metric" ? (
                <Field control={control} name="heightCm" label="Height" suffix="cm" keyboardType="decimal-pad" containerStyle={styles.rowField} />
              ) : null}
            </View>
            {measurementSystem === "imperial" ? (
              <View style={styles.row}>
                <Field control={control} name="heightFeet" label="Height" suffix="ft" keyboardType="number-pad" containerStyle={styles.rowField} />
                <Field control={control} name="heightInches" label="Inches" suffix="in" keyboardType="decimal-pad" containerStyle={styles.rowField} />
              </View>
            ) : null}
            <Controller
              control={control}
              name="biologicalSex"
              render={({ field }) => (
                <View style={styles.group}>
                  <Overline>Sex for the burn formula</Overline>
                  <Segmented
                    value={field.value}
                    onChange={field.onChange}
                    options={[{ value: "female", label: "Female" }, { value: "male", label: "Male" }]}
                  />
                  <AppText variant="small" color={colors.muted}>The formula only has these two inputs. Pick the closer fit.</AppText>
                </View>
              )}
            />
            <Controller
              control={control}
              name="measurementSystem"
              render={({ field }) => (
                <View style={styles.group}>
                  <Overline>Units</Overline>
                  <Segmented
                    value={field.value}
                    onChange={(value) => {
                      field.onChange(value as MeasurementSystem);
                      setValue("weeklyRate", paceChoices[value as MeasurementSystem][1]);
                    }}
                    options={[{ value: "metric", label: "Metric" }, { value: "imperial", label: "Imperial" }]}
                  />
                </View>
              )}
            />
          </StepBody>
        ) : null}

        {step === "goal" ? (
          <StepBody
            title="Your goal"
            action={
              <Button
                label="Continue"
                onPress={() => void trigger(["biologicalSex", "currentWeight", "targetWeight", "weeklyRate", "manualCalories", "proteinPercent", "carbohydratePercent", "fatPercent"]).then((valid) => valid && setStep("activity"))}
              />
            }
          >
            <Segmented
              value={goalType}
              onChange={setGoalType}
              options={[{ value: "lose", label: "Lose" }, { value: "maintain", label: "Maintain" }, { value: "gain", label: "Gain" }]}
            />
            <View style={styles.row}>
              <Field control={control} name="currentWeight" label="Now" suffix={weightUnit} keyboardType="decimal-pad" containerStyle={styles.rowField} />
              {goalType !== "maintain" ? (
                <Field control={control} name="targetWeight" label="Goal" suffix={weightUnit} keyboardType="decimal-pad" containerStyle={styles.rowField} />
              ) : null}
            </View>
            {goalType !== "maintain" ? (
              <Controller
                control={control}
                name="weeklyRate"
                render={({ field }) => (
                  <View style={styles.group}>
                    <Overline>Pace per week</Overline>
                    <PaceChips unit={weightUnit} choices={paceChoices[measurementSystem]} value={Number(field.value)} onChange={field.onChange} />
                  </View>
                )}
              />
            ) : null}
            <TimeEstimate values={watch()} goalType={goalType} unit={weightUnit} />
            {formState.errors.biologicalSex?.message && !manualTarget ? (
              <AppText variant="small" color={colors.danger}>{formState.errors.biologicalSex.message}</AppText>
            ) : null}
            <Pressable accessibilityRole="button" accessibilityState={{ expanded: manualTarget }} onPress={() => setValue("manualTarget", !manualTarget)}>
              <AppText weight="700" color={colors.primary}>
                {manualTarget ? "Let the formula set my calories" : "Set calories and macros myself"}
              </AppText>
            </Pressable>
            {manualTarget ? (
              <Card style={styles.manual}>
                <Field control={control} name="manualCalories" label="Calories per day" suffix="kcal" keyboardType="number-pad" error={formState.errors.manualCalories?.message} />
                <View style={styles.row}>
                  <Field control={control} name="proteinPercent" label="Protein" suffix="%" keyboardType="number-pad" containerStyle={styles.rowField} />
                  <Field control={control} name="carbohydratePercent" label="Carbs" suffix="%" keyboardType="number-pad" containerStyle={styles.rowField} />
                  <Field control={control} name="fatPercent" label="Fat" suffix="%" keyboardType="number-pad" containerStyle={styles.rowField} />
                </View>
                {formState.errors.proteinPercent?.message ? (
                  <AppText variant="small" color={colors.danger}>{formState.errors.proteinPercent.message}</AppText>
                ) : (
                  <AppText variant="small" color={colors.muted}>Percent of daily calories. The three add up to 100.</AppText>
                )}
              </Card>
            ) : null}
          </StepBody>
        ) : null}

        {step === "activity" ? (
          <StepBody
            title="A normal day for you"
            action={<Button label="Calculate my target" disabled={busy} onPress={handleSubmit((values) => mutateReview(values))} />}
          >
            <View style={styles.options} accessibilityRole="radiogroup">
              {activityOptions.map((option) => (
                <ActivityOption key={option.value} {...option} selected={activityLevel === option.value} onPress={() => setActivityLevel(option.value)} />
              ))}
            </View>
            <View style={styles.group}>
              <Overline>Workouts on top of that?</Overline>
              <Segmented
                value={plannedExercise ? "counted" : "log"}
                onChange={(value) => setPlannedExercise(value === "counted")}
                options={[{ value: "log", label: "I'll log them" }, { value: "counted", label: "Already counted" }]}
              />
              <AppText variant="small" color={colors.muted}>Pick “already counted” if your day above includes them.</AppText>
            </View>
          </StepBody>
        ) : null}

        {step === "profileSafety" ? (
          <StepBody
            title="Check this change"
            action={
              <View style={styles.stack}>
                <Button label="I understand, update profile" disabled={busy} onPress={() => mutateReview(schema.parse(getValues()), profileWarnings)} />
                <Button label="Change profile" variant="secondary" onPress={() => setStep("about")} />
              </View>
            }
          >
            <WarningList warnings={profileWarnings} />
            <AppText color={colors.muted}>Your profile change would recalculate your saved goal. Confirm before both change.</AppText>
          </StepBody>
        ) : null}

        {step === "household" && savedProfile && savedGoal && userId ? (
          <HouseholdStep
            userId={userId}
            onDone={() => {
              if (isSessionOwnerCurrent({ userId, epoch: captureUserSessionEpoch(userId) }, liveUserId)) {
                completeOnboarding(savedProfile, savedGoal, userId);
              }
            }}
          />
        ) : null}

        {step === "target" && calculation ? (
          <StepBody
            title="Your starting target"
            action={<Button label="Save my target" disabled={busy || Boolean(paceCheck)} onPress={() => mutateSave(warningsAccepted)} />}
          >
            <TargetHero calculation={calculation} caption={targetCaption(goalType, Number(getValues("weeklyRate")), weightUnit, calculation)} />
            {calculation.isManualCalorieTarget ? null : (
              <Card style={styles.ladder}>
                <LadderRow label="Resting burn" value={`${formatKcal(calculation.bmrKcal)} kcal`} />
                <LadderRow label="× Activity" value={`× ${Number(calculation.activityMultiplier)}`} />
                <LadderRow label="Daily burn" value={`${formatKcal(calculation.tdeeKcal)} kcal`} strong />
                <LadderRow label="Goal gap" value={`${signed(calculation.calorieAdjustmentKcal)} kcal`} last />
              </Card>
            )}
            <Card style={styles.macros}>
              <MacroTarget label="Protein" grams={calculation.proteinTargetG} color={dataColors.protein} />
              <MacroTarget label="Carbs" grams={calculation.carbohydrateTargetG} color={dataColors.carbs} />
              <MacroTarget label="Fat" grams={calculation.fatTargetG} color={dataColors.fat} />
            </Card>
            {warningsAccepted ? <WarningList warnings={calculation.warnings} /> : null}
            <View style={styles.note}>
              <Ionicons name="sparkles-outline" size={18} color={colors.accent} />
              <View style={styles.noteCopy}>
                <AppText weight="700">This gets smarter</AppText>
                <AppText variant="small" color={colors.muted}>After 2–3 weeks of logs and weigh-ins, OpenBowl learns your real burn and suggests a new target each Monday.</AppText>
              </View>
            </View>
          </StepBody>
        ) : null}
      </Reveal>

      {error && !(error instanceof GoalConfirmationRequiredError) && !(error instanceof ProfileConfirmationRequiredError) ? (
        <AppText color={colors.danger}>{error instanceof Error ? error.message : "Could not save your goal."}</AppText>
      ) : null}

      <PaceCheckSheet
        check={paceCheck}
        unit={weightUnit}
        chosenRate={Number(getValues("weeklyRate"))}
        onUseGentler={applyGentlerPace}
        onKeep={() => {
          setWarningsAccepted(true);
          setPaceCheck(undefined);
        }}
        onChangeGoal={() => {
          setPaceCheck(undefined);
          setStep("goal");
        }}
      />
    </Screen>
  );
}

const STEP_COUNT = 5;

function captureSessionOwner(userId: string | undefined): SessionOwner | undefined {
  return userId ? { userId, epoch: captureUserSessionEpoch(userId) } : undefined;
}

function isSessionOwnerCurrent(
  owner: SessionOwner,
  liveUserId: MutableRefObject<string | undefined>
): boolean {
  return liveUserId.current === owner.userId && isUserSessionEpochCurrent(owner.userId, owner.epoch);
}

function profileFromForm(values: FormValues): ProfileInput {
  const heightCm = values.measurementSystem === "imperial"
    ? centimetersFromFeetAndInches(values.heightFeet, values.heightInches)
    : values.heightCm;
  return {
    displayName: values.displayName.trim(),
    dateOfBirth: values.dateOfBirth,
    biologicalSex: values.biologicalSex,
    heightCm,
    countryCode: values.countryCode.trim().toUpperCase(),
    timezone: deviceTimezone(),
    languageCode: "en",
    measurementSystem: values.measurementSystem
  };
}

function goalFromForm(values: FormValues, goalType: GoalType, activityLevel: GoalActivityLevel, plannedExerciseInActivity: boolean): GoalInput {
  const weight = (value: number) => values.measurementSystem === "imperial" ? kilogramsFromPounds(value) : value;
  return {
    goalType,
    startingWeightKg: weight(values.currentWeight),
    currentWeightKg: weight(values.currentWeight),
    targetWeightKg: goalType === "maintain" ? weight(values.currentWeight) : weight(values.targetWeight),
    weeklyRateKg: goalType === "maintain" ? 0 : weight(values.weeklyRate) * (goalType === "lose" ? -1 : 1),
    activityLevel,
    plannedExerciseInActivity,
    targetMode: "percentage",
    macros: { protein: values.proteinPercent, carbohydrate: values.carbohydratePercent, fat: values.fatPercent },
    ...(values.manualTarget && values.manualCalories ? { manualCalorieTargetKcal: values.manualCalories } : {})
  };
}

/** The next slower pace chip, to compare a flagged target with. None for a typed target or the slowest pace. */
function gentlerRate(values: FormValues, goalType: GoalType): number | undefined {
  if (values.manualTarget || goalType === "maintain") return undefined;
  const slower = paceChoices[values.measurementSystem].filter((rate) => rate < values.weeklyRate);
  return slower.length ? slower[slower.length - 1] : undefined;
}

function deviceTimezone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

/** The region in the device locale ("en-PH" → "PH"). The profile needs one; nothing on screen asks for it. */
function deviceCountry(): string {
  const region = /[-_]([A-Z]{2})\b/.exec(Intl.DateTimeFormat().resolvedOptions().locale ?? "")?.[1];
  return region ?? "PH";
}

function previousStep(step: Step): Step | undefined {
  // The goal is saved before Household, so there is no going back from it.
  return ({ about: undefined, goal: "about", activity: "goal", profileSafety: "about", target: "activity", household: undefined } as const)[step];
}

function stepNumber(step: Step): number {
  return ({ about: 1, goal: 2, activity: 3, profileSafety: 1, target: 4, household: 5 })[step];
}

function stepTitle(step: Step): string {
  return ({ about: "About you", goal: "Your goal", activity: "Activity", profileSafety: "About you", target: "Your target", household: "Household" })[step];
}

type KitchenChoice = "join" | "start" | "alone";

/** Step 5 (Penpot F1.8): join the kitchen of an invite, start one, or cook alone for now. */
function HouseholdStep({ userId, onDone }: { userId: string; onDone: () => void }) {
  const token = useInviteStore((state) => state.token);
  const setToken = useInviteStore((state) => state.setToken);
  const invite = useQuery<InvitePreview>({
    queryKey: ["household", userId, "invite", token ?? "none"],
    enabled: Boolean(token),
    retry: false,
    queryFn: () => householdRepository.previewInvite(token!)
  });
  const preview: InvitePreview | undefined = invite.data;
  const [choice, setChoice] = useState<KitchenChoice>();
  const picked: KitchenChoice = choice ?? (preview ? "join" : "alone");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  // The same id goes out on a retry, so a second tap never makes two kitchens.
  const kitchenId = useRef(createClientId());

  async function finish() {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      if (picked === "join" && token) {
        await householdRepository.join(token);
        setToken(undefined);
      } else if (picked === "start") {
        await householdRepository.create(kitchenId.current);
      } else if (token) {
        setToken(undefined);
      }
      onDone();
    } catch (failure) {
      setError(failure instanceof Error ? `${failure.message} You can also pick “Just me for now”.` : "That did not work. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <StepBody
      title="Who do you cook with?"
      action={
        <Button
          label={busy ? "One moment…" : picked === "join" ? "Join kitchen & start" : picked === "start" ? "Start kitchen & start" : "Start tracking"}
          disabled={busy}
          onPress={() => void finish()}
        />
      }
    >
      <View style={styles.options}>
        {token && invite.isLoading ? (
          <View style={styles.loadingRow}>
            <ActivityIndicator color={colors.primary} />
            <AppText variant="small" color={colors.muted}>Checking your invite…</AppText>
          </View>
        ) : null}
        {preview ? (
          <KitchenOption
            icon={<View style={styles.kitchenInitial}><GradientFill gradient={gradients.action} fill /><AppText weight="700" color={colors.onPrimary}>{preview.inviterName.slice(0, 1).toUpperCase()}</AppText></View>}
            title={`Join ${preview.inviterName}'s kitchen`}
            detail={`${preview.kitchenName} · ${preview.recipeCount} shared ${preview.recipeCount === 1 ? "recipe" : "recipes"}`}
            selected={picked === "join"}
            onPress={() => setChoice("join")}
          />
        ) : null}
        {token && invite.isError ? (
          <AppText variant="small" color={colors.muted}>
            {invite.error instanceof Error ? invite.error.message : "That invite link does not work."}
          </AppText>
        ) : null}
        <KitchenOption
          icon={<View style={[styles.kitchenIcon, styles.kitchenIconWarm]}><Ionicons name="basket-outline" size={20} color={colors.primaryDeep} /></View>}
          title="Start a new kitchen"
          detail="Invite people after setup"
          selected={picked === "start"}
          onPress={() => setChoice("start")}
        />
        <KitchenOption
          icon={<View style={styles.kitchenIcon}><Ionicons name="person-outline" size={20} color={colors.ink} /></View>}
          title="Just me for now"
          detail="You can join or start one later"
          selected={picked === "alone"}
          onPress={() => setChoice("alone")}
        />
      </View>
      <View style={styles.privateNote}>
        <Ionicons name="lock-closed-outline" size={18} color={colors.successDeep} />
        <View style={styles.noteCopy}>
          <AppText weight="700" color={colors.successDeep}>Your diary stays yours</AppText>
          <AppText variant="small">Kitchens share recipes and pots. Never your diary, goals or weight.</AppText>
        </View>
      </View>
      {error ? <AppText accessibilityRole="alert" color={colors.danger}>{error}</AppText> : null}
    </StepBody>
  );
}

function KitchenOption({ icon, title, detail, selected, onPress }: { icon: ReactNode; title: string; detail: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="radio" accessibilityLabel={title} accessibilityState={{ checked: selected }} onPress={onPress}>
      <Card style={[styles.option, selected ? styles.optionSelected : null]}>
        {icon}
        <View style={styles.optionCopy}>
          <AppText weight="700">{title}</AppText>
          <AppText variant="small" color={colors.muted}>{detail}</AppText>
        </View>
        <View style={[styles.radio, selected ? styles.radioSelected : null]}>
          {selected ? (
            <GradientFill gradient={gradients.action} style={styles.radioDot}>
              <Ionicons name="checkmark" size={16} color={colors.onPrimary} style={styles.radioCheck} />
            </GradientFill>
          ) : null}
        </View>
      </Card>
    </Pressable>
  );
}

function formatRate(rate: number, unit: string): string {
  return `${rate} ${unit}`;
}

function targetCaption(goalType: GoalType, rate: number, unit: string, calculation: CalculatedGoal): string {
  if (calculation.isManualCalorieTarget) return "The number you set";
  if (goalType === "maintain") return "Stay about where you are";
  return `${goalType === "lose" ? "Lose" : "Gain"} about ${formatRate(rate, unit)} a week`;
}

function StepBody({ title, intro, action, children }: { title: string; intro?: string; action: ReactNode; children: ReactNode }) {
  return (
    <View style={styles.stepBody}>
      <View style={styles.titleBlock}>
        <AppText variant="title" accessibilityRole="header">{title}</AppText>
        {intro ? <AppText variant="small" color={colors.muted}>{intro}</AppText> : null}
      </View>
      <View style={styles.fields}>{children}</View>
      <View style={styles.footer}>{action}</View>
    </View>
  );
}

function PaceChips({ unit, choices, value, onChange }: { unit: string; choices: number[]; value: number; onChange: (value: number) => void }) {
  return (
    <View style={styles.chips}>
      {choices.map((rate) => {
        const selected = rate === value;
        return (
          <Pressable
            key={rate}
            accessibilityRole="button"
            accessibilityLabel={`${formatRate(rate, unit)} a week`}
            accessibilityState={{ selected }}
            onPress={() => onChange(rate)}
            style={[styles.chip, selected ? styles.chipSelected : null]}
          >
            <AppText variant="small" weight="700" color={selected ? colors.primaryDeep : colors.ink}>{formatRate(rate, unit)}</AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

/** "About 16 weeks to 74 kg", from the weights and pace on screen. */
function TimeEstimate({ values, goalType, unit }: { values: FormValues; goalType: GoalType; unit: string }) {
  const now = Number(values.currentWeight);
  const goal = Number(values.targetWeight);
  const rate = Number(values.weeklyRate);
  if (goalType === "maintain") {
    return (
      <Card style={styles.estimate}>
        <AppText variant="h1">Stay near {formatWeight(now)} {unit}</AppText>
        <AppText variant="small" color={colors.muted}>Your target matches your daily burn.</AppText>
      </Card>
    );
  }
  const wrongWay = goalType === "lose" ? goal >= now : goal <= now;
  if (!(now > 0 && goal > 0 && rate > 0) || wrongWay) {
    return (
      <Card style={styles.estimate}>
        <AppText variant="small" color={colors.muted}>
          {wrongWay ? `Your goal is ${goalType === "lose" ? "not below" : "not above"} your weight now. Check the numbers, or pick ${goalType === "lose" ? "Gain or Maintain" : "Lose or Maintain"}.` : "Fill in both weights to see how long it takes."}
        </AppText>
      </Card>
    );
  }
  const weeks = Math.max(1, Math.round(Math.abs(now - goal) / rate));
  return (
    <Card style={styles.estimate}>
      <AppText variant="h1">About {weeks} {weeks === 1 ? "week" : "weeks"}</AppText>
      <AppText variant="small" color={colors.muted}>
        to {formatWeight(goal)} {unit} at {formatRate(rate, unit)} a week. Real life wobbles, so treat it as a rough guide.
      </AppText>
    </Card>
  );
}

function formatWeight(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function ActivityOption({ title, example, selected, onPress }: { title: string; example: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="radio" accessibilityLabel={title} accessibilityState={{ checked: selected }} onPress={onPress}>
      <Card style={[styles.option, selected ? styles.optionSelected : null]}>
        <View style={styles.optionCopy}>
          <AppText weight="700">{title}</AppText>
          <AppText variant="small" color={colors.muted}>{example}</AppText>
        </View>
        <View style={[styles.radio, selected ? styles.radioSelected : null]}>
          {selected ? <GradientFill gradient={gradients.action} style={styles.radioDot} /> : null}
        </View>
      </Card>
    </Pressable>
  );
}

function TargetHero({ calculation, caption }: { calculation: CalculatedGoal; caption: string }) {
  return (
    <View style={styles.hero}>
      <GradientFill gradient={gradients.sunset} fill />
      <AppText variant="small" color={colors.onSunsetMuted}>Daily target</AppText>
      <AppText variant="display" color={colors.onPrimary}>{formatKcal(calculation.calorieTargetKcal)} kcal</AppText>
      <AppText variant="small" color={colors.onSunsetMuted}>{caption}</AppText>
    </View>
  );
}

/**
 * "That pace is steep": shown when the server flags the target. Advice, not a
 * block. Keeping the pace counts as confirming the warning when the goal is saved.
 */
function PaceCheckSheet({
  check,
  unit,
  chosenRate,
  onUseGentler,
  onKeep,
  onChangeGoal
}: {
  check: PaceCheck | undefined;
  unit: string;
  chosenRate: number;
  onUseGentler: (gentler: NonNullable<PaceCheck["gentler"]>) => void;
  onKeep: () => void;
  onChangeGoal: () => void;
}) {
  if (!check) return null;
  const { chosen, gentler } = check;
  const target = formatKcal(chosen.calorieTargetKcal);
  const low = chosen.warnings.includes("LOW_CALORIE_TARGET");
  const typed = chosen.isManualCalorieTarget;
  return (
    <Modal transparent animationType="fade" visible onRequestClose={onChangeGoal}>
      <View style={styles.scrim}>
        <View style={styles.sheet} accessibilityViewIsModal>
          <AppText variant="h1" accessibilityRole="header">{typed ? "That target is low" : "That pace is steep"}</AppText>
          <AppText color={colors.muted}>
            {typed
              ? `${target} kcal a day is under the 1,200 kcal floor we recommend, and it's hard to keep up.`
              : `${formatRate(chosenRate, unit)} a week would put your target at ${target} kcal. ${low ? "That's under the 1,200 kcal floor we recommend, and it's hard to keep up." : "That's faster than we recommend, and it's hard to keep up."}`}
          </AppText>
          {gentler ? (
            <View style={styles.compare}>
              <View style={styles.compareSide}>
                <AppText variant="small" color={colors.muted}>{formatRate(chosenRate, unit)}/wk</AppText>
                <AppText variant="h1" color={colors.muted}>{target} kcal</AppText>
              </View>
              <View style={styles.compareSide}>
                <AppText variant="small" color={colors.muted}>{formatRate(gentler.rate, unit)}/wk</AppText>
                <AppText variant="h1">{formatKcal(gentler.calculation.calorieTargetKcal)} kcal</AppText>
              </View>
            </View>
          ) : null}
          <View style={styles.stack}>
            {gentler ? (
              <Button label={`Use ${formatRate(gentler.rate, unit)} a week`} onPress={() => onUseGentler(gentler)} />
            ) : (
              <Button label="Change my goal" onPress={onChangeGoal} />
            )}
            <Button label={typed ? `Keep ${target} kcal` : `Keep ${formatRate(chosenRate, unit)} a week`} variant="secondary" onPress={onKeep} />
          </View>
        </View>
      </View>
    </Modal>
  );
}

function WarningList({ warnings }: { warnings: GoalWarning[] }) {
  return (
    <View style={styles.warningList}>
      {warnings.includes("LOW_CALORIE_TARGET") ? <AppText variant="small">Below 1,200 kcal a day. Consider speaking with a doctor or dietitian.</AppText> : null}
      {warnings.includes("EXTREME_RATE") ? <AppText variant="small">Faster than 1 kg a week. This may be unsafe or hard to keep up.</AppText> : null}
    </View>
  );
}

/** Segments fill as the steps go by. */
function StepProgress({ step, total }: { step: number; total: number }) {
  return (
    <View style={styles.progress} accessibilityRole="progressbar" accessibilityValue={{ min: 1, max: total, now: step }}>
      {Array.from({ length: total }, (_, index) => (
        <ProgressSegment key={index} filled={index < step} />
      ))}
    </View>
  );
}

function ProgressSegment({ filled }: { filled: boolean }) {
  const fill = useSharedValue(filled ? 1 : 0);
  useEffect(() => {
    fill.value = withSpring(filled ? 1 : 0, motion.settle);
  }, [fill, filled]);
  const style = useAnimatedStyle(() => ({ width: `${fill.value * 100}%` }));

  return (
    <View style={styles.progressSegment}>
      <Animated.View style={[styles.progressFill, style]}>
        <GradientFill gradient={gradients.action} fill />
      </Animated.View>
    </View>
  );
}

function LadderRow({ label, value, strong, last }: { label: string; value: string; strong?: boolean; last?: boolean }) {
  return (
    <View style={[styles.ladderRow, last ? null : styles.ladderDivider]}>
      <AppText weight={strong ? "700" : "400"} color={strong ? colors.ink : colors.muted}>{label}</AppText>
      <AppText weight="700">{value}</AppText>
    </View>
  );
}

function MacroTarget({ label, grams, color }: { label: string; grams: string; color: string }) {
  return (
    <View style={styles.macroTarget}>
      <View style={styles.macroLabel}>
        <View style={[styles.macroDot, { backgroundColor: color }]} />
        <AppText variant="small" color={colors.muted}>{label}</AppText>
      </View>
      <AppText variant="h1">{Math.round(Number(grams))} g</AppText>
    </View>
  );
}

function formatKcal(value: string) {
  return Math.round(Number(value)).toLocaleString("en-US");
}

function signed(value: string) {
  const rounded = Math.round(Number(value));
  return `${rounded > 0 ? "+ " : rounded < 0 ? "− " : ""}${Math.abs(rounded).toLocaleString("en-US")}`;
}

function Field({ control, name, label, error, ...props }: { control: ReturnType<typeof useForm<FormValues>>["control"]; name: keyof FormValues; label: string; error?: string; suffix?: string; keyboardType?: "number-pad" | "decimal-pad"; autoCapitalize?: "characters"; containerStyle?: StyleProp<ViewStyle> }) {
  return (
    <Controller control={control} name={name} render={({ field, fieldState }) => (
      <TextField {...props} label={label} value={String(field.value ?? "")} onChangeText={field.onChange} error={error ?? fieldState.error?.message} />
    )} />
  );
}

function StatusCard({ title, message, loading, actionLabel, onAction }: { title: string; message?: string; loading?: boolean; actionLabel?: string; onAction?: () => void }) {
  return (
    <Screen contentStyle={styles.status}>
      <Card style={styles.statusCard}>
        {loading ? <ActivityIndicator color={colors.primary} /> : null}
        <AppText variant="h1">{title}</AppText>
        {message ? <AppText color={colors.muted}>{message}</AppText> : null}
        {actionLabel && onAction ? <Button label={actionLabel} onPress={onAction} /> : null}
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: { gap: spacing.lg },
  header: { gap: spacing.md, paddingTop: spacing.sm },
  back: { width: 32, height: 32, justifyContent: "center" },
  body: { flexGrow: 1 },
  stepBody: { flexGrow: 1, gap: spacing.xl },
  titleBlock: { gap: spacing.xs },
  fields: { gap: spacing.xl },
  footer: { marginTop: "auto", paddingTop: spacing.lg },
  group: { gap: spacing.sm },
  row: { flexDirection: "row", gap: spacing.md },
  rowField: { flex: 1 },
  stack: { gap: spacing.md },
  manual: { gap: spacing.lg },
  chips: { flexDirection: "row", gap: spacing.sm },
  chip: { flex: 1, minHeight: 40, borderRadius: radius.chip, alignItems: "center", justifyContent: "center", backgroundColor: colors.track, borderWidth: 1, borderColor: colors.track },
  chipSelected: { backgroundColor: colors.primarySoft, borderColor: colors.primary },
  estimate: { gap: spacing.xs },
  options: { gap: spacing.md },
  option: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingVertical: spacing.lg },
  optionSelected: { borderColor: colors.primary, borderWidth: 1.5 },
  optionCopy: { flex: 1, gap: 2 },
  radio: { width: 24, height: 24, borderRadius: 12, borderWidth: 1.5, borderColor: colors.subtle, alignItems: "center", justifyContent: "center" },
  radioSelected: { borderWidth: 0 },
  radioDot: { width: 24, height: 24, borderRadius: 12 },
  hero: { borderRadius: radius.card, overflow: "hidden", padding: spacing.xl, gap: spacing.xs },
  ladder: { paddingVertical: spacing.xs },
  ladderRow: { minHeight: 44, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.md },
  ladderDivider: { borderBottomWidth: 1, borderBottomColor: colors.border },
  macros: { flexDirection: "row", gap: spacing.sm },
  macroTarget: { flex: 1, gap: 2 },
  macroLabel: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
  macroDot: { width: 8, height: 8, borderRadius: 4 },
  note: { flexDirection: "row", gap: spacing.md, padding: spacing.lg, borderRadius: radius.card, backgroundColor: colors.surfaceRaised },
  noteCopy: { flex: 1, gap: 2 },
  warningList: { gap: spacing.sm, padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.surfaceRaised },
  scrim: { flex: 1, justifyContent: "flex-end", backgroundColor: colors.scrim },
  sheet: { width: "100%", maxWidth: layout.maxFormWidth, alignSelf: "center", gap: spacing.lg, padding: spacing.xl, borderTopLeftRadius: radius.card, borderTopRightRadius: radius.card, backgroundColor: colors.surface, ...elevation.raised },
  compare: { flexDirection: "row", gap: spacing.md, padding: spacing.lg, borderRadius: radius.card, backgroundColor: colors.surfaceRaised },
  compareSide: { flex: 1, gap: 2 },
  progress: { flexDirection: "row", gap: 6 },
  progressSegment: { flex: 1, height: 6, borderRadius: radius.pill, overflow: "hidden", backgroundColor: colors.track },
  progressFill: { height: "100%", borderRadius: radius.pill, overflow: "hidden" },
  status: { justifyContent: "center" },
  statusCard: { gap: spacing.lg },
  loadingRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  kitchenIcon: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: colors.surfaceRaised },
  kitchenIconWarm: { backgroundColor: colors.primarySoft },
  kitchenInitial: { width: 40, height: 40, borderRadius: 20, overflow: "hidden", alignItems: "center", justifyContent: "center" },
  radioCheck: { alignSelf: "center", marginTop: 4 },
  privateNote: { flexDirection: "row", gap: spacing.md, padding: spacing.lg, borderRadius: radius.card, backgroundColor: colors.successSoft }
});
