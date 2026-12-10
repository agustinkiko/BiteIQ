import { Ionicons } from "@expo/vector-icons";
import { useState } from "react";
import { Pressable, StyleSheet, TextInputProps } from "react-native";

import { TextField } from "@/components/TextField";
import { colors } from "@/config/theme";

type Props = Omit<TextInputProps, "secureTextEntry"> & { label: string; error?: string };

/** A password field with the eye button from the Penpot boards. */
export function PasswordField(props: Props) {
  const [visible, setVisible] = useState(false);
  return (
    <TextField
      {...props}
      secureTextEntry={!visible}
      autoCapitalize="none"
      autoCorrect={false}
      accessory={
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={visible ? "Hide password" : "Show password"}
          hitSlop={8}
          onPress={() => setVisible((value) => !value)}
          style={styles.eye}
        >
          <Ionicons name={visible ? "eye-off-outline" : "eye-outline"} size={22} color={colors.muted} />
        </Pressable>
      }
    />
  );
}

const styles = StyleSheet.create({
  eye: { width: 40, height: 40, alignItems: "center", justifyContent: "center" }
});
