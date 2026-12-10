import { Pressable, StyleSheet, View } from "react-native";

import { GradientFill } from "@/components/GradientFill";
import { colors, gradients, radius } from "@/config/theme";

type Props = {
  label: string;
  value: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
};

/** An on/off switch with the action gradient when on, as on the Penpot boards. */
export function Toggle({ label, value, onChange, disabled }: Props) {
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: value, disabled: Boolean(disabled) }}
      disabled={disabled}
      hitSlop={8}
      onPress={() => onChange(!value)}
      style={[styles.track, value ? null : styles.off]}
    >
      {value ? <GradientFill gradient={gradients.action} fill /> : null}
      <View style={[styles.thumb, value ? styles.thumbOn : null]} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  track: {
    width: 46,
    height: 28,
    borderRadius: radius.pill,
    overflow: "hidden",
    justifyContent: "center",
    backgroundColor: colors.primary
  },
  off: { backgroundColor: colors.track },
  thumb: {
    width: 22,
    height: 22,
    marginLeft: 3,
    borderRadius: 11,
    backgroundColor: colors.onPrimary,
    shadowColor: "#6B3516",
    shadowOpacity: 0.18,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 1 },
    elevation: 2
  },
  thumbOn: { marginLeft: 21 }
});
