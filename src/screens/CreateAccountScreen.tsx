import { useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import {
  CONNECTION_ERROR,
  createAccount as defaultCreateAccount,
  looksLikeEmail,
  MIN_PASSWORD_LENGTH,
  passwordRule,
  SignUpInput,
  SignUpOutcome
} from "@/auth/accountActions";
import { googleFailureMessage, GoogleSignInResult, signInWithGoogle } from "@/auth/googleSignIn";
import { SignInMethods } from "@/auth/signInMethods";
import { AppText } from "@/components/AppText";
import { Button } from "@/components/Button";
import { Card } from "@/components/Card";
import { ErrorNote } from "@/components/ErrorNote";
import { GradientFill } from "@/components/GradientFill";
import { PasswordField } from "@/components/PasswordField";
import { Screen } from "@/components/Screen";
import { ScreenTitle } from "@/components/ScreenTitle";
import { TextField } from "@/components/TextField";
import { TextLink } from "@/components/TextLink";
import { colors, gradients, layout, radius, spacing } from "@/config/theme";

type Props = {
  /** Undefined while it loads or when the server cannot be reached. */
  methods?: SignInMethods;
  /** Filled when the person comes back to fix a mistyped address. */
  initialEmail?: string;
  createAccount?: (input: SignUpInput) => Promise<SignUpOutcome>;
  googleSignIn?: () => Promise<GoogleSignInResult>;
  onBack: () => void;
  onSignIn: () => void;
  onCheckEmail: (email: string) => void;
};

/** F1.2: Google, or a name, an email and a password. */
export function CreateAccountScreen({
  methods,
  initialEmail = "",
  createAccount = defaultCreateAccount,
  googleSignIn = signInWithGoogle,
  onBack,
  onSignIn,
  onCheckEmail
}: Props) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState("");
  const [shownErrors, setShownErrors] = useState(false);
  const [error, setError] = useState<string>();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const locked = useRef(false);

  const open = methods?.signUp === "open";
  const google = methods?.google === true;
  const nameError = shownErrors && !name.trim() ? "Enter your name." : undefined;
  const emailError = shownErrors && !looksLikeEmail(email) ? "Enter a full email address, like you@example.com." : undefined;
  const passwordError = shownErrors ? passwordRule(password) : undefined;

  async function submit() {
    if (locked.current) return;
    setShownErrors(true);
    if (!name.trim() || !looksLikeEmail(email) || passwordRule(password)) return;

    locked.current = true;
    setIsSubmitting(true);
    setError(undefined);
    const outcome = await createAccount({ name: name.trim(), email: email.trim(), password });
    locked.current = false;
    setIsSubmitting(false);

    // "signed-in" needs nothing here: the session arrives and the app moves on to onboarding.
    if (outcome.kind === "check-email") onCheckEmail(email.trim());
    if (outcome.kind === "failed") setError(outcome.message);
  }

  async function submitGoogle() {
    if (locked.current) return;
    locked.current = true;
    setIsSubmitting(true);
    setError(undefined);
    try {
      const result = await googleSignIn();
      if (!result.error) return;
      setError(googleFailureMessage(result));
    } catch {
      setError(CONNECTION_ERROR);
    }
    locked.current = false;
    setIsSubmitting(false);
  }

  const subtitle = google && open
    ? "Use Google, or an email and a password."
    : google
      ? "Use your Google account."
      : "Use your email and a password.";

  return (
    <Screen maxWidth={layout.maxFormWidth} contentStyle={styles.content}>
      <ScreenTitle title="Create your account" subtitle={methods ? subtitle : undefined} onBack={onBack} />

      {google ? (
        <Button label="Continue with Google" icon="logo-google" variant="secondary" onPress={submitGoogle} disabled={isSubmitting} />
      ) : null}

      {methods && !open ? (
        <Card>
          <AppText weight="600">This server is private.</AppText>
          <AppText variant="small" color={colors.muted}>
            {google
              ? "Google works only for addresses the person who runs it has added. Ask them for an account."
              : "Ask the person who runs it for an account."}
          </AppText>
        </Card>
      ) : null}

      {google && open ? <Divider /> : null}

      {!methods ? (
        <ErrorNote message={CONNECTION_ERROR} />
      ) : open ? (
        <View style={styles.form}>
          <TextField label="Name" placeholder="Your name" textContentType="name" autoComplete="name" value={name} onChangeText={setName} error={nameError} />
          <TextField
            label="Email"
            placeholder="you@example.com"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            textContentType="emailAddress"
            value={email}
            onChangeText={setEmail}
            error={emailError}
          />
          <View style={styles.passwordBlock}>
            <PasswordField
              label="Password"
              placeholder={`${MIN_PASSWORD_LENGTH} or more characters`}
              textContentType="newPassword"
              value={password}
              onChangeText={setPassword}
              onSubmitEditing={submit}
              error={passwordError}
            />
            <PasswordMeter password={password} />
          </View>
        </View>
      ) : null}

      {error ? <ErrorNote message={error} /> : null}

      <View style={styles.footer}>
        {open ? (
          <Button
            label={isSubmitting ? "Creating account…" : "Create account"}
            onPress={submit}
            disabled={isSubmitting}
            style={styles.mainButton}
          />
        ) : null}
        <TextLink label="Already have an account? Sign in" onPress={onSignIn} />
      </View>
    </Screen>
  );
}

function Divider() {
  return (
    <View style={styles.divider}>
      <View style={styles.line} />
      <AppText variant="small" color={colors.muted}>or</AppText>
      <View style={styles.line} />
    </View>
  );
}

/** Fills as the password grows toward the 12-character rule, the only rule there is. */
export function PasswordMeter({ password }: { password: string }) {
  const progress = Math.min(password.length / MIN_PASSWORD_LENGTH, 1);
  const strong = password.length >= MIN_PASSWORD_LENGTH;
  return (
    <View style={styles.meter}>
      <View style={styles.track}>
        <View style={[styles.fill, { width: `${Math.round(progress * 100)}%` }]}>
          <GradientFill gradient={strong ? sage : gradients.action} fill />
        </View>
      </View>
      <AppText variant="tiny" color={colors.muted}>
        {strong
          ? `Strong. ${MIN_PASSWORD_LENGTH}+ characters is all we ask.`
          : `${MIN_PASSWORD_LENGTH - password.length} more characters. ${MIN_PASSWORD_LENGTH}+ is all we ask.`}
      </AppText>
    </View>
  );
}

const sage = { colors: [colors.accent, "#8FAA78"], start: { x: 0, y: 0 }, end: { x: 1, y: 0 } } as const;

const styles = StyleSheet.create({
  content: { gap: spacing.lg },
  form: { gap: spacing.lg },
  passwordBlock: { gap: spacing.sm },
  divider: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  line: { flex: 1, height: 1, backgroundColor: colors.border },
  meter: { gap: spacing.xs },
  track: { height: 6, borderRadius: radius.pill, backgroundColor: colors.track, overflow: "hidden" },
  fill: { height: 6, borderRadius: radius.pill, overflow: "hidden" },
  footer: { marginTop: "auto", gap: spacing.md, paddingTop: spacing.lg },
  mainButton: { minHeight: 56 }
});
