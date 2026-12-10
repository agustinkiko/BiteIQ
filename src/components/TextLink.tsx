import { StyleProp, StyleSheet, ViewStyle } from "react-native";

import { AppText } from "@/components/AppText";
import { PressableScale } from "@/components/motion";
import { colors } from "@/config/theme";

type Props = {
  label: string;
  onPress: () => void;
  color?: string;
  style?: StyleProp<ViewStyle>;
};

/** A line of terracotta text that acts as a button, e.g. "Forgot password?". */
export function TextLink({ label, onPress, color = colors.primary, style }: Props) {
  return (
    <PressableScale accessibilityRole="button" onPress={onPress} hitSlop={8} style={[styles.link, style]}>
      <AppText weight="600" color={color}>
        {label}
      </AppText>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  link: { minHeight: 32, alignItems: "center", justifyContent: "center" }
});
