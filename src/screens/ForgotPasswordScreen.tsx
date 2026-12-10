import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { CONNECTION_ERROR, looksLikeEmail, requestPasswordReset, SendOutcome } from "@/auth/accountActions";
import { SignInMethods } from "@/auth/signInMethods";
import { AppText } from "@/components/AppText";
import { Button } from "@/components/Button";
import { Card } from "@/components/Card";
import { ErrorNote } from "@/components/ErrorNote";
import { Screen } from "@/components/Screen";
import { ScreenTitle } from "@/components/ScreenTitle";
import { TextField } from "@/components/TextField";
import { colors, layout, spacing } from "@/config/theme";

export const NO_EMAIL_ON_SERVER =
  "This server cannot send email, so it cannot send a reset link. Ask the person who runs it to reset your password.";

type Props = {
  /** Undefined while it loads or when the server cannot be reached. */
  methods?: SignInMethods;
  /** Why the person is here again, e.g. an expired reset link. */
  initialMessage?: string;
  requestReset?: (email: string) => Promise<SendOutcome>;
  onBack: () => void;
};

/** Flow 2 "Forgot password" and its "Check your email" step. Penpot has no board for them. */
export function ForgotPasswordScreen({ methods, initialMessage, requestReset = requestPasswordReset, onBack }: Props) {
  const [email, setEmail] = useState("");
  const [sentTo, setSentTo] = useState<string>();
  const [error, setError] = useState<string | undefined>(initialMessage);
  const [sending, setSending] = useState(false);

  async function submit() {
    if (sending) return;
    if (!looksLikeEmail(email)) {
      setError("Enter a full email address, like you@example.com.");
      return;
    }
    setSending(true);
    setError(undefined);
    const outcome = await requestReset(email.trim());
    setSending(false);
    if (outcome.ok) setSentTo(email.trim());
    else setError(outcome.message);
  }

  if (sentTo) {
    return (
      <Screen maxWidth={layout.maxFormWidth} contentStyle={styles.content}>
        <ScreenTitle title="Check your email" onBack={onBack} />
        <AppText color={colors.muted}>
          If an account uses {sentTo}, we sent it a link to choose a new password. The link works for 1 hour.
        </AppText>
        <Card style={styles.tip}>
          <AppText weight="600">Nothing after a minute?</AppText>
          <AppText variant="small" color={colors.muted}>Check spam, or go back and send it again.</AppText>
        </Card>
        <View style={styles.footer}>
          <Button label="Back to sign in" onPress={onBack} style={styles.mainButton} />
        </View>
      </Screen>
    );
  }

  return (
    <Screen maxWidth={layout.maxFormWidth} contentStyle={styles.content}>
      <ScreenTitle title="Forgot password?" onBack={onBack} />
      {!methods ? (
        <ErrorNote message={CONNECTION_ERROR} />
      ) : methods.email ? (
        <>
          <AppText color={colors.muted}>Type the email you sign in with. We will send a link to choose a new password.</AppText>
          <TextField
            label="Email"
            placeholder="you@example.com"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            textContentType="username"
            value={email}
            onChangeText={setEmail}
            onSubmitEditing={submit}
          />
          {error ? <ErrorNote message={error} /> : null}
          <View style={styles.footer}>
            <Button label={sending ? "Sending…" : "Send reset link"} onPress={submit} disabled={sending} style={styles.mainButton} />
          </View>
        </>
      ) : (
        <>
          <Card style={styles.tip}>
            <AppText weight="600">No reset email here</AppText>
            <AppText variant="small" color={colors.muted}>{NO_EMAIL_ON_SERVER}</AppText>
          </Card>
          <View style={styles.footer}>
            <Button label="Back to sign in" onPress={onBack} style={styles.mainButton} />
          </View>
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing.lg },
  tip: { gap: spacing.xs },
  footer: { marginTop: "auto", gap: spacing.md, paddingTop: spacing.xl },
  mainButton: { minHeight: 56 }
});
