import { Ionicons } from "@expo/vector-icons";
import { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useEffect } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { AppText } from "@/components/AppText";
import { Card } from "@/components/Card";
import { PressableScale } from "@/components/motion";
import { Overline } from "@/components/Overline";
import { Screen } from "@/components/Screen";
import { ScreenTitle } from "@/components/ScreenTitle";
import { colors, spacing } from "@/config/theme";
import { useAiSettings } from "@/hooks/usePhotoLogging";
import { mealWord } from "@/services/amounts";
import { RootStackParamList } from "@/types/navigation";

type Props = NativeStackScreenProps<RootStackParamList, "NoAi">;

/** Photo logging is off (Penpot P9). Everything else works without AI. */
export function NoAiScreen({ navigation, route }: Props) {
  const { mealType, date } = route.params;
  const ready = useAiSettings().data?.ready === true;

  // After setting up AI from here, Back lands on the camera, not on this screen.
  // Waiting for focus keeps M2 open so its test can run first.
  useEffect(() => {
    if (!ready) return;
    const openCamera = () => navigation.replace("PhotoCapture", { mealType, date });
    if (navigation.isFocused()) {
      openCamera();
      return;
    }
    return navigation.addListener("focus", openCamera);
  }, [ready, navigation, mealType, date]);

  return (
    <Screen contentStyle={styles.screen}>
      <ScreenTitle title={`Add to ${mealWord(mealType)}`} onBack={() => navigation.goBack()} />

      <Card style={styles.off}>
        <View style={styles.offRow}>
          <View style={styles.offIcon}>
            <Ionicons name="camera-outline" size={22} color={colors.muted} />
          </View>
          <View style={styles.flex}>
            <AppText weight="700">Photo logging is off</AppText>
            <AppText variant="small" color={colors.muted}>
              It needs an AI model. Use your own key, or a model that runs on your server.
            </AppText>
          </View>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel="Set up AI" onPress={() => navigation.navigate("AiSettings")} style={styles.setup} hitSlop={8}>
          <AppText weight="700" color={colors.primary}>Set up AI</AppText>
          <Ionicons name="chevron-forward" size={16} color={colors.primary} />
        </Pressable>
      </Card>

      <Overline>These all work without AI</Overline>
      <View style={styles.grid}>
        <Tile icon="search" title="Search" detail="USDA and your own foods" onPress={() => navigation.replace("FoodSearch", { mealType, date })} />
        <Tile icon="barcode-outline" title="Barcode" detail="Packaged foods" onPress={() => navigation.replace("Barcode", { mealType, date })} />
        <Tile icon="refresh" title="Recent" detail="One tap, usual amount" onPress={() => navigation.replace("FoodSearch", { mealType, date })} />
        <Tile icon="flash-outline" title="Quick add" detail="Only a number" onPress={() => navigation.replace("QuickAdd", { mealType, date })} />
      </View>
    </Screen>
  );
}

function Tile({ icon, title, detail, onPress }: { icon: keyof typeof Ionicons.glyphMap; title: string; detail: string; onPress: () => void }) {
  return (
    <PressableScale accessibilityRole="button" accessibilityLabel={title} onPress={onPress} pressedScale={0.97} style={styles.tileWrap}>
      <Card style={styles.tile}>
        <View style={styles.tileIcon}>
          <Ionicons name={icon} size={20} color={colors.primaryDeep} />
        </View>
        <AppText weight="700">{title}</AppText>
        <AppText variant="small" color={colors.muted}>{detail}</AppText>
      </Card>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  screen: { gap: spacing.lg },
  flex: { flex: 1, minWidth: 0 },
  off: { gap: spacing.md },
  offRow: { flexDirection: "row", gap: spacing.md },
  offIcon: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", backgroundColor: colors.surfaceRaised },
  setup: { flexDirection: "row", alignItems: "center", gap: spacing.xs, marginLeft: 56 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: spacing.md },
  tileWrap: { width: "47%", flexGrow: 1 },
  tile: { gap: spacing.xs, minHeight: 120 },
  tileIcon: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: colors.primarySoft, marginBottom: spacing.sm }
});
