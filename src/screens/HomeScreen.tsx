import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Image, Pressable, StyleSheet, View } from "react-native";

import { authClient } from "@/auth/authClient";
import { AppText } from "@/components/AppText";
import { Avatar, AvatarStack } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { CaloriesHero } from "@/components/CaloriesHero";
import { Card } from "@/components/Card";
import { GradientFill } from "@/components/GradientFill";
import { PressableScale, Reveal } from "@/components/motion";
import { ProgressBar } from "@/components/ProgressBar";
import { Screen } from "@/components/Screen";
import { ScreenTitle } from "@/components/ScreenTitle";
import { AssistantBadge, KitchenBadge } from "@/components/SourceBadge";
import { waterServingMl } from "@/config/defaults";
import { featureFlags } from "@/config/features";
import { colors, dataColors, elevation, gradients, radius, spacing } from "@/config/theme";
import { useDayLog } from "@/hooks/useDayLog";
import { useHousehold, usePots, useRefreshHousehold } from "@/hooks/useHousehold";
import { snapRoute, useAiSettings } from "@/hooks/usePhotoLogging";
import { aiKeys, aiRepository } from "@/repositories/aiRepository";
import { PreviousMeal, createClientId, diaryRepository } from "@/repositories/diaryRepository";
import { Pot, householdRepository, potKcalPer100g } from "@/repositories/householdRepository";
import { CheckIn, weightRepository } from "@/repositories/weightRepository";
import { mealWord } from "@/services/amounts";
import { daysBetween, fromDateKey, todayKey } from "@/services/dates";
import { useInviteStore } from "@/services/inviteLink";
import { mealTypeForNow } from "@/services/meals";
import { exerciseCalories, exerciseMinutes, ratio } from "@/services/nutritionMath";
import { mealLabel, mealTimeTitle } from "@/services/photoMeal";
import { formatKcal, missingDataLines } from "@/services/weightPresentation";
import { useAppStore } from "@/store/useAppStore";
import { QueuedPhoto, usePhotoQueue } from "@/store/usePhotoQueue";
import { usePhotoSession } from "@/store/usePhotoSession";
import { Meal, MealType } from "@/types/domain";

const NO_PHOTOS: QueuedPhoto[] = [];
/** How long "Lunch saved · Undo" stays up. */
export const UNDO_TOAST_MS = 10_000;

const mealSlots: { type: MealType; label: string }[] = [
  { type: "breakfast", label: "Breakfast" },
  { type: "lunch", label: "Lunch" },
  { type: "dinner", label: "Dinner" },
  { type: "snack", label: "Snacks" }
];

/**
 * Today, after the Penpot boards E1 (empty day), B2 (with logs), E3 (offline)
 * H3 (a shared pot waiting), and P1 and P6 (Snap, and a photo meal just
 * logged). Always shows today.
 */
