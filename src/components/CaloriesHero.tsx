import { StyleSheet, View } from "react-native";

import { AppText } from "@/components/AppText";
import { GradientFill } from "@/components/GradientFill";
import { useCountUp } from "@/components/motion";
import { ProgressBar } from "@/components/ProgressBar";
import { colors, gradients, radius, spacing } from "@/config/theme";
import { ratio } from "@/services/nutritionMath";

type Props = {
  eaten: number;
  target: number;
};

/** "Left for today": the sunset hero card on Today. Going over reads as a fact, not an alarm. */
export function CaloriesHero({ eaten, target }: Props) {
  const left = Math.round(target - eaten);
  const shown = useCountUp(Math.abs(left));
  const over = left < 0;
  return (
    <View style={styles.card} accessibilityLabel={`${over ? "Over by" : "Left for today"} ${Math.abs(left)} kcal`}>
      <GradientFill gradient={gradients.sunset} fill />
      <AppText variant="small" color={colors.onSunsetMuted}>{over ? "Over today by" : "Left for today"}</AppText>
      <AppText variant="display" color={colors.onPrimary}>{Math.round(shown).toLocaleString("en-US")} kcal</AppText>
      <View style={styles.bar}>
        <ProgressBar value={ratio(eaten, target)} color={colors.onPrimary} height={10} trackColor="#FFFFFF40" />
      </View>
      <View style={styles.foot}>
        <AppText variant="small" color={colors.onSunsetMuted}>{Math.round(eaten).toLocaleString("en-US")} eaten</AppText>
        <AppText variant="small" color={colors.onSunsetMuted}>target {Math.round(target).toLocaleString("en-US")}</AppText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radius.card, overflow: "hidden", padding: spacing.xl, gap: spacing.sm },
  bar: { marginTop: spacing.xs },
  foot: { flexDirection: "row", justifyContent: "space-between" }
});
