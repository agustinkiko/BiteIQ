import { PropsWithChildren } from "react";
import { StyleSheet, Text, TextProps } from "react-native";

import { colors, displayFont, displayVariants, fonts, typography } from "@/config/theme";

type Variant = keyof typeof typography;

type Props = PropsWithChildren<TextProps & {
  variant?: Variant;
  color?: string;
  weight?: keyof typeof fonts;
}>;

/**
 * Every weight is its own font file, so weight selects the family rather
 * than `fontWeight`; setting both makes browsers synthesize a double bold.
 * Display variants always use Fraunces 600, so `weight` only affects DM Sans.
 */
export function AppText({ children, variant = "body", color = colors.ink, weight = "400", style, ...rest }: Props) {
  return (
    <Text
      style={[
        styles.base,
        { fontFamily: displayVariants.includes(variant) ? displayFont : fonts[weight], fontSize: typography[variant], lineHeight: lineHeights[variant], letterSpacing: tracking[variant], color },
        style
      ]}
      {...rest}
    >
      {children}
    </Text>
  );
}

const lineHeights: Record<Variant, number> = {
  display: 44,
  title: 36,
  h1: 30,
  h2: 24,
  h3: 22,
  body: 22,
  small: 18,
  tiny: 16
};

/** Big type tightens, small type opens up. */
const tracking: Record<Variant, number> = {
  display: -0.8,
  title: -0.5,
  h1: -0.3,
  h2: -0.1,
  h3: 0,
  body: 0,
  small: 0,
  tiny: 0.2
};

const styles = StyleSheet.create({
  base: {
    // Numbers line up in every column and don't jitter while counting.
    fontVariant: ["tabular-nums"]
  }
});
