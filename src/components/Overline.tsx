import { PropsWithChildren } from "react";
import { StyleSheet } from "react-native";

import { AppText } from "@/components/AppText";
import { colors } from "@/config/theme";

/** Small caps label above a field or a section: DM Sans 700, 12, +1.2 tracking. */
export function Overline({ children, color = colors.muted }: PropsWithChildren<{ color?: string }>) {
  return (
    <AppText variant="tiny" weight="700" color={color} style={styles.overline}>
      {children}
    </AppText>
  );
}

const styles = StyleSheet.create({
  overline: { letterSpacing: 1.2, textTransform: "uppercase" }
});
