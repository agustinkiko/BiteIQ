import { Ionicons } from "@expo/vector-icons";
import { PropsWithChildren } from "react";
import { Image, Pressable, StyleProp, StyleSheet, View, ViewStyle } from "react-native";

import { AppText } from "@/components/AppText";
import { Card } from "@/components/Card";
import { GradientFill } from "@/components/GradientFill";
import { PressableScale } from "@/components/motion";
import { colors, gradients, radius, spacing } from "@/config/theme";

/** The photo on a dark table, at the top of Reading, Check it and Not sure. */
export function PhotoBanner({
  uri,
  height = 220,
  dim,
  onClose,
  closeIcon = "close",
  closeLabel = "Close"
}: {
  uri?: string;
  height?: number;
  /** Darkens the photo when the AI could not read it. */
  dim?: boolean;
  onClose?: () => void;
  closeIcon?: "close" | "chevron-back";
  closeLabel?: string;
}) {
  return (
    <View style={[styles.banner, { height }]}>
      <GradientFill gradient={gradients.camera} fill />
      {uri ? (
        <Image
          accessibilityIgnoresInvertColors
          accessibilityLabel="Your photo"
          source={{ uri }}
          resizeMode="cover"
          style={[styles.bannerPhoto, { width: height - 24, height: height - 24, borderRadius: (height - 24) / 2 }, dim ? styles.dim : null]}
        />
      ) : null}
      {onClose ? (
        <Pressable accessibilityRole="button" accessibilityLabel={closeLabel} hitSlop={12} onPress={onClose} style={styles.close}>
          <Ionicons name={closeIcon} size={26} color={colors.onPrimary} />
        </Pressable>
      ) : null}
    </View>
  );
}

/** A tappable card with an icon, a title, one line of detail and a chevron. */
export function ChoiceCard({
  icon,
  title,
  detail,
  onPress,
  featured,
  disabled
}: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  detail: string;
  onPress: () => void;
  featured?: boolean;
  disabled?: boolean;
}) {
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled: Boolean(disabled) }}
      disabled={disabled}
      onPress={onPress}
      pressedScale={0.98}
    >
      <Card style={[styles.choice, featured ? styles.featured : null]}>
        <View style={[styles.choiceIcon, featured ? null : styles.choiceIconPlain]}>
          {featured ? <GradientFill gradient={gradients.action} fill /> : null}
          <Ionicons name={icon} size={20} color={featured ? colors.onPrimary : colors.ink} />
        </View>
        <View style={styles.flex}>
          <AppText weight="700">{title}</AppText>
          <AppText variant="small" color={colors.muted}>{detail}</AppText>
        </View>
        <Ionicons name="chevron-forward" size={18} color={colors.subtle} />
      </Card>
    </PressableScale>
  );
}

/** A rounded choice. Selected chips get the soft brand tint and a brand border. */
export function Chip({
  label,
  selected,
  onPress,
  accessibilityLabel,
  style
}: {
  label: string;
  selected?: boolean;
  onPress: () => void;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ selected: Boolean(selected) }}
      onPress={onPress}
      style={({ pressed }) => [styles.chip, style, selected ? styles.chipSelected : null, pressed ? styles.pressed : null]}
    >
      <AppText variant="small" weight="700" color={selected ? colors.primaryDeep : colors.ink}>{label}</AppText>
    </Pressable>
  );
}

/** A soft note with an icon, e.g. "Nothing is saved until you say so." */
export function Note({
  icon,
  tone = "plain",
  children
}: PropsWithChildren<{ icon: keyof typeof Ionicons.glyphMap; tone?: "plain" | "good" | "warn" }>) {
  const palette = tone === "good"
    ? { background: colors.successSoft, ink: colors.successDeep }
    : tone === "warn"
      ? { background: colors.dangerSoft, ink: colors.primaryDeep }
      : { background: colors.surfaceRaised, ink: colors.muted };
  return (
    <View style={[styles.note, { backgroundColor: palette.background }]}>
      <Ionicons name={icon} size={18} color={palette.ink} />
      <View style={styles.flex}>{children}</View>
    </View>
  );
}

/** Small numbered circle on "Check it" and "Fix an item". */
export function NumberBadge({ value }: { value: number }) {
  return (
    <View style={styles.number}>
      <GradientFill gradient={gradients.action} fill />
      <AppText variant="small" weight="700" color={colors.onPrimary}>{value}</AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  banner: { width: "100%", alignItems: "center", justifyContent: "center", overflow: "hidden" },
  bannerPhoto: { borderWidth: 4, borderColor: "#F3EADC" },
  dim: { opacity: 0.45 },
  close: { position: "absolute", top: spacing.lg, left: spacing.lg, width: 40, height: 40, alignItems: "center", justifyContent: "center" },
  choice: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  featured: { borderColor: colors.primary, borderWidth: 1.5 },
  choiceIcon: { width: 44, height: 44, borderRadius: 22, overflow: "hidden", alignItems: "center", justifyContent: "center" },
  choiceIconPlain: { backgroundColor: colors.surfaceRaised },
  chip: {
    minHeight: 40,
    justifyContent: "center",
    alignItems: "center",
    borderRadius: radius.chip,
    paddingHorizontal: spacing.lg,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1.5,
    borderColor: colors.surfaceRaised
  },
  chipSelected: { backgroundColor: colors.primarySoft, borderColor: colors.primary },
  pressed: { opacity: 0.7 },
  note: { flexDirection: "row", alignItems: "center", gap: spacing.md, padding: spacing.lg, borderRadius: radius.lg },
  number: { width: 26, height: 26, borderRadius: 13, overflow: "hidden", alignItems: "center", justifyContent: "center" }
});