export function HomeScreen({ navigation }: any) {
  const goal = useAppStore((state) => state.goal);
  const addWater = useAppStore((state) => state.addWater);
  const userId = authClient.useSession().data?.user.id;
  const { date, log, totals, isLoading, isError, isOffline, pendingCount, copyFrom, createPotShare, deleteEntry } = useDayLog(todayKey());
  const aiSettings = useAiSettings().data;
  const lastLogged = usePhotoSession((state) => state.lastLogged);
  const setLastLogged = usePhotoSession((state) => state.setLastLogged);
  const queuedPhotos = usePhotoQueue((state) => (userId ? state.photosByUser[userId] : undefined) ?? NO_PHOTOS);
  const [toastVisible, setToastVisible] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const nowMeal = mealTypeForNow();
  const { household } = useHousehold();
  const pots = usePots(Boolean(household));
  const refreshHousehold = useRefreshHousehold();
  const potList: Pot[] = pots.data ?? [];
  // H3: a pot someone else cooked, that you have not taken from or skipped.
  const waitingPots = potList.filter(
    (pot) => pot.open && !pot.cook.isYou && !pot.dismissed && !pot.shares.some((share) => share.isYou)
  );
  const [potBusy, setPotBusy] = useState<string>();
  const potShareIds = useRef(new Map<string, string>());

  // An invite link opened before sign-in waits here until the person is in the app.
  const pendingInvite = useInviteStore((state) => state.token);
  useEffect(() => {
    if (pendingInvite) navigation.navigate("JoinKitchen");
  }, [navigation, pendingInvite]);

  async function addPotShare(pot: Pot) {
    if (potBusy) return;
    const grams = Math.round(Number(pot.suggestedGrams));
    const mealType = mealTypeForNow();
    // A failed add keeps its id, so a second tap cannot take from the pot twice.
    const clientId = potShareIds.current.get(pot.id) ?? createClientId();
    potShareIds.current.set(pot.id, clientId);
    setPotBusy(pot.id);
    setNotice(undefined);
    try {
      await createPotShare({ potId: pot.id, grams, mealType, clientId });
      potShareIds.current.delete(pot.id);
      setNotice(`Added ${grams.toLocaleString("en-US")} g of ${pot.name} to ${mealWord(mealType)}.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Your share was not added. Try again.");
    } finally {
      setPotBusy(undefined);
      void refreshHousehold();
    }
  }

  async function skipPot(pot: Pot) {
    if (potBusy) return;
    setPotBusy(pot.id);
    setNotice(undefined);
    try {
      await householdRepository.dismissPot(pot.id);
      void refreshHousehold();
    } catch (error) {
      setNotice(error instanceof Error && !(error instanceof TypeError) ? error.message : "Shared pots need a connection. Try again when you're back online.");
    } finally {
      setPotBusy(undefined);
    }
  }
  const burned = exerciseCalories(log);
  const logged = log.meals.some((meal) => meal.entries.length > 0);
  const [repeating, setRepeating] = useState<MealType>();
  const [notice, setNotice] = useState<string>();

  const previousMeals = useQuery({
    // Under "diary" and the user id, so sign-out clears it with the diary.
    queryKey: ["diary", userId, "previous-meals", date],
    enabled: Boolean(userId),
    queryFn: ({ signal }) => diaryRepository.previousMeals(date, signal)
  });
  const previous: PreviousMeal[] = previousMeals.data ?? [];
  // Today stays mounted behind the other tabs. Food logged for an earlier day on the Diary tab must show here on return.
  const refetchPrevious = previousMeals.refetch;
  const refetchPots = pots.refetch;
  useEffect(
    () =>
      navigation.addListener("focus", () => {
        void refetchPrevious();
        if (household) void refetchPots();
      }),
    [navigation, refetchPrevious, refetchPots, household]
  );
  const checkIn = useQuery({
    queryKey: ["weight", userId, "check-in"],
    enabled: Boolean(userId),
    queryFn: weightRepository.currentCheckIn
  });
  const refetchCheckIn = checkIn.refetch;
  useEffect(() => navigation.addListener("focus", () => void refetchCheckIn()), [navigation, refetchCheckIn]);

  // A failed repeat keeps its id, so the next tap retries it and cannot add the meal twice.
  const repeatIds = useRef(new Map<MealType, string>());
  async function repeat(previous: PreviousMeal) {
    if (repeating) return;
    const clientId = repeatIds.current.get(previous.mealType) ?? createClientId();
    repeatIds.current.set(previous.mealType, clientId);
    setRepeating(previous.mealType);
    setNotice(undefined);
    try {
      const copied = await copyFrom({ clientId, fromDate: previous.localDate, mealType: previous.mealType });
      repeatIds.current.delete(previous.mealType);
      setNotice(`Added ${copied} ${copied === 1 ? "food" : "foods"} to ${mealWord(previous.mealType)}.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "That meal was not copied. Try again.");
    } finally {
      setRepeating(undefined);
    }
  }

  function openSearch(mealType: MealType) {
    navigation.navigate("FoodSearch", { mealType, date });
  }

  function snap() {
    navigation.navigate(snapRoute(aiSettings), { mealType: nowMeal, date });
  }

  // A new photo meal shows "Lunch saved · Undo" for a few seconds.
  useEffect(() => {
    if (!lastLogged || lastLogged.date !== date) return;
    setToastVisible(true);
    const timer = setTimeout(() => setToastVisible(false), UNDO_TOAST_MS);
    return () => clearTimeout(timer);
  }, [lastLogged, date]);

  async function undo() {
    if (!lastLogged || undoing) return;
    setUndoing(true);
    try {
      for (const entryId of lastLogged.entryIds) await deleteEntry(entryId);
      setNotice(`${mealLabel(lastLogged.mealType)} removed.`);
      setLastLogged(undefined);
      setToastVisible(false);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "That did not undo. Delete the foods from the diary.");
    } finally {
      setUndoing(false);
    }
  }

  const snapCard = Boolean(aiSettings?.ready) && !isLoading && !log.meals.some((meal) => meal.mealType === nowMeal);
  const photoNote = lastLogged?.date === date ? lastLogged.noted : undefined;

  return (
    <View style={styles.root}>
      <Screen contentStyle={styles.screen}>
        <Reveal index={0}>
          <ScreenTitle
            overline={headerDate(date)}
            title="Today"
            right={household ? <AvatarStack people={household.members} /> : undefined}
          />
        </Reveal>

        <Reveal index={1}>
          <CaloriesHero
            eaten={totals.calories}
            target={goal.calories + burned}
            macros={[
              { label: "Protein", value: totals.proteinGrams, target: goal.proteinGrams },
              { label: "Carbs", value: totals.carbGrams, target: goal.carbGrams },
              { label: "Fat", value: totals.fatGrams, target: goal.fatGrams }
            ]}
          />
        </Reveal>

        {isLoading ? (
          <View style={styles.notice}>
            <ActivityIndicator color={colors.primary} size="small" />
            <AppText variant="small" color={colors.muted}>Loading your day…</AppText>
          </View>
        ) : isOffline || pendingCount > 0 ? (
          <View accessibilityRole="alert" style={styles.offline}>
            <Ionicons name="cloud-offline-outline" size={22} color={colors.successDeep} />
            <View style={styles.flex}>
              <AppText weight="700" color={colors.successDeep}>You're offline</AppText>
              <AppText variant="small">
                {pendingCount > 0
                  ? `${pendingCount} ${pendingCount === 1 ? "entry" : "entries"} will sync when you're back`
                  : "Your saved days are still here."}
              </AppText>
            </View>
          </View>
        ) : isError ? (
          <Notice icon="alert-circle-outline" message="Your diary didn't load. Try again in a moment." />
        ) : null}

        {waitingPots.map((pot, index) => (
          <Reveal key={pot.id} index={2 + index}>
            <PotCard
              pot={pot}
              busy={potBusy === pot.id}
              onOpen={() => navigation.navigate("PotShare", { potId: pot.id, date, mealType: mealTypeForNow() })}
              onAdd={() => void addPotShare(pot)}
              onSkip={() => void skipPot(pot)}
            />
          </Reveal>
        ))}

        {notice ? (
          <View accessibilityRole="alert" style={styles.notice}>
            <AppText variant="small" style={styles.flex}>{notice}</AppText>
          </View>
        ) : null}

        {queuedPhotos.length > 0 ? (
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel={`${queuedPhotos.length} ${queuedPhotos.length === 1 ? "photo" : "photos"} waiting`}
            onPress={() => navigation.navigate("PhotoQueue", { mealType: nowMeal, date })}
            pressedScale={0.98}
          >
            <Card style={styles.mealCard}>
              <Ionicons name="images-outline" size={22} color={colors.primary} />
              <View style={styles.flex}>
                <AppText weight="700">{`${queuedPhotos.length} ${queuedPhotos.length === 1 ? "photo" : "photos"} waiting`}</AppText>
                <AppText variant="small" color={colors.muted}>
                  {queuedPhotos.some((photo) => photo.status !== "waiting") ? "Ready to check" : "Read when you're back online"}
                </AppText>
              </View>
              <Ionicons name="chevron-forward" size={18} color={colors.subtle} />
            </Card>
          </PressableScale>
        ) : null}

        {checkIn.data?.due ? <CheckInCard checkIn={checkIn.data} onPress={() => navigation.navigate("CheckIn")} /> : null}

        {snapCard ? (
          <Reveal index={2}>
            <PressableScale accessibilityRole="button" accessibilityLabel={`${mealTimeTitle(nowMeal)}. Snap it?`} onPress={snap} pressedScale={0.98}>
              <Card style={styles.snapCard}>
                <View style={styles.snapIcon}>
                  <GradientFill gradient={gradients.action} fill />
                  <Ionicons name="camera-outline" size={28} color={colors.onPrimary} />
                </View>
                <View style={styles.flex}>
                  <AppText variant="h2" weight="700">{`${mealTimeTitle(nowMeal)}. Snap it?`}</AppText>
                  <AppText variant="small" color={colors.muted}>Photo, barcode or label. You check it before it is saved.</AppText>
                </View>
              </Card>
            </PressableScale>
          </Reveal>
        ) : null}

        {!logged && !isLoading ? (
          <Reveal index={2}>
            <Card style={styles.empty}>
              <GradientFill gradient={gradients.action} style={styles.emptyMark} />
              <AppText variant="h1" style={styles.center}>Nothing logged yet</AppText>
              <AppText color={colors.muted} style={styles.center}>
                Log anything you've eaten today. Rough is fine; you can fix it later.
              </AppText>
              <Button label="Log food" icon="add" onPress={() => openSearch(mealTypeForNow())} style={styles.stretch} />
              <Pressable accessibilityRole="button" hitSlop={8} onPress={() => navigation.navigate("QuickAdd", { date, mealType: mealTypeForNow() })}>
                <AppText weight="700" color={colors.primary}>Quick add calories</AppText>
              </Pressable>
            </Card>
          </Reveal>
        ) : null}

        {!logged && !isLoading ? (
          <Reveal index={3}>
            <View style={styles.tip}>
              <Ionicons name="sparkles" size={18} color={colors.success} />
              <View style={styles.flex}>
                <AppText weight="700">After a few days</AppText>
                <AppText variant="small" color={colors.muted}>
                  Your usual foods move to the top, and one tap on + logs your normal portion.
                </AppText>
              </View>
            </View>
          </Reveal>
        ) : null}

        {logged ? (
          <View style={styles.meals}>
            {mealSlots.map((slot, index) => (
              <Reveal key={slot.type} index={3 + index}>
                <MealCard
                  label={slot.label}
                  meals={log.meals.filter((meal) => meal.mealType === slot.type)}
                  onPress={() => openSearch(slot.type)}
                  previous={previous.find((meal) => meal.mealType === slot.type)}
                  today={date}
                  userId={userId}
                  repeating={repeating === slot.type}
                  onRepeat={repeat}
                />
              </Reveal>
            ))}
          </View>
        ) : null}

        {household && (isOffline || pendingCount > 0) ? (
          <AppText variant="small" color={colors.muted}>Shared pots update when you reconnect.</AppText>
        ) : null}

        {photoNote ? (
          <View style={styles.tip}>
            <Ionicons name="sparkles" size={18} color={colors.success} />
            <View style={styles.flex}>
              <AppText weight="700">{`Noted: your ${photoNote.name} is usually ${photoNote.grams} g`}</AppText>
              <AppText variant="small" color={colors.muted}>Next time I start from that.</AppText>
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel="Dismiss" hitSlop={10} onPress={() => setLastLogged(lastLogged ? { ...lastLogged, noted: undefined } : undefined)}>
              <Ionicons name="close" size={18} color={colors.subtle} />
            </Pressable>
          </View>
        ) : null}

        {featureFlags.water.enabled ? (
          <Card style={styles.water}>
            <View style={styles.rowBetween}>
              <AppText weight="700">Water</AppText>
              <AppText weight="700" color={dataColors.water}>
                {Math.round(log.waterMl / waterServingMl)} / {Math.round(goal.waterMl / waterServingMl)} cups
              </AppText>
            </View>
            <View style={styles.waterRow}>
              <RoundButton icon="remove" label="Remove a cup of water" onPress={() => addWater(date, -waterServingMl)} />
              <View style={styles.flex}>
                <ProgressBar value={ratio(log.waterMl, goal.waterMl)} color={dataColors.water} height={10} />
              </View>
              <RoundButton icon="add" label="Add a cup of water" onPress={() => addWater(date, waterServingMl)} />
            </View>
          </Card>
        ) : null}

        {featureFlags.exercise.enabled ? (
          <PressableScale accessibilityRole="button" onPress={() => navigation.navigate("Exercise", { date })} pressedScale={0.98}>
            <Card style={styles.mealCard}>
              <View style={styles.flex}>
                <AppText weight="700">Exercise</AppText>
                <AppText variant="small" color={colors.muted}>
                  {burned > 0 ? `${exerciseMinutes(log)} minutes · ${Math.round(burned)} kcal` : "Log a workout to add it to your day"}
                </AppText>
              </View>
              <Ionicons name="chevron-forward" size={18} color={colors.subtle} />
            </Card>
          </PressableScale>
        ) : null}
      </Screen>
      {toastVisible && lastLogged ? (
        <View accessibilityRole="alert" style={styles.toast}>
          <Ionicons name="checkmark" size={20} color={colors.onPrimary} />
          <AppText weight="700" color={colors.onPrimary} style={styles.flex}>
            {`${mealLabel(lastLogged.mealType)} saved · ${Math.round(lastLogged.calories).toLocaleString("en-US")} kcal`}
          </AppText>
          {lastLogged.entryIds.length > 0 ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Undo" disabled={undoing} hitSlop={10} onPress={() => void undo()}>
              <AppText weight="700" color={colors.primaryBright}>{undoing ? "Undoing…" : "Undo"}</AppText>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

/** "Tue, Nov 24" — the date line above the Today title. */
function headerDate(key: string): string {
  return fromDateKey(key).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}

function MealCard({
  label,
  meals,
  onPress,
  previous,
  today,
  userId,
  repeating,
  onRepeat
}: {
  label: string;
  meals: Meal[];
  onPress: () => void;
  userId?: string;
  /** The last earlier day that has this meal. An empty meal offers to repeat it. */
  previous?: PreviousMeal;
  today: string;
  repeating: boolean;
  onRepeat: (previous: PreviousMeal) => void;
}) {
  const entries = meals.flatMap((meal) => meal.entries);
  const calories = entries.reduce((sum, entry) => sum + entry.foodItem.nutrition.calories, 0);
  const waiting = meals.some((meal) => meal.pendingSync);
  const fromPot = meals.some((meal) => meal.capturedWith === "pot");
  const photoId = meals.find((meal) => meal.photoId)?.photoId;
  const assistant = meals.find((meal) => meal.byAssistant)?.byAssistant;
  return (
    <PressableScale accessibilityRole="button" accessibilityLabel={`${label}, add food`} onPress={onPress} pressedScale={0.98}>
      <Card style={styles.mealCard}>
        {photoId ? <MealPhoto userId={userId} photoId={photoId} /> : null}
        <View style={styles.flex}>
          <AppText weight="700">{label}</AppText>
          <AppText variant="small" color={colors.muted} numberOfLines={1}>
            {entries.length ? entries.map((entry) => entry.foodItem.name).join(", ") : "Not logged yet"}
          </AppText>
          {fromPot ? <KitchenBadge label="Shared pot" /> : null}
          {photoId ? (
            <View style={styles.photoBadge}>
              <Ionicons name="camera" size={12} color={colors.successDeep} />
              <AppText variant="tiny" weight="700" color={colors.successDeep}>Photo · you checked it</AppText>
            </View>
          ) : null}
          {assistant ? <AssistantBadge name={assistant} /> : null}
        </View>
        {entries.length ? (
          <View style={styles.mealEnd}>
            <AppText weight="700">{Math.round(calories).toLocaleString("en-US")} kcal</AppText>
            {waiting ? (
              <View style={styles.waiting}>
                <Ionicons name="time-outline" size={14} color={colors.subtle} />
                <AppText variant="tiny" color={colors.subtle}>Not synced</AppText>
              </View>
            ) : null}
          </View>
        ) : previous ? (
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel={`${repeatLabel(previous.localDate, today)} ${label.toLowerCase()}: ${previous.names.join(", ")}`}
            disabled={repeating}
            onPress={() => onRepeat(previous)}
            style={styles.repeat}
            pressedScale={0.96}
          >
            {repeating ? <ActivityIndicator color={colors.primaryDeep} size="small" /> : <Ionicons name="repeat" size={16} color={colors.primaryDeep} />}
            <AppText variant="small" weight="700" color={colors.primaryDeep}>{repeatLabel(previous.localDate, today)}</AppText>
          </PressableScale>
        ) : null}
      </Card>
    </PressableScale>
  );
}

/** The small photo the server keeps for a meal logged from a photo. */
function MealPhoto({ userId, photoId }: { userId?: string; photoId: string }) {
  const thumbnail = useQuery({
    queryKey: aiKeys.thumbnail(userId, photoId),
    enabled: Boolean(userId),
    staleTime: Infinity,
    retry: false,
    queryFn: ({ signal }) => aiRepository.thumbnail(photoId, signal)
  });
  return thumbnail.data ? (
    <Image source={{ uri: thumbnail.data }} style={styles.thumb} accessibilityLabel="Meal photo" accessibilityIgnoresInvertColors />
  ) : (
    <View style={[styles.thumb, styles.thumbEmpty]}>
      <Ionicons name="camera-outline" size={20} color={colors.subtle} />
    </View>
  );
}

/** "Repeat yesterday's", "Repeat Monday's" within the last week, or "Repeat Nov 24's". */
function repeatLabel(fromDate: string, today: string): string {
  const daysAgo = daysBetween(fromDate, today);
  if (daysAgo === 1) return "Repeat yesterday's";
  const day = fromDateKey(fromDate);
  const name = daysAgo < 7
    ? day.toLocaleDateString("en-US", { weekday: "long" })
    : day.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return `Repeat ${name}'s`;
}

/** H3: someone cooked a pot. One tap adds your usual share; "Not tonight" hides it for you. */
function PotCard({ pot, busy, onOpen, onAdd, onSkip }: { pot: Pot; busy: boolean; onOpen: () => void; onAdd: () => void; onSkip: () => void }) {
  const cooked = Number(pot.cookedGrams);
  const grams = Math.round(Number(pot.suggestedGrams));
  const taken = pot.shares.map((share) => `${share.name} ${Math.round(Number(share.grams)).toLocaleString("en-US")} g`).join(", ");
  return (
    <Card style={styles.potCard}>
      <Pressable accessibilityRole="button" accessibilityLabel={`${pot.cook.name} cooked ${pot.name}. Log your share`} onPress={onOpen} style={styles.potHead}>
        <View>
          <Avatar name={pot.cook.name} size={44} />
          <View style={styles.potBadge}>
            <Ionicons name="basket-outline" size={12} color={colors.primaryDeep} />
          </View>
        </View>
        <View style={styles.flex}>
          <AppText weight="700" numberOfLines={2}>{pot.cook.name} cooked {pot.name}</AppText>
          <AppText variant="small" color={colors.muted}>
            {Math.round(potKcalPer100g(pot))} kcal / 100 g · {Math.round(Number(pot.leftGrams)).toLocaleString("en-US")} g left in the pot
          </AppText>
        </View>
      </Pressable>
      <ProgressBar value={cooked > 0 ? Number(pot.takenGrams) / cooked : 0} color={colors.accent} height={10} />
      <AppText variant="tiny" color={colors.muted}>{taken ? `Taken so far: ${taken}` : "Nobody has taken any yet"}</AppText>
      <View style={styles.potActions}>
        <PressableScale accessibilityRole="button" accessibilityLabel={`Add my ${grams} g`} disabled={busy || grams <= 0} onPress={onAdd} style={styles.potAdd} pressedScale={0.96}>
          <GradientFill gradient={gradients.action} fill />
          {busy ? <ActivityIndicator color={colors.onPrimary} size="small" /> : <AppText weight="700" color={colors.onPrimary}>Add my {grams.toLocaleString("en-US")} g</AppText>}
        </PressableScale>
        <PressableScale accessibilityRole="button" accessibilityLabel="Not tonight" disabled={busy} onPress={onSkip} style={styles.potSkip} pressedScale={0.96}>
          <AppText weight="700">Not tonight</AppText>
        </PressableScale>
      </View>
    </Card>
  );
}

/** Shown on Today while this week's check-in waits for an answer. */
function CheckInCard({ checkIn, onPress }: { checkIn: CheckIn; onPress: () => void }) {
  const suggested = checkIn.suggestedTargetKcal;
  const detail = checkIn.estimate.status !== "ready"
    ? missingDataLines(checkIn.estimate.missing)[0] ?? "Take a look at your week."
    : suggested !== null && suggested !== checkIn.currentTargetKcal
      ? `Suggested target: ${formatKcal(suggested)} kcal a day`
      : "Your target fits your real burn.";
  return (
    <PressableScale accessibilityRole="button" accessibilityLabel={`Weekly check-in. ${detail}`} onPress={onPress} pressedScale={0.98}>
      <Card style={styles.mealCard}>
        <GradientFill gradient={gradients.action} style={styles.checkInIcon}>
          <Ionicons name="sync" size={18} color={colors.onPrimary} />
        </GradientFill>
        <View style={styles.flex}>
          <AppText weight="700">Weekly check-in</AppText>
          <AppText variant="small" color={colors.muted}>{detail}</AppText>
        </View>
        <Ionicons name="chevron-forward" size={18} color={colors.subtle} />
      </Card>
    </PressableScale>
  );
}

function Notice({ icon, message }: { icon: keyof typeof Ionicons.glyphMap; message: string }) {
  return (
    <View style={styles.notice}>
      <Ionicons name={icon} size={16} color={colors.muted} />
      <AppText variant="small" color={colors.muted} style={styles.flex}>{message}</AppText>
    </View>
  );
}

function RoundButton({ icon, label, onPress }: { icon: "add" | "remove"; label: string; onPress: () => void }) {
  return (
    <PressableScale accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={styles.round} pressedScale={0.88}>
      <GradientFill gradient={gradients.action} fill />
      <Ionicons name={icon} size={20} color={colors.onPrimary} />
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  screen: { gap: spacing.lg },
  flex: { flex: 1, minWidth: 0 },
  center: { textAlign: "center" },
  stretch: { alignSelf: "stretch" },
  notice: { flexDirection: "row", alignItems: "center", gap: spacing.sm, padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.surfaceRaised },
  empty: { alignItems: "center", gap: spacing.md, paddingVertical: spacing.xxl, paddingHorizontal: spacing.xl },
  emptyMark: { width: 72, height: 72, borderRadius: 36, marginBottom: spacing.sm },
  offline: { flexDirection: "row", alignItems: "center", gap: spacing.md, padding: spacing.lg, borderRadius: radius.lg, backgroundColor: colors.successSoft },
  tip: { flexDirection: "row", gap: spacing.md, padding: spacing.lg, borderRadius: radius.lg, backgroundColor: colors.surfaceRaised },
  mealEnd: { alignItems: "flex-end", gap: 2 },
  waiting: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
  repeat: {
    minHeight: 36,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.chip,
    backgroundColor: colors.primarySoft
  },
  meals: { gap: spacing.md },
  potCard: { gap: spacing.md },
  potHead: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  potBadge: {
    position: "absolute",
    right: -4,
    bottom: -4,
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.primarySoft,
    borderWidth: 1.5,
    borderColor: colors.surface
  },
  potActions: { flexDirection: "row", gap: spacing.md },
  potAdd: { flex: 1.4, minHeight: 44, borderRadius: radius.button, overflow: "hidden", alignItems: "center", justifyContent: "center" },
  potSkip: { flex: 1, minHeight: 44, borderRadius: radius.button, alignItems: "center", justifyContent: "center", backgroundColor: colors.surfaceRaised },
  mealCard: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  checkInIcon: { width: 40, height: 40, borderRadius: 20, overflow: "hidden", alignItems: "center", justifyContent: "center" },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.md },
  root: { flex: 1 },
  snapCard: { flexDirection: "row", alignItems: "center", gap: spacing.lg, paddingVertical: spacing.xl },
  snapIcon: { width: 64, height: 64, borderRadius: 32, overflow: "hidden", alignItems: "center", justifyContent: "center" },
  thumb: { width: 48, height: 48, borderRadius: radius.md, backgroundColor: colors.surfaceRaised },
  thumbEmpty: { alignItems: "center", justifyContent: "center" },
  photoBadge: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    marginTop: spacing.xs,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
    borderRadius: radius.badge,
    backgroundColor: colors.successSoft
  },
  toast: {
    position: "absolute",
    left: spacing.lg,
    right: spacing.lg,
    bottom: spacing.lg,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    minHeight: 52,
    borderRadius: radius.md,
    backgroundColor: colors.ink,
    ...elevation.raised
  },
  water: { gap: spacing.md },
  waterRow: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  round: { width: 36, height: 36, borderRadius: 18, overflow: "hidden", alignItems: "center", justifyContent: "center" }
});
