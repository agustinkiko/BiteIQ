import { Ionicons } from "@expo/vector-icons";
import { useEffect, useState } from "react";
import { Linking, Platform, StyleSheet, View } from "react-native";

import { refreshSession as defaultRefreshSession, resendVerification, SendOutcome } from "@/auth/accountActions";
import { AppText } from "@/components/AppText";
import { BackButton } from "@/components/BackButton";
import { Button } from "@/components/Button";
import { Card } from "@/components/Card";
import { ErrorNote } from "@/components/ErrorNote";
import { GradientFill } from "@/components/GradientFill";
import { Screen } from "@/components/Screen";
import { TextLink } from "@/components/TextLink";
import { colors, gradients, layout, spacing } from "@/config/theme";

export const RESEND_COOLDOWN_SECONDS = 60;

type Props = {
  email: string;
  /** Sign-in found the address unconfirmed and the server sent a new link. */
  resent?: boolean;
  resend?: (email: string) => Promise<SendOutcome>;
  refreshSession?: () => void;
  openUrl?: (url: string) => Promise<unknown>;
  onBack: () => void;
  onChangeAddress: () => void;
};

/**
 * F1.3. The link signs the person in where it opens. On the web that is
 * often another tab, so this tab asks for the session again when it is
 * looked at.
 */
export function CheckEmailScreen({
  email,
  resent = false,
  resend = resendVerification,
  refreshSession = defaultRefreshSession,
  openUrl = (url) => Linking.openURL(url),
  onBack,
  onChangeAddress
}: Props) {
  const [secondsLeft, setSecondsLeft] = useState(RESEND_COOLDOWN_SECONDS);
  const [notice, setNotice] = useState<string | undefined>(resent ? "Your email is not confirmed yet. We sent a new link." : undefined);
  const [error, setError] = useState<string>();
  const [sending, setSending] = useState(false);
  const inbox = webmailFor(email);

  useEffect(() => {
    if (secondsLeft <= 0) return;
    const timer = setTimeout(() => setSecondsLeft((value) => value - 1), 1000);
    return () => clearTimeout(timer);
  }, [secondsLeft]);

  useEffect(() => {
    if (Platform.OS !== "web" || typeof document === "undefined") return;
    const onVisible = () => {
      if (document.visibilityState === "visible") refreshSession();
    };
    window.addEventListener("focus", refreshSession);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("focus", refreshSession);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refreshSession]);

  async function sendAgain() {
    if (sending || secondsLeft > 0) return;
    setSending(true);
    setError(undefined);
    setNotice(undefined);
    const outcome = await resend(email);
    setSending(false);
    if (outcome.ok) {
      setNotice("We sent a new link. Check your inbox again.");
      setSecondsLeft(RESEND_COOLDOWN_SECONDS);
    } else {
      setError(outcome.message);
    }
  }

  return (
    <Screen maxWidth={layout.maxFormWidth} contentStyle={styles.content}>
      <BackButton onPress={onBack} />
      <View style={styles.hero}>
        <View style={styles.badge}>
          <GradientFill gradient={gradients.sunset} fill />
          <Ionicons name="mail-outline" size={40} color={colors.onPrimary} />
        </View>
        <AppText variant="title" accessibilityRole="header" style={styles.centered}>
          Check your email
        </AppText>
        <AppText color={colors.muted} style={styles.centered}>
          We sent a link to {email}. Tap it to confirm, then you&apos;ll land right back here.
        </AppText>
      </View>

      <Card style={styles.tip}>
        <AppText weight="600">Nothing after a minute?</AppText>
        <AppText variant="small" color={colors.muted}>
          Check spam, or resend. The link works for 24 hours.
        </AppText>
      </Card>

      {notice ? <AppText variant="small" color={colors.successDeep} style={styles.centered}>{notice}</AppText> : null}
      {error ? <ErrorNote message={error} /> : null}

      <View style={styles.footer}>
        {inbox ? <Button label={`Open ${inbox.name}`} onPress={() => void openUrl(inbox.url)} style={styles.mainButton} /> : null}
        <Button
          label={secondsLeft > 0 ? `Resend link in ${formatCountdown(secondsLeft)}` : sending ? "Sending…" : "Resend link"}
          variant="secondary"
          onPress={sendAgain}
          disabled={secondsLeft > 0 || sending}
        />
        <TextLink label="Wrong address? Change it" onPress={onChangeAddress} />
      </View>
    </Screen>
  );
}

export function formatCountdown(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/**
 * The board's "Open email app". A web page cannot open a mail app, and a
 * mailto: link writes a new email, so this opens the inbox of a known mail
 * service and hides the button for any other address.
 */
export function webmailFor(email: string): { name: string; url: string } | undefined {
  const domain = email.trim().toLowerCase().split("@")[1] ?? "";
  if (domain === "gmail.com" || domain === "googlemail.com") return { name: "Gmail", url: "https://mail.google.com/" };
  if (["outlook.com", "hotmail.com", "live.com", "msn.com"].includes(domain)) return { name: "Outlook", url: "https://outlook.live.com/mail/" };
  if (["yahoo.com", "ymail.com"].includes(domain)) return { name: "Yahoo Mail", url: "https://mail.yahoo.com/" };
  if (["icloud.com", "me.com", "mac.com"].includes(domain)) return { name: "iCloud Mail", url: "https://www.icloud.com/mail/" };
  if (["proton.me", "protonmail.com", "pm.me"].includes(domain)) return { name: "Proton Mail", url: "https://mail.proton.me/" };
  return undefined;
}

const styles = StyleSheet.create({
  content: { gap: spacing.lg },
  hero: { alignItems: "center", gap: spacing.md, paddingTop: spacing.xl },
  badge: {
    width: 96,
    height: 96,
    borderRadius: 48,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: spacing.sm
  },
  centered: { textAlign: "center" },
  tip: { gap: spacing.xs },
  footer: { marginTop: "auto", gap: spacing.md, paddingTop: spacing.xl },
  mainButton: { minHeight: 56 }
});
