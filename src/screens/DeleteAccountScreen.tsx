import { Ionicons } from "@expo/vector-icons";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { authClient } from "@/auth/authClient";
import { clearUserSessionData } from "@/auth/sessionCleanup";
import { AppText } from "@/components/AppText";
import { Button } from "@/components/Button";
import { Card } from "@/components/Card";
import { Screen } from "@/components/Screen";
import { ScreenTitle } from "@/components/ScreenTitle";
import { TextField } from "@/components/TextField";
import { colors, spacing } from "@/config/theme";
import { EXPORT_FAILED_MESSAGE, EXPORT_SAVED_MESSAGE, useExportData } from "@/hooks/useExportData";
import { accountRepository } from "@/repositories/accountRepository";
import { canSaveFiles } from "@/services/download";
import { useAppStore } from "@/store/useAppStore";

const WHAT_GOES = [
  "Your profile, goals and units",
  "Every diary day and every food you logged",
  "Your daily totals",
  "Your weigh-ins and weekly check-ins",
  "Recipes and pots you made, and your place in a kitchen",
  "Your meal photos and AI settings, with your key",
  "Assistants you connected, and what they did. Their access stops at once",
  "Your sign-in, on every device"
];

/** The confirm step of Flow 8. No Penpot board: short, plain, and hard to hit by accident. */
export function DeleteAccountScreen({ navigation }: { navigation: { goBack: () => void } }) {
  const queryClient = useQueryClient();
  const session = authClient.useSession();
  const email = session.data?.user.email;
  const userId = useAppStore((state) => state.serverStateUserId) ?? session.data?.user.id;
  const exportData = useExportData();
  const [typed, setTyped] = useState("");
  const [isDeleting, setIsDeleting] = useState(false);
  const [error, setError] = useState<string>();
  const confirmed = confirms(typed, email);

  async function deleteAccount() {
    if (!confirmed || isDeleting) return;
    setIsDeleting(true);
    setError(undefined);
    try {
      await accountRepository.deleteAccount(typed.trim());
    } catch {
      setError("Could not delete your account. Nothing was removed. Check your connection and try again.");
      setIsDeleting(false);
      return;
    }
    if (userId) clearUserSessionData(queryClient, userId);
    // The server already ended every session; this clears the cookie on this device.
    const result = await authClient.signOut().catch(() => null);
    if (!result || result.error) authClient.$store.notify("$sessionSignal");
  }

  return (
    <Screen contentStyle={styles.screen}>
      <ScreenTitle title="Delete account" onBack={() => navigation.goBack()} />

      <Card style={styles.card}>
        <AppText weight="700">This deletes your account and everything in it:</AppText>
        {WHAT_GOES.map((line) => (
          <View key={line} style={styles.bullet}>
            <Ionicons name="close-circle-outline" size={18} color={colors.muted} />
            <AppText style={styles.flex}>{line}</AppText>
          </View>
        ))}
        <AppText weight="700" color={colors.danger}>It happens right away and cannot be undone.</AppText>
      </Card>

      {canSaveFiles ? (
        <Card style={styles.card}>
          <AppText color={colors.muted}>Want a copy first? Export your data as one JSON file.</AppText>
          <Button
            label={exportData.state.kind === "working" ? "Preparing…" : exportData.state.kind === "saved" ? EXPORT_SAVED_MESSAGE : "Export my data"}
            icon="download-outline"
            variant="secondary"
            onPress={() => void exportData.start()}
            disabled={exportData.state.kind === "working" || isDeleting}
            style={styles.inCard}
          />
          {exportData.state.kind === "failed" ? <AppText accessibilityRole="alert" color={colors.danger}>{EXPORT_FAILED_MESSAGE}</AppText> : null}
        </Card>
      ) : null}

      <TextField
        label={email ? "Type DELETE or your email to confirm" : "Type DELETE to confirm"}
        value={typed}
        onChangeText={setTyped}
        autoCapitalize="none"
        autoCorrect={false}
        placeholder="DELETE"
        editable={!isDeleting}
      />

      {error ? <AppText accessibilityRole="alert" color={colors.danger}>{error}</AppText> : null}
      <Button
        label={isDeleting ? "Deleting…" : "Delete my account"}
        icon="trash-outline"
        variant="danger"
        onPress={() => void deleteAccount()}
        disabled={!confirmed || isDeleting}
        style={styles.main}
      />
      <Button label="Keep my account" variant="secondary" onPress={() => navigation.goBack()} disabled={isDeleting} />
    </Screen>
  );
}

/** Same rule as the server: the exact word DELETE, or the account's email in any case. */
function confirms(typed: string, email: string | undefined): boolean {
  const value = typed.trim();
  if (value === "DELETE") return true;
  return Boolean(email) && value.toLowerCase() === email?.trim().toLowerCase();
}

const styles = StyleSheet.create({
  screen: { gap: spacing.lg },
  card: { gap: spacing.md },
  bullet: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  flex: { flex: 1 },
  inCard: { minHeight: 44 },
  main: { minHeight: 56 }
});
