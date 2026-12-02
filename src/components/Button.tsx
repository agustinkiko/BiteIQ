import { Ionicons } from "@expo/vector-icons";
import { StyleProp, StyleSheet, ViewStyle } from "react-native";

import { AppText } from "@/components/AppText";
import { GradientFill } from "@/components/GradientFill";
import { PressableScale } from "@/components/motion";
import { colors, gradients, radius, spacing } from "@/config/theme";

type Variant = "primary" | "secondary" | "ghost" | "danger";

type Props = {
  label: string;
  onPress: () => void;
  icon?: keyof typeof Ionicons.glyphMap;
  variant?: Variant;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
};

/** Primary is the action gradient; secondary is a quiet cream fill. Both are pills. */
export function Button({ label, onPress, icon, variant = "primary", disabled, style }: Props) {
  const palette = disabled ? disabledPalette(variant) : palettes[variant];
  const gradient = variant === "primary" && !disabled;
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityState={{ disabled: Boolean(disabled) }}
      onPress={onPress}
      disabled={disabled}
      style={[styles.button, { backgroundColor: palette.background }, style]}
    >
      {gradient ? <GradientFill gradient={gradients.action} fill style={styles.fill} /> : null}
      {icon ? <Ionicons name={icon} size={18} color={palette.text} /> : null}
      <AppText color={palette.text} weight="700">
        {label}
      </AppText>
    </PressableScale>
  );
}

const palettes: Record<Variant, { background: string; text: string }> = {
  primary: { background: colors.primary, text: colors.onPrimary },
  secondary: { background: colors.surfaceRaised, text: colors.ink },
  ghost: { background: "transparent", text: colors.primary },
  danger: { background: colors.danger, text: colors.onDanger }
};

/** Disabled reads as "not yet", never as a faded brand color that looks broken. */
function disabledPalette(variant: Variant) {
  if (variant === "ghost") return { background: "transparent", text: colors.subtle };
  return { background: colors.surfaceMuted, text: colors.subtle };
}

const styles = StyleSheet.create({
  button: {
    minHeight: 52,
    borderRadius: radius.button,
    overflow: "hidden",
    paddingHorizontal: spacing.xl,
    alignItems: "center",
    justifyContent: "center",
    flexDirection: "row",
    gap: spacing.sm
  },
  fill: {
    borderRadius: radius.button
  }
});
