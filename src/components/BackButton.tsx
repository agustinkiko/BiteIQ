import { Ionicons } from "@expo/vector-icons";
import { Pressable, StyleSheet } from "react-native";

import { colors } from "@/config/theme";

/** The board's lone back chevron, for screens whose title sits lower down. */
export function BackButton({ onPress }: { onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={12} onPress={onPress} style={styles.back}>
      <Ionicons name="chevron-back" size={24} color={colors.ink} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  back: { width: 28, height: 36, justifyContent: "center", marginTop: 8 }
});
