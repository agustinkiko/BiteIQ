import { Ionicons } from "@expo/vector-icons";
import { useState } from "react";
import { Platform, StyleSheet, View } from "react-native";

import { AppText } from "@/components/AppText";
import { BackButton } from "@/components/BackButton";
import { Button } from "@/components/Button";
import { Card } from "@/components/Card";
import { ErrorNote } from "@/components/ErrorNote";
import { GradientFill } from "@/components/GradientFill";
import { Screen } from "@/components/Screen";
import { TextField } from "@/components/TextField";
import { Wordmark } from "@/components/Wordmark";
import {
  checkServer as defaultCheckServer,
  parseServerAddress,
  saveServerForNextStart,
  ServerCheck,
  serverOrigin
} from "@/config/serverAddress";
import { colors, gradients, layout, radius, spacing } from "@/config/theme";

type Props = {
  platform?: "web" | "native";
  /** The server this app talks to now. */
  currentOrigin?: string;
  checkServer?: (origin: string) => Promise<ServerCheck>;
  saveServer?: (origin: string) => Promise<void>;
  /** Web: leaves this page for the other server's own page. */
  openSite?: (origin: string) => void;
  onBack: () => void;
};

/**
 * M1. Only "On my own server" works. On the web, a page signs in only to the
 * server that served it, so this page shows its own address and sends the
 * person to their server's page. The native app checks the server and uses
 * it from its next start; it sends no cookie there until the person signs in.
 */
export function ServerScreen({
  platform = Platform.OS === "web" ? "web" : "native",
  currentOrigin = serverOrigin(),
  checkServer = defaultCheckServer,
  saveServer = saveServerForNextStart,
  openSite = (origin) => window.location.assign(origin),
  onBack
}: Props) {
  const [address, setAddress] = useState("");
  const [error, setError] = useState<string>();
  const [checking, setChecking] = useState(false);
  const [connected, setConnected] = useState<string>();
  const web = platform === "web";
  const currentHost = new URL(currentOrigin).host;

  async function connect() {
    if (checking) return;
    const parsed = parseServerAddress(address);
    if (!parsed.ok) {
      setError(parsed.message);
      return;
    }
    if (parsed.origin === currentOrigin) {
      setError(`You are already using ${currentHost}.`);
      return;
    }
    setError(undefined);
    if (web) {
      openSite(parsed.origin);
      return;
    }
    setChecking(true);
    const check = await checkServer(parsed.origin);
    if (check.ok) {
      try {
        await saveServer(parsed.origin);
        setConnected(new URL(parsed.origin).host);
      } catch {
        setError("Could not save the address on this phone. Try again.");
      }
    } else {
      setError(check.message);
    }
    setChecking(false);
  }

  return (
    <Screen maxWidth={layout.maxFormWidth} contentStyle={styles.content}>
      <BackButton onPress={onBack} />
      <Wordmark tone="onCream" />
      <AppText variant="title" accessibilityRole="header">Where should your diary live?</AppText>

      <Option icon="phone-portrait-outline" title="On this phone" body="No account, no server. Bring your own AI key for photos." tag="Later" />
      <Option
        selected
        icon="server-outline"
        title="On my own server"
        body="Sync, households, MCP and your own AI model."
        tag="Free · open source"
      />
      <Option icon="cloud-outline" title="OpenBowl hosted" body="We run it for you. Photo AI included. Leave any time." tag="Later" />

      {connected ? (
        <Card style={styles.note}>
          <AppText weight="600">Connected to {connected}</AppText>
          <AppText variant="small" color={colors.muted}>
            Close OpenBowl and open it again, then sign in there. Your account on {currentHost} stays as it is.
          </AppText>
        </Card>
      ) : (
        <>
          <Card style={styles.note}>
            <AppText variant="small" color={colors.muted}>
              {web
                ? `This page is the OpenBowl server at ${currentHost}. Each server has its own web address, so to use yours, open its address.`
                : `This app uses the OpenBowl server at ${currentHost}. We check your server before switching.`}
            </AppText>
          </Card>
          <View>
            <TextField
              label="Your server's address"
              placeholder="diary.example.com"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              textContentType="URL"
              value={address}
              onChangeText={setAddress}
              onSubmitEditing={connect}
            />
          </View>
          {error ? <ErrorNote message={error} /> : null}
          <View style={styles.footer}>
            <Button
              label={checking ? "Checking the server…" : web ? "Go to my server" : "Connect to my server"}
              onPress={connect}
              disabled={checking}
              style={styles.mainButton}
            />
            <AppText variant="small" color={colors.muted} style={styles.centered}>
              Export your data to one file at any time.
            </AppText>
          </View>
        </>
      )}
    </Screen>
  );
}

type OptionProps = {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  body: string;
  tag: string;
  selected?: boolean;
};

/** A choice card. Only the selected one works; the others are greyed with "Later". */
function Option({ icon, title, body, tag, selected = false }: OptionProps) {
  return (
    <View
      accessibilityState={{ disabled: !selected, selected }}
      accessibilityLabel={`${title}. ${body} ${tag}.`}
      style={[styles.option, selected ? styles.optionSelected : styles.optionLater]}
    >
      <GradientFill gradient={gradients.surface} fill />
      <View style={[styles.iconCircle, selected ? null : styles.iconLater]}>
        {selected ? <GradientFill gradient={gradients.action} fill /> : null}
        <Ionicons name={icon} size={22} color={selected ? colors.onPrimary : colors.muted} />
      </View>
      <View style={styles.optionCopy}>
        <AppText weight="700" color={selected ? colors.ink : colors.muted}>{title}</AppText>
        <AppText variant="small" color={colors.muted}>{body}</AppText>
        <View style={[styles.tag, selected ? styles.tagFree : styles.tagLater]}>
          <AppText variant="tiny" weight="600" color={selected ? colors.successDeep : colors.muted}>{tag}</AppText>
        </View>
      </View>
      {selected ? (
        <View style={styles.check}>
          <GradientFill gradient={gradients.action} fill />
          <Ionicons name="checkmark" size={14} color={colors.onPrimary} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  centered: {
    textAlign: "center"
  },
  content: { gap: spacing.lg },
  option: {
    flexDirection: "row",
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radius.card,
    borderWidth: 1,
    overflow: "hidden"
  },
  optionSelected: { borderColor: colors.primary, borderWidth: 2 },
  optionLater: { borderColor: colors.border, opacity: 0.7 },
  iconCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center"
  },
  iconLater: { backgroundColor: colors.surfaceRaised },
  optionCopy: { flex: 1, gap: spacing.xs },
  tag: { alignSelf: "flex-start", paddingHorizontal: spacing.sm, paddingVertical: 2, borderRadius: radius.badge, marginTop: spacing.xs },
  tagFree: { backgroundColor: colors.successSoft },
  tagLater: { backgroundColor: colors.surfaceRaised },
  check: {
    width: 22,
    height: 22,
    borderRadius: 11,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center"
  },
  note: { gap: spacing.xs },
  footer: { marginTop: "auto", gap: spacing.md, paddingTop: spacing.lg },
  mainButton: { minHeight: 56 }
});
