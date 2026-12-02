import { LinearGradient } from "expo-linear-gradient";
import { PropsWithChildren } from "react";
import { StyleProp, StyleSheet, ViewStyle } from "react-native";

import { Gradient } from "@/config/theme";

type Props = PropsWithChildren<{
  gradient: Gradient;
  style?: StyleProp<ViewStyle>;
  /** Paint behind siblings instead of wrapping children. */
  fill?: boolean;
}>;

/** One of the theme's gradients, as a box or as a backdrop that fills its parent. */
export function GradientFill({ gradient, style, fill, children }: Props) {
  return (
    <LinearGradient
      pointerEvents={fill ? "none" : undefined}
      colors={[...gradient.colors]}
      start={gradient.start}
      end={gradient.end}
      style={[fill ? StyleSheet.absoluteFill : null, style]}
    >
      {children}
    </LinearGradient>
  );
}
