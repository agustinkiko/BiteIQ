import { useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { CONNECTION_ERROR, PRIVATE_SERVER } from "@/auth/accountActions";
import { authClient } from "@/auth/authClient";
import { googleFailureMessage, GoogleSignInResult, signInWithGoogle } from "@/auth/googleSignIn";
import { canCreateAccount, SignInMethods } from "@/auth/signInMethods";
import { AppText } from "@/components/AppText";
import { Button } from "@/components/Button";
import { Card } from "@/components/Card";
import { ErrorNote } from "@/components/ErrorNote";
import { GradientFill } from "@/components/GradientFill";
import { Reveal } from "@/components/motion";
import { PasswordField } from "@/components/PasswordField";
import { Screen } from "@/components/Screen";
import { TextField } from "@/components/TextField";
import { TextLink } from "@/components/TextLink";
import { Wordmark } from "@/components/Wordmark";
import { colors, gradients, layout, spacing } from "@/config/theme";

type SignInResult = { error?: unknown | null };
type SignIn = (credentials: { email: string; password: string }) => Promise<SignInResult>;

type Props = {
  /** What the server offers. Undefined while it loads or when it cannot be reached. */
  methods?: SignInMethods;
  /** A reason carried back from Google or an email link. */
  initialMessage?: string;
  signIn?: SignIn;
  googleSignIn?: () => Promise<GoogleSignInResult>;
  onForgotPassword: () => void;
  onCreateAccount: () => void;
  onChangeServer: () => void;
  /** The password was right, but the address is not confirmed yet. The server sent a new link. */
  onConfirmEmail: (email: string) => void;
};

const INVALID_CREDENTIALS = "Email or password is incorrect.";

function errorOf(result: SignInResult): { status?: unknown; code?: unknown } {
  return result.error && typeof result.error === "object" ? result.error : {};
}

function loginError(error: { status?: unknown }): string {
  if (error.status === 401) return INVALID_CREDENTIALS;
  if (error.status === 429) return "Too many sign-in attempts. Please wait a minute and try again.";
  return CONNECTION_ERROR;
}

/** C1: sign in with email and password or Google, with the ways out to recovery, sign-up and another server. */
export function LoginScreen({
  methods,
  initialMessage,
  signIn = (credentials) => authClient.signIn.email(credentials),
  googleSignIn = signInWithGoogle,
  onForgotPassword,
  onCreateAccount,
  onChangeServer,
  onConfirmEmail
}: Props) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | undefined>(initialMessage);
  const submissionLocked = useRef(false);

  async function submitGoogle() {
    if (submissionLocked.current) return;

    submissionLocked.current = true;
    setIsSubmitting(true);
    setError(undefined);

    // On success the browser is already leaving for Google. The lock stays
    // on, because a second start would replace the state cookie of the first.
    try {
      const result = await googleSignIn();
      if (!result.error) return;
      setError(googleFailureMessage(result));
    } catch {
      setError(CONNECTION_ERROR);
    }
    submissionLocked.current = false;
    setIsSubmitting(false);
  }

  async function submit() {
    if (submissionLocked.current || !email.trim() || !password) return;

    submissionLocked.current = true;
    setIsSubmitting(true);
    setError(undefined);

    try {
      const result = await signIn({ email: email.trim(), password });
      const failure = errorOf(result);
      if (result.error && failure.status === 403 && failure.code === "EMAIL_NOT_VERIFIED") {
        onConfirmEmail(email.trim());
      } else if (result.error) {
        setError(loginError(failure));
      }
    } catch {
      setError(CONNECTION_ERROR);
    } finally {
      submissionLocked.current = false;
      setIsSubmitting(false);
    }
  }

  return (
    <Screen contentStyle={styles.content} maxWidth={layout.maxFormWidth} backdrop={<WelcomeBackdrop />}>
      <Reveal index={0} style={styles.hero}>
        <Wordmark />
        <View style={styles.heading}>
          <AppText variant="display" color={colors.onPrimary}>Welcome back.</AppText>
          <AppText color={colors.onSunsetMuted}>Your kitchen kept your seat warm.</AppText>
        </View>
      </Reveal>

      <Reveal index={1}>
        <Card style={styles.form}>
          <View>
            <TextField
              label="Email"
              placeholder="you@example.com"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              textContentType="username"
              value={email}
              onChangeText={setEmail}
            />
          </View>
          <View style={styles.passwordBlock}>
            <PasswordField
              label="Password"
              placeholder="Password"
              textContentType="password"
              returnKeyType="go"
              onSubmitEditing={submit}
              value={password}
              onChangeText={setPassword}
            />
            <TextLink label="Forgot password?" onPress={onForgotPassword} style={styles.forgot} />
          </View>
          {error ? <ErrorNote message={error} /> : null}
          <Button
            label={isSubmitting ? "Signing in…" : "Sign in"}
            onPress={submit}
            disabled={isSubmitting || !email.trim() || !password}
            style={styles.mainButton}
          />
        </Card>
      </Reveal>

      <Reveal index={2} style={styles.below}>
        {methods?.google ? (
          <Button
            label="Continue with Google"
            icon="logo-google"
            variant="secondary"
            onPress={submitGoogle}
            disabled={isSubmitting}
          />
        ) : null}
        {!methods || canCreateAccount(methods) ? (
          <TextLink label="New here? Create an account" onPress={onCreateAccount} />
        ) : (
          <AppText variant="small" color={colors.muted} style={styles.centered}>
            {PRIVATE_SERVER}
          </AppText>
        )}
        <View style={styles.divider} />
        <View style={styles.server}>
          <AppText variant="small" color={colors.muted}>Running your own OpenBowl server?</AppText>
          <TextLink label="Change server" onPress={onChangeServer} />
        </View>
      </Reveal>
    </Screen>
  );
}

/** The welcome gradient behind the top of the page; the form card overlaps its lower edge. */
function WelcomeBackdrop() {
  return (
    <View pointerEvents="none" style={styles.backdrop}>
      <GradientFill gradient={gradients.welcome} fill />
    </View>
  );
}

const styles = StyleSheet.create({
  content: {
    gap: spacing.xl,
    paddingTop: spacing.xxl + spacing.xl
  },
  backdrop: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    height: 400
  },
  hero: {
    gap: spacing.xl,
    paddingHorizontal: spacing.sm
  },
  heading: {
    gap: spacing.xs
  },
  form: {
    gap: spacing.lg,
    padding: spacing.lg + 4
  },
  passwordBlock: {
    gap: spacing.xs
  },
  forgot: {
    alignSelf: "flex-end"
  },
  mainButton: {
    minHeight: 56
  },
  below: {
    gap: spacing.md
  },
  centered: {
    textAlign: "center"
  },
  divider: {
    height: 1,
    marginHorizontal: spacing.xl,
    backgroundColor: colors.border
  },
  server: {
    alignItems: "center"
  }
});
