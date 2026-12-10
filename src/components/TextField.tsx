import { ReactNode, useState } from "react";
import { Platform, StyleProp, StyleSheet, TextInput, TextInputProps, TextStyle, View, ViewStyle } from "react-native";

import { AppText } from "@/components/AppText";
import { Overline } from "@/components/Overline";
import { colors, fonts, radius, spacing } from "@/config/theme";

type Props = TextInputProps & {
  /** Omit for unlabelled inputs, e.g. a stepper's numeric field. */
  label?: string;
  error?: string;
  /** Style for the label + input wrapper, e.g. `flex: 1` inside a row. */
  containerStyle?: StyleProp<ViewStyle>;
  /** A unit shown inside the field's right edge, e.g. "kg". */
  suffix?: string;
  /** A control inside the field's right edge, e.g. a show-password button. */
  accessory?: ReactNode;
};

export function TextField({ label, error, style, containerStyle, suffix, accessory, onFocus, onBlur, ...rest }: Props) {
  const [focused, setFocused] = useState(false);

  return (
    <View style={[styles.wrap, containerStyle]}>
      {label ? (
        <Overline>{label}</Overline>
      ) : null}
      <View>
        <TextInput
          accessibilityLabel={label}
          placeholderTextColor={colors.subtle}
          style={[styles.input, noBrowserOutline, suffix || accessory ? styles.withSuffix : null, focused ? styles.focused : null, error ? styles.invalid : null, style]}
          selectionColor={colors.primary}
          onFocus={(event) => {
            setFocused(true);
            onFocus?.(event);
          }}
          onBlur={(event) => {
            setFocused(false);
            onBlur?.(event);
          }}
          {...rest}
        />
        {suffix ? (
          <View pointerEvents="none" style={styles.suffix}>
            <AppText color={colors.muted}>{suffix}</AppText>
          </View>
        ) : null}
        {accessory ? <View style={styles.accessory}>{accessory}</View> : null}
      </View>
      {error ? (
        <AppText variant="tiny" color={colors.danger}>
          {error}
        </AppText>
      ) : null}
    </View>
  );
}

/**
 * The browser's own focus ring doubles up with the border highlight below,
 * which already marks focus. `outlineStyle` is web-only and untyped in RN 0.74.
 */
export const noBrowserOutline = (Platform.OS === "web" ? { outlineStyle: "none" } : null) as TextStyle | null;

const styles = StyleSheet.create({
  wrap: {
    gap: spacing.sm,
    minWidth: 0
  },
  input: {
    minHeight: 52,
    width: "100%",
    minWidth: 0,
    borderRadius: radius.button,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.lg + 2,
    color: colors.ink,
    fontFamily: fonts["500"],
    fontSize: 16
  },
  withSuffix: {
    paddingRight: 52
  },
  suffix: {
    position: "absolute",
    right: spacing.lg + 2,
    top: 0,
    bottom: 0,
    justifyContent: "center"
  },
  accessory: {
    position: "absolute",
    right: spacing.sm,
    top: 0,
    bottom: 0,
    justifyContent: "center"
  },
  focused: {
    borderColor: colors.primary
  },
  invalid: {
    borderColor: colors.danger
  }
});
