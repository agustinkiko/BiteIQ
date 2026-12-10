import { useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { MIN_PASSWORD_LENGTH, passwordRule, resetPassword as defaultResetPassword, ResetOutcome } from "@/auth/accountActions";
import { RESET_LINK_FAILED } from "@/auth/authLanding";
import { AppText } from "@/components/AppText";
import { Button } from "@/components/Button";
import { ErrorNote } from "@/components/ErrorNote";
import { PasswordField } from "@/components/PasswordField";
import { Screen } from "@/components/Screen";
import { ScreenTitle } from "@/components/ScreenTitle";
import { colors, layout, spacing } from "@/config/theme";
import { PasswordMeter } from "@/screens/CreateAccountScreen";

type Props = {
  token: string;
  resetPassword?: (token: string, password: string) => Promise<ResetOutcome>;
  onSignIn: () => void;
  onRequestNewLink: () => void;
};

/** Flow 2 "New password": the reset link opens this. Penpot has no board for it. */
export function ResetPasswordScreen({ token, resetPassword = defaultResetPassword, onSignIn, onRequestNewLink }: Props) {
  const [password, setPassword] = useState("");
  const [shownErrors, setShownErrors] = useState(false);
  const [outcome, setOutcome] = useState<ResetOutcome>();
  const [saving, setSaving] = useState(false);
  const locked = useRef(false);

  async function submit() {
    if (locked.current) return;
    setShownErrors(true);
    if (passwordRule(password)) return;
    locked.current = true;
    setSaving(true);
    setOutcome(await resetPassword(token, password));
    setSaving(false);
    locked.current = false;
  }

  if (outcome?.kind === "done") {
    return (
      <Screen maxWidth={layout.maxFormWidth} contentStyle={styles.content}>
        <ScreenTitle title="Password changed" />
        <AppText color={colors.muted}>
          Sign in with your new password. Every device that was signed in has been signed out.
        </AppText>
        <View style={styles.footer}>
          <Button label="Sign in" onPress={onSignIn} style={styles.mainButton} />
        </View>
      </Screen>
    );
  }

  if (outcome?.kind === "link-expired") {
    return (
      <Screen maxWidth={layout.maxFormWidth} contentStyle={styles.content}>
        <ScreenTitle title="Link expired" />
        <ErrorNote message={RESET_LINK_FAILED} />
        <View style={styles.footer}>
          <Button label="Send a new link" onPress={onRequestNewLink} style={styles.mainButton} />
          <Button label="Back to sign in" variant="secondary" onPress={onSignIn} />
        </View>
      </Screen>
    );
  }

  return (
    <Screen maxWidth={layout.maxFormWidth} contentStyle={styles.content}>
      <ScreenTitle title="Choose a new password" />
      <View style={styles.passwordBlock}>
        <PasswordField
          label="New password"
          placeholder={`${MIN_PASSWORD_LENGTH} or more characters`}
          textContentType="newPassword"
          value={password}
          onChangeText={setPassword}
          onSubmitEditing={submit}
          error={shownErrors ? passwordRule(password) : undefined}
        />
        <PasswordMeter password={password} />
      </View>
      {outcome?.kind === "failed" ? <ErrorNote message={outcome.message} /> : null}
      <View style={styles.footer}>
        <Button label={saving ? "Saving…" : "Save new password"} onPress={submit} disabled={saving} style={styles.mainButton} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing.lg },
  passwordBlock: { gap: spacing.sm },
  footer: { marginTop: "auto", gap: spacing.md, paddingTop: spacing.xl },
  mainButton: { minHeight: 56 }
});
