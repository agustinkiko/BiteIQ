import { Ionicons } from "@expo/vector-icons";
import { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { AppText } from "@/components/AppText";
import { GradientFill } from "@/components/GradientFill";
import { PressableScale } from "@/components/motion";
import { noBrowserOutline } from "@/components/TextField";
import { colors, gradients, radius, spacing } from "@/config/theme";
import { createClientId } from "@/repositories/diaryRepository";
import { todayKey } from "@/services/dates";
import { mealTypeForNow } from "@/services/meals";
import { mealLabel } from "@/services/photoMeal";
import { pickPhoto, preparePhoto } from "@/services/photoPrep";
import { usePhotoSession } from "@/store/usePhotoSession";
import { MealType } from "@/types/domain";
import { RootStackParamList } from "@/types/navigation";

type Props = NativeStackScreenProps<RootStackParamList, "PhotoCapture">;

type Mode = "photo" | "barcode" | "label" | "type";

const modes: { value: Mode; label: string }[] = [
  { value: "photo", label: "Photo" },
  { value: "barcode", label: "Barcode" },
  { value: "label", label: "Label" },
  { value: "type", label: "Type" }
];

const mealTypes: MealType[] = ["breakfast", "lunch", "dinner", "snack"];

/** Camera (Penpot P2). On the web the shutter opens the phone's camera through a file input. */
export function PhotoCaptureScreen({ navigation, route }: Props) {
  const date = route.params?.date ?? todayKey();
  const [mealType, setMealType] = useState<MealType>(route.params?.mealType ?? mealTypeForNow());
  const [mode, setMode] = useState<"photo" | "label">(route.params?.mode ?? "photo");
  const [choosingMeal, setChoosingMeal] = useState(false);
  const [wordsOpen, setWordsOpen] = useState(false);
  const [words, setWords] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const start = usePhotoSession((state) => state.start);

  function changeMode(next: Mode) {
    if (next === "barcode") navigation.replace("Barcode", { mealType, date });
    else if (next === "type") navigation.replace("PhotoWords", { mealType, date, ...(words.trim() ? { text: words.trim() } : {}) });
    else setMode(next);
  }

  async function capture(source: "camera" | "library") {
    if (busy) return;
    setError(undefined);
    try {
      const uri = await pickPhoto(source);
      if (!uri) return;
      setBusy(true);
      const photo = await preparePhoto(uri);
      start({
        clientId: createClientId(),
        date,
        mealType,
        source: {
          type: "photo",
          kind: mode === "label" ? "label" : "meal",
          ...photo,
          ...(mode === "photo" && words.trim() ? { words: words.trim() } : {})
        }
      });
      navigation.navigate("PhotoReading");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "That photo did not open. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.root}>
      <GradientFill gradient={gradients.camera} fill />
      <SafeAreaView style={styles.safe}>
        <View style={styles.top}>
          <Pressable accessibilityRole="button" accessibilityLabel="Close" hitSlop={12} onPress={() => navigation.goBack()}>
            <Ionicons name="close" size={28} color={colors.onPrimary} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Meal: ${mealLabel(mealType)}`}
            onPress={() => setChoosingMeal((open) => !open)}
            style={styles.mealChip}
          >
            <AppText weight="700" color={colors.onPrimary}>{mealLabel(mealType)}</AppText>
            <Ionicons name={choosingMeal ? "chevron-up" : "chevron-down"} size={16} color={colors.onPrimary} />
          </Pressable>
          <View style={styles.topSpacer} />
        </View>
        {choosingMeal ? (
          <View style={styles.mealRow}>
            {mealTypes.map((type) => (
              <Pressable
                key={type}
                accessibilityRole="button"
                accessibilityState={{ selected: type === mealType }}
                onPress={() => {
                  setMealType(type);
                  setChoosingMeal(false);
                }}
                style={[styles.mealOption, type === mealType ? styles.mealOptionSelected : null]}
              >
                <AppText variant="small" weight="700" color={type === mealType ? colors.ink : colors.onPrimary}>{mealLabel(type)}</AppText>
              </Pressable>
            ))}
          </View>
        ) : null}

        <View style={styles.viewfinder}>
          <View style={styles.frame}>
            <View style={[styles.corner, styles.topLeft]} />
            <View style={[styles.corner, styles.topRight]} />
            <View style={[styles.corner, styles.bottomLeft]} />
            <View style={[styles.corner, styles.bottomRight]} />
            {busy ? (
              <>
                <ActivityIndicator color={colors.onPrimary} />
                <AppText color={colors.onPrimary}>Shrinking the photo…</AppText>
              </>
            ) : (
              <Ionicons name={mode === "label" ? "document-text-outline" : "restaurant-outline"} size={56} color="#F3EADC99" />
            )}
          </View>
          <View style={styles.hint}>
            <AppText variant="small" color={colors.onPrimary} style={styles.center}>
              {mode === "label" ? "Whole label in frame, numbers sharp." : "Whole plate in frame. A few words help the most."}
            </AppText>
          </View>
          {error ? (
            <View style={styles.error}>
              <AppText accessibilityRole="alert" variant="small" color={colors.ink}>{error}</AppText>
            </View>
          ) : null}
        </View>

        <View style={styles.panel}>
          <View style={styles.modes}>
            {modes.map((option) => {
              const selected = option.value === mode;
              return (
                <Pressable
                  key={option.value}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() => changeMode(option.value)}
                  style={styles.mode}
                >
                  {selected ? <GradientFill gradient={gradients.action} fill /> : null}
                  <AppText variant="small" weight="700" color={selected ? colors.onPrimary : "#E9DCCB"}>{option.label}</AppText>
                </Pressable>
              );
            })}
          </View>

          {wordsOpen && mode === "photo" ? (
            <View style={styles.wordsBox}>
              <TextInput
                accessibilityLabel="Words about the meal"
                value={words}
                onChangeText={setWords}
                placeholder="e.g. chicken adobo, one cup of rice"
                placeholderTextColor={colors.subtle}
                maxLength={300}
                style={[styles.wordsInput, noBrowserOutline]}
                selectionColor={colors.primary}
              />
            </View>
          ) : null}

          <View style={styles.controls}>
            <Pressable accessibilityRole="button" accessibilityLabel="Choose a photo" onPress={() => void capture("library")} style={styles.gallery}>
              <Ionicons name="images-outline" size={26} color={colors.onPrimary} />
            </Pressable>
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel={mode === "label" ? "Take a photo of the label" : "Take a photo"}
              disabled={busy}
              onPress={() => void capture("camera")}
              pressedScale={0.92}
              style={styles.shutterRing}
            >
              <View style={styles.shutter}>
                <GradientFill gradient={gradients.action} fill />
              </View>
            </PressableScale>
            {mode === "photo" ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Add words"
                accessibilityState={{ expanded: wordsOpen }}
                onPress={() => setWordsOpen((open) => !open)}
                style={styles.wordsButton}
              >
                <AppText variant="small" weight="700" color={colors.onPrimary}>{words.trim() ? "Words added" : "Add words"}</AppText>
                <AppText variant="tiny" color="#E9DCCB">helps most</AppText>
              </Pressable>
            ) : (
              <View style={styles.wordsButtonSpacer} />
            )}
          </View>
        </View>
      </SafeAreaView>
    </View>
  );
}

const CORNER = 34;

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#2B1E16" },
  safe: { flex: 1 },
  center: { textAlign: "center" },
  top: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: spacing.lg, paddingTop: spacing.md },
  topSpacer: { width: 28 },
  mealChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: spacing.xl,
    minHeight: 36,
    borderRadius: radius.pill,
    backgroundColor: "#FFFFFF33"
  },
  mealRow: { flexDirection: "row", justifyContent: "center", gap: spacing.sm, paddingTop: spacing.md, flexWrap: "wrap" },
  mealOption: { paddingHorizontal: spacing.md, minHeight: 34, justifyContent: "center", borderRadius: radius.pill, backgroundColor: "#FFFFFF22" },
  mealOptionSelected: { backgroundColor: "#F3EADC" },
  viewfinder: { flex: 1, alignItems: "center", justifyContent: "center", gap: spacing.lg, paddingHorizontal: spacing.xl },
  frame: { width: "100%", maxWidth: 320, aspectRatio: 1, alignItems: "center", justifyContent: "center", gap: spacing.md },
  corner: { position: "absolute", width: CORNER, height: CORNER, borderColor: colors.onPrimary },
  topLeft: { top: 0, left: 0, borderTopWidth: 3, borderLeftWidth: 3, borderTopLeftRadius: 8 },
  topRight: { top: 0, right: 0, borderTopWidth: 3, borderRightWidth: 3, borderTopRightRadius: 8 },
  bottomLeft: { bottom: 0, left: 0, borderBottomWidth: 3, borderLeftWidth: 3, borderBottomLeftRadius: 8 },
  bottomRight: { bottom: 0, right: 0, borderBottomWidth: 3, borderRightWidth: 3, borderBottomRightRadius: 8 },
  hint: { paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, borderRadius: radius.pill, backgroundColor: "#00000055" },
  error: { padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.primarySoft },
  panel: { backgroundColor: "#00000040", paddingTop: spacing.lg, paddingBottom: spacing.xl, gap: spacing.lg },
  modes: { flexDirection: "row", justifyContent: "center", gap: spacing.xs, paddingHorizontal: spacing.md },
  mode: { minHeight: 34, paddingHorizontal: spacing.md, borderRadius: radius.pill, overflow: "hidden", alignItems: "center", justifyContent: "center" },
  wordsBox: { marginHorizontal: spacing.lg, borderRadius: radius.md, backgroundColor: colors.surface, paddingHorizontal: spacing.md },
  wordsInput: { minHeight: 44, color: colors.ink, fontSize: 15 },
  controls: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: spacing.xl },
  gallery: { width: 56, height: 56, borderRadius: radius.md, alignItems: "center", justifyContent: "center", backgroundColor: "#FFFFFF22" },
  shutterRing: { width: 84, height: 84, borderRadius: 42, borderWidth: 4, borderColor: colors.onPrimary, alignItems: "center", justifyContent: "center" },
  shutter: { width: 68, height: 68, borderRadius: 34, overflow: "hidden" },
  wordsButton: { minWidth: 76, minHeight: 48, paddingHorizontal: spacing.md, borderRadius: radius.pill, alignItems: "center", justifyContent: "center", backgroundColor: "#FFFFFF22" },
  wordsButtonSpacer: { width: 76 }
});
