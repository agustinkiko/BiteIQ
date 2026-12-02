import { PropsWithChildren } from "react";
import { StyleProp, StyleSheet, View, ViewStyle } from "react-native";

import { GradientFill } from "@/components/GradientFill";
import { colors, gradients, radius, spacing } from "@/config/theme";

/** A 1px line and a whisper of a cream gradient. No shadow: cards sit on the page. */
export function Card({ children, style }: PropsWithChildren<{ style?: StyleProp<ViewStyle> }>) {
  return (
    <View style={[styles.card, style]}>
      <GradientFill gradient={gradients.surface} fill />
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: "hidden",
    padding: spacing.lg
  }
});
