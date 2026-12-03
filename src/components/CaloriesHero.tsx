import { StyleSheet, View } from "react-native";

import { AppText } from "@/components/AppText";
import { GradientFill } from "@/components/GradientFill";
import { useCountUp } from "@/components/motion";
import { ProgressBar } from "@/components/ProgressBar";
import { colors, gradients, radius, spacing } from "@/config/theme";
import { ratio } from "@/services/nutritionMath";

type Macro = { label: string; value: number; target: number };

type Props = {
  eaten: number;
  target: number;
  /** Shown as one line under the bar: "Protein 62/140 g". */
  macros?: Macro[];
};

/** "Left for today": the sunset hero card on Today. Going over reads as a fact, not an alarm. */
export function CaloriesHero({ eaten, target, macros = [] }: Props) {
  const left = Math.round(target - eaten);
  const shown = useCountUp(Math.abs(left));
  const over = left < 0;
  const whole = (value: number) => Math.round(value).toLocaleString("en-US");
  return (
    <View style={styles.card} accessibilityLabel={`${over ? "Over by" : "Left for today"} ${Math.abs(left)} kcal`}>
      <GradientFill gradient={gradients.sunset} fill />
      <View style={styles.row}>
        <AppText variant="small" color={colors.onSunsetMuted}>{over ? "Over today by" : "Left for today"}</AppText>
        <AppText variant="small" color={colors.onSunsetMuted}>{whole(eaten)} eaten · target {whole(target)}</AppText>
      </View>
      <AppText variant="display" color={colors.onPrimary}>{whole(shown)} kcal</AppText>
      <View style={styles.bar}>
        <ProgressBar value={ratio(eaten, target)} color={colors.onPrimary} height={10} trackColor="#FFFFFF40" />
      </View>
      {macros.length > 0 ? (
        <View style={styles.row}>
          {macros.map((macro) => (
            <AppText key={macro.label} variant="small" color={colors.onSunsetMuted}>
              {macro.label} {whole(macro.value)}/{whole(macro.target)} g
            </AppText>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radius.card, overflow: "hidden", padding: spacing.xl, gap: spacing.sm },
  bar: { marginTop: spacing.xs },
  row: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", columnGap: spacing.md }
});
