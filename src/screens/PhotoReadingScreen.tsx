import { Ionicons } from "@expo/vector-icons";
import { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";

import { ApiError } from "@/api/contracts";
import { authClient } from "@/auth/authClient";
import { AppText } from "@/components/AppText";
import { Button } from "@/components/Button";
import { Card } from "@/components/Card";
import { Note, PhotoBanner } from "@/components/PhotoParts";
import { Screen } from "@/components/Screen";
import { colors, spacing } from "@/config/theme";
import { useAiSettings } from "@/hooks/usePhotoLogging";
import { isOfflineError } from "@/hooks/useServerDayLog";
import { aiRepository } from "@/repositories/aiRepository";
import { useAppStore } from "@/store/useAppStore";
import { usePhotoQueue } from "@/store/usePhotoQueue";
import { PhotoSession, usePhotoSession } from "@/store/usePhotoSession";
import { RootStackParamList } from "@/types/navigation";

type Props = NativeStackScreenProps<RootStackParamList, "PhotoReading">;

type Step = { title: string; detail: string; state: "done" | "active" | "waiting" };

type Failure = { message: string; offlineFull?: boolean };

/**
 * Reading your plate (Penpot P3). The read is one request, so the steps only
 * show what this phone knows: the photo was shrunk here, then the server and
 * the AI model are working on it.
 */
export function PhotoReadingScreen({ navigation }: Props) {
  const session = usePhotoSession((state) => state.session);
  const setReading = usePhotoSession((state) => state.setReading);
  const finish = usePhotoSession((state) => state.finish);
  const cacheFood = useAppStore((state) => state.cacheFood);
  const userId = authClient.useSession().data?.user.id;
  const connection = useAiSettings().data?.connectionLabel;
  const [failure, setFailure] = useState<Failure>();
  const [seconds, setSeconds] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const controller = useRef<AbortController>();

  useEffect(() => {
    if (!session || failure) return;
    const timer = setInterval(() => setSeconds((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, [session, failure]);

  useEffect(() => {
    if (!session) return;
    const current = session;
    const abort = new AbortController();
    controller.current = abort;
    setFailure(undefined);
    setSeconds(0);

    async function read() {
      try {
        const reading = current.source.type === "photo"
          ? await aiRepository.readPhoto(
              {
                clientId: current.clientId,
                kind: current.source.kind,
                mealType: current.mealType,
                image: current.source.image,
                thumbnail: current.source.thumbnail,
                ...(current.source.words ? { words: current.source.words } : {})
              },
              abort.signal
            )
          : await aiRepository.readWords({ mealType: current.mealType, text: current.source.text }, abort.signal);
        if (abort.signal.aborted) return;

        if (reading.kind === "label") {
          if (reading.status === "ready" && reading.food) {
            cacheFood(reading.food);
            finish();
            navigation.replace("FoodDetail", {
              mode: "add",
              date: current.date,
              mealType: current.mealType,
              foodId: reading.food.id,
              capture: "label"
            });
          } else {
            setFailure({ message: reading.reason ?? "I could not read this label. Take it again, flat and in good light." });
          }
          return;
        }

        setReading(reading);
        navigation.replace(reading.status === "ready" ? "PhotoCheck" : "PhotoUnsure");
      } catch (error) {
        if (abort.signal.aborted) return;
        if (isOfflineError(error)) {
          handleOffline(current);
          return;
        }
        if (error instanceof ApiError && error.code === "AI_NOT_SET_UP") {
          finish();
          navigation.replace("NoAi", { mealType: current.mealType, date: current.date });
          return;
        }
        setFailure({ message: error instanceof Error ? error.message : "Your AI model did not answer. Try again." });
      }
    }

    function handleOffline(current: PhotoSession) {
      const source = current.source;
      if (source.type !== "photo" || source.kind !== "meal" || !userId) {
        setFailure({ message: "You're offline. Reading needs a connection. Search and quick add still work." });
        return;
      }
      const queued = usePhotoQueue.getState().enqueue({
        clientId: current.clientId,
        userId,
        date: current.date,
        mealType: current.mealType,
        image: source.image,
        thumbnail: source.thumbnail,
        ...(source.words ? { words: source.words } : {})
      });
      if (!queued) {
        setFailure({ message: "You're offline, and 5 photos are already waiting. Log this one with search or quick add.", offlineFull: true });
        return;
      }
      finish();
      navigation.replace("PhotoQueue", { mealType: current.mealType, date: current.date });
    }

    void read();
    return () => abort.abort();
    // `attempt` re-runs the read on "Try again". The session's clientId makes the retry safe.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  if (!session) {
    return (
      <Screen contentStyle={styles.screen}>
        <AppText variant="title">Nothing to read</AppText>
        <Button label="Back" variant="secondary" onPress={() => navigation.goBack()} />
      </Screen>
    );
  }

  const source = session.source;
  const label = source.type === "photo" && source.kind === "label";
  const title = label ? "Reading the label" : source.type === "words" ? "Reading your words" : "Reading your plate";
  const waiting = failure ? "waiting" : "active";
  const steps: Step[] = [
    ...(source.type === "photo"
      ? [{ title: "Photo shrunk, location removed", detail: "Done on this phone, before upload", state: "done" as const }]
      : []),
    {
      title: failure ? "Sent to your AI model" : `Sent to your AI model · ${seconds} s`,
      detail: connection ?? "The model in AI for photos",
      state: waiting
    },
    label
      ? { title: "Reading the numbers", detail: "Energy, protein, carbs and fat", state: "waiting" }
      : { title: "Spotting the foods", detail: "Names and a guess of the grams", state: "waiting" },
    label
      ? { title: "Saving it as a food", detail: "You check the amount next", state: "waiting" }
      : { title: "Matching to the food database", detail: "USDA and foods on your server", state: "waiting" }
  ];

  function cancel() {
    controller.current?.abort();
    navigation.goBack();
  }

  return (
    <Screen contentStyle={styles.screen}>
      {source.type === "photo" ? <PhotoBanner uri={source.previewUri} onClose={cancel} closeLabel="Cancel" /> : null}
      <View style={styles.body}>
        <View style={styles.heading}>
          <AppText variant="title">{title}</AppText>
          <AppText color={colors.muted}>Usually 5 to 15 seconds.</AppText>
        </View>

        <Card style={styles.steps}>
          {steps.map((step) => (
            <View key={step.detail} style={styles.step}>
              <StepMark state={step.state} />
              <View style={styles.flex}>
                <AppText weight="700" color={step.state === "waiting" ? colors.muted : colors.ink}>{step.title}</AppText>
                <AppText variant="small" color={colors.muted}>{step.detail}</AppText>
              </View>
            </View>
          ))}
        </Card>

        {failure ? (
          <View style={styles.failure}>
            <Note icon="alert-circle-outline" tone="warn">
              <AppText accessibilityRole="alert" weight="700" color={colors.primaryDeep}>{failure.message}</AppText>
            </Note>
            {failure.offlineFull ? null : <Button label="Try again" onPress={() => setAttempt((value) => value + 1)} />}
            <Button
              label="Search the food list"
              variant="secondary"
              onPress={() => {
                finish();
                navigation.replace("FoodSearch", { mealType: session.mealType, date: session.date });
              }}
            />
            <Button
              label="Quick add calories"
              variant="secondary"
              onPress={() => {
                finish();
                navigation.replace("QuickAdd", { mealType: session.mealType, date: session.date });
              }}
            />
          </View>
        ) : (
          <Note icon="lock-closed-outline" tone="good">
            <AppText weight="700" color={colors.successDeep}>Nothing is saved until you say so.</AppText>
          </Note>
        )}

        {failure ? null : (
          <Pressable accessibilityRole="button" onPress={cancel} hitSlop={10} style={styles.cancel}>
            <AppText weight="700" color={colors.primary}>Cancel</AppText>
          </Pressable>
        )}
      </View>
    </Screen>
  );
}

function StepMark({ state }: { state: Step["state"] }) {
  if (state === "done") {
    return (
      <View style={[styles.mark, styles.markDone]} accessibilityLabel="Done">
        <Ionicons name="checkmark" size={16} color={colors.successDeep} />
      </View>
    );
  }
  if (state === "active") {
    return (
      <View style={styles.mark} accessibilityLabel="Working">
        <ActivityIndicator color={colors.primary} size="small" />
      </View>
    );
  }
  return <View style={[styles.mark, styles.markWaiting]} />;
}

const styles = StyleSheet.create({
  screen: { padding: 0, gap: 0 },
  body: { padding: spacing.lg, gap: spacing.lg },
  heading: { gap: spacing.xs },
  flex: { flex: 1, minWidth: 0 },
  steps: { gap: spacing.lg },
  step: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  mark: { width: 26, height: 26, borderRadius: 13, alignItems: "center", justifyContent: "center" },
  markDone: { backgroundColor: colors.successSoft },
  markWaiting: { borderWidth: 1.5, borderColor: colors.subtle },
  failure: { gap: spacing.md },
  cancel: { alignSelf: "center", paddingVertical: spacing.sm }
});
