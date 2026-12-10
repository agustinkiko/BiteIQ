import { useState } from "react";
import { StyleSheet, View } from "react-native";
import Svg, { Circle, Defs, LinearGradient, Polyline, Stop } from "react-native-svg";

import { AppText } from "@/components/AppText";
import { colors, gradients, radius, spacing } from "@/config/theme";
import { TrendPoint } from "@/repositories/weightRepository";
import { daysBetween } from "@/services/dates";
import { WeightUnit, formatWeight, formatWeightChange, toUnit } from "@/services/weightPresentation";

type Props = {
  points: TrendPoint[];
  /** First and last day on the x axis, so the chart spans the chosen range. */
  from: string;
  to: string;
  unit: WeightUnit;
  height?: number;
};

const PAD = 8;

/** B5's chart: the daily scale weights as dots, the trend as a gradient line. */
export function WeightChart({ points, from, to, unit, height = 120 }: Props) {
  const [width, setWidth] = useState(0);
  const shown = points.filter((point) => point.localDate >= from && point.localDate <= to);
  const weighIns = shown.filter((point) => point.weightKg !== null);
  const latest = shown[shown.length - 1];
  const label = latest
    ? `Weight chart: ${weighIns.length} ${weighIns.length === 1 ? "weigh-in" : "weigh-ins"}, trend ${formatWeight(latest.trendKg, unit)}`
    : "Weight chart: no weigh-ins yet";

  const values = shown.flatMap((point) => [point.trendKg, ...(point.weightKg === null ? [] : [point.weightKg])]).map((kg) => toUnit(kg, unit));
  const min = Math.min(...values);
  const max = Math.max(...values);
  // At least 2 units of height, so a flat week does not look like a cliff.
  const span = Math.max(max - min, 2);
  const floor = (min + max) / 2 - span / 2;
  const days = Math.max(daysBetween(from, to), 1);
  const x = (date: string) => PAD + (daysBetween(from, date) / days) * (width - PAD * 2);
  const y = (kg: number) => height - PAD - ((toUnit(kg, unit) - floor) / span) * (height - PAD * 2);

  return (
    <View accessible accessibilityRole="image" accessibilityLabel={label} style={{ height }} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      {width > 0 && shown.length > 0 ? (
        <Svg width={width} height={height}>
          <Defs>
            <LinearGradient id="trend" x1="0" y1="0" x2="1" y2="0">
              <Stop offset="0" stopColor={gradients.action.colors[1]} />
              <Stop offset="1" stopColor={gradients.action.colors[0]} />
            </LinearGradient>
          </Defs>
          {weighIns.map((point) => (
            <Circle key={point.localDate} cx={x(point.localDate)} cy={y(point.weightKg!)} r={3.5} fill={colors.subtle} />
          ))}
          {shown.length > 1 ? (
            <Polyline
              points={shown.map((point) => `${x(point.localDate)},${y(point.trendKg)}`).join(" ")}
              fill="none"
              stroke="url(#trend)"
              strokeWidth={3}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          ) : null}
        </Svg>
      ) : null}
      {shown.length === 0 ? (
        <View style={styles.empty}>
          <AppText variant="small" color={colors.muted}>No weigh-ins in this range yet.</AppText>
        </View>
      ) : null}
    </View>
  );
}

/** "−0.4 kg this week": sage when the trend moves the goal's way, warm grey when it does not. */
export function TrendChip({ changeKg, goalType, unit }: { changeKg: number; goalType?: "lose" | "maintain" | "gain"; unit: WeightUnit }) {
  const goodWay = goalType === "lose" ? changeKg <= 0 : goalType === "gain" ? changeKg >= 0 : Math.abs(changeKg) < 0.3;
  return (
    <View style={[styles.chip, { backgroundColor: goodWay ? colors.successSoft : colors.warningSoft }]}>
      <AppText variant="small" weight="600" color={goodWay ? colors.successDeep : colors.warning}>
        {formatWeightChange(changeKg, unit)} this week
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  chip: { borderRadius: radius.pill, paddingHorizontal: spacing.md, paddingVertical: spacing.xs },
  empty: { ...StyleSheet.absoluteFillObject, alignItems: "center", justifyContent: "center" }
});
