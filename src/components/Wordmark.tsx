import { StyleSheet, View } from "react-native";
import Svg, { Path } from "react-native-svg";

import { AppText } from "@/components/AppText";
import { colors, spacing } from "@/config/theme";

type Props = {
  /** `onSunset`: white, for the gradient headers. `onCream`: ink with a terracotta bowl. */
  tone?: "onSunset" | "onCream";
};

/** The bowl with two wisps of steam, then "openbowl". */
export function Wordmark({ tone = "onSunset" }: Props) {
  const onSunset = tone === "onSunset";
  return (
    <View style={styles.row} accessibilityRole="header" accessibilityLabel="openbowl">
      <Svg width={34} height={30} viewBox="0 0 34 30">
        <Path d="M2 14h30c0 8.3-6.7 15-15 15S2 22.3 2 14z" fill={onSunset ? colors.onPrimary : colors.primary} />
        <Path
          d="M13 2c-2 2.5 2 4.5 0 7M20 2c-2 2.5 2 4.5 0 7"
          stroke={onSunset ? colors.onPrimary : colors.accent}
          strokeWidth={2}
          strokeLinecap="round"
          fill="none"
        />
      </Svg>
      <AppText variant="title" color={onSunset ? colors.onPrimary : colors.ink}>
        openbowl
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md }
});
