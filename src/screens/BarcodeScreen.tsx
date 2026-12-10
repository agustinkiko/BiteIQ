import { Ionicons } from "@expo/vector-icons";
import { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useState } from "react";
import { StyleSheet, TextInput, View } from "react-native";

import { ApiError } from "@/api/contracts";
import { AppText } from "@/components/AppText";
import { Button } from "@/components/Button";
import { Card } from "@/components/Card";
import { ChoiceCard, Note } from "@/components/PhotoParts";
import { Overline } from "@/components/Overline";
import { Screen } from "@/components/Screen";
import { ScreenTitle } from "@/components/ScreenTitle";
import { noBrowserOutline } from "@/components/TextField";
import { colors, displayFont, spacing } from "@/config/theme";
import { useAiSettings } from "@/hooks/usePhotoLogging";
import { foodRepository } from "@/repositories/foodRepository";
import { canReadBarcodes, pickPhoto, readBarcode } from "@/services/photoPrep";
import { useAppStore } from "@/store/useAppStore";
import { RootStackParamList } from "@/types/navigation";

type Props = NativeStackScreenProps<RootStackParamList, "Barcode">;

type Problem = { message: string; notFound: boolean };

/**
 * Barcode (Penpot P10, first half). The browser reads the code from a photo
 * when it can. Otherwise the person types the numbers under the barcode.
 */
export function BarcodeScreen({ navigation, route }: Props) {
  const { mealType, date } = route.params;
  const cacheFood = useAppStore((state) => state.cacheFood);
  const aiReady = useAiSettings().data?.ready === true;
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem>();
  const camera = canReadBarcodes();

  async function lookUp(value: string) {
    const digits = value.replace(/\D/g, "");
    setProblem(undefined);
    if (!/^\d{8,14}$/.test(digits)) {
      setProblem({ message: "A barcode is 8 to 14 digits. Type every number under the bars.", notFound: false });
      return;
    }
    setBusy(true);
    try {
      const food = await foodRepository.barcode(digits);
      cacheFood(food);
      navigation.replace("FoodDetail", { mode: "add", date, mealType, foodId: food.id, capture: "barcode" });
    } catch (error) {
      const notFound = error instanceof ApiError && error.code === "BARCODE_NOT_FOUND";
      setProblem({
        message: error instanceof Error ? error.message : "The barcode lookup did not answer. Try again.",
        notFound
      });
    } finally {
      setBusy(false);
    }
  }

  async function scan() {
    setProblem(undefined);
    try {
      const uri = await pickPhoto("camera");
      if (!uri) return;
      const found = await readBarcode(uri);
      if (!found) {
        setProblem({ message: "No barcode in that photo. Get closer, or type the numbers.", notFound: false });
        return;
      }
      setCode(found);
      await lookUp(found);
    } catch (error) {
      setProblem({ message: error instanceof Error ? error.message : "That photo did not open.", notFound: false });
    }
  }

  return (
    <Screen contentStyle={styles.screen}>
      <ScreenTitle title="Scan a barcode" onBack={() => navigation.goBack()} />

      {camera ? (
        <Button label="Take a photo of the barcode" icon="barcode-outline" onPress={() => void scan()} disabled={busy} />
      ) : (
        <Note icon="information-circle-outline">
          <AppText variant="small" color={colors.muted}>
            This browser cannot read barcodes from the camera. Type the numbers under the barcode.
          </AppText>
        </Note>
      )}

      <View style={styles.section}>
        <Overline>Barcode number</Overline>
        <Card>
          <View style={styles.inputRow}>
            <Ionicons name="barcode-outline" size={24} color={colors.muted} />
            <TextInput
              accessibilityLabel="Barcode number"
              value={code}
              onChangeText={setCode}
              keyboardType="number-pad"
              placeholder="8 to 14 digits"
              placeholderTextColor={colors.subtle}
              maxLength={18}
              style={[styles.input, noBrowserOutline]}
              selectionColor={colors.primary}
              onSubmitEditing={() => void lookUp(code)}
            />
          </View>
        </Card>
      </View>
      <Button label={busy ? "Looking it up…" : "Look it up"} variant={camera ? "secondary" : "primary"} onPress={() => void lookUp(code)} disabled={busy} />
      <AppText variant="small" color={colors.muted}>Packaged foods come from Open Food Facts, an open database.</AppText>

      {problem ? (
        <View style={styles.section}>
          <Note icon="alert-circle-outline" tone="warn">
            <AppText accessibilityRole="alert" weight="700" color={colors.primaryDeep}>{problem.message}</AppText>
          </Note>
          {problem.notFound && aiReady ? (
            <ChoiceCard
              icon="document-text-outline"
              title="Scan the label"
              detail="The AI reads the nutrition label into a new food"
              featured
              onPress={() => navigation.replace("PhotoCapture", { mealType, date, mode: "label" })}
            />
          ) : null}
          <ChoiceCard icon="search" title="Search the food list" detail="Works without a barcode" onPress={() => navigation.replace("FoodSearch", { mealType, date })} />
          <ChoiceCard icon="flash-outline" title="Quick add calories" detail="Just a number, no food" onPress={() => navigation.replace("QuickAdd", { mealType, date })} />
        </View>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: { gap: spacing.lg },
  section: { gap: spacing.md },
  inputRow: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  input: { flex: 1, minHeight: 48, color: colors.ink, fontFamily: displayFont, fontSize: 24, letterSpacing: 1 }
});
