import { Ionicons } from "@expo/vector-icons";
import { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { AppText } from "@/components/AppText";
import { colors, spacing } from "@/config/theme";

type Props = {
  title: string;
  /** Small line above the title, e.g. the date on Today or "Account" on Me. */
  overline?: string;
  /** Small line under the title, e.g. "Tue, Nov 24 · 1,250 kcal" on Nutrition. */
  subtitle?: string;
  onBack?: () => void;
  right?: ReactNode;
  /** Lines the title may take. A food name gets two. */
  titleLines?: number;
};

/** The Penpot page header: an optional back chevron, then a Fraunces title. */
export function ScreenTitle({ title, overline, subtitle, onBack, right, titleLines = 1 }: Props) {
  return (
    <View style={styles.row}>
      {onBack ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={12} onPress={onBack} style={styles.back}>
          <Ionicons name="chevron-back" size={24} color={colors.ink} />
        </Pressable>
      ) : null}
      <View style={styles.copy}>
        {overline ? <AppText color={colors.muted}>{overline}</AppText> : null}
        <AppText variant={onBack ? "h1" : "title"} accessibilityRole="header" numberOfLines={titleLines}>
          {title}
        </AppText>
        {subtitle ? <AppText variant="small" color={colors.muted}>{subtitle}</AppText> : null}
      </View>
      {right}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "flex-end", gap: spacing.md, paddingTop: spacing.sm },
  back: { width: 28, height: 36, justifyContent: "center" },
  copy: { flex: 1, minWidth: 0 }
});
