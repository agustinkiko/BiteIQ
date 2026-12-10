import { Ionicons } from "@expo/vector-icons";
import { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";

import { AppText } from "@/components/AppText";
import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { Card } from "@/components/Card";
import { Screen } from "@/components/Screen";
import { ScreenTitle } from "@/components/ScreenTitle";
import { colors, radius, spacing } from "@/config/theme";
import { householdKeys, refreshHousehold, useHousehold } from "@/hooks/useHousehold";
import { InvitePreview, householdRepository } from "@/repositories/householdRepository";
import { useInviteStore } from "@/services/inviteLink";
import { RootStackParamList } from "@/types/navigation";

type Props = NativeStackScreenProps<RootStackParamList, "JoinKitchen">;

/** Opened from an invite link: who invited you, and a Join button. */
export function JoinKitchenScreen({ navigation, route }: Props) {
  const queryClient = useQueryClient();
  const pendingToken = useInviteStore((state) => state.token);
  const setPendingToken = useInviteStore((state) => state.setToken);
  const token = route.params?.token ?? pendingToken;
  const { household, userId } = useHousehold();
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState<string>();

  const preview = useQuery<InvitePreview>({
    queryKey: [...householdKeys.root(userId), "invite", token ?? "none"],
    enabled: Boolean(userId && token),
    retry: false,
    queryFn: () => householdRepository.previewInvite(token!)
  });

  function close() {
    setPendingToken(undefined);
    if (navigation.canGoBack()) navigation.goBack();
    else navigation.navigate("MainTabs");
  }

  async function join() {
    if (!token || joining) return;
    setJoining(true);
    setError(undefined);
    try {
      const joined = await householdRepository.join(token);
      queryClient.setQueryData(householdKeys.kitchen(userId), joined);
      void refreshHousehold(queryClient, userId);
      setPendingToken(undefined);
      navigation.navigate("Household");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "That did not work. Try again.");
    } finally {
      setJoining(false);
    }
  }

  const invite = preview.data;
  return (
    <Screen contentStyle={styles.screen}>
      <ScreenTitle title="Join a kitchen" onBack={close} />

      {!token ? (
        <AppText color={colors.muted}>This invite link is not complete. Ask for a new one.</AppText>
      ) : preview.isLoading ? (
        <View style={styles.centered}>
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : preview.isError || !invite ? (
        <Card style={styles.card}>
          <AppText weight="700">This invite doesn't work</AppText>
          <AppText variant="small" color={colors.muted}>
            {preview.error instanceof Error ? preview.error.message : "Ask for a new link."}
          </AppText>
          <Button label="Close" variant="secondary" onPress={close} />
        </Card>
      ) : (
        <>
          <Card style={styles.card}>
            <View style={styles.row}>
              <Avatar name={invite.inviterName} size={48} />
              <View style={styles.flex}>
                <AppText variant="h2">{invite.inviterName} invited you</AppText>
                <AppText variant="small" color={colors.muted}>
                  {invite.kitchenName} · {invite.memberCount} {invite.memberCount === 1 ? "person" : "people"} · {invite.recipeCount} shared {invite.recipeCount === 1 ? "recipe" : "recipes"}
                </AppText>
              </View>
            </View>
          </Card>

          <View style={styles.private}>
            <Ionicons name="lock-closed-outline" size={18} color={colors.successDeep} />
            <View style={styles.flex}>
              <AppText weight="700" color={colors.successDeep}>Your diary stays yours</AppText>
              <AppText variant="small">Kitchens share recipes and pots. Never your diary, goals or weight.</AppText>
            </View>
          </View>

          {household ? (
            <AppText color={colors.muted}>
              You are in {household.name} now. Leave it on the Household page before you join another kitchen.
            </AppText>
          ) : null}
          {error ? <AppText accessibilityRole="alert" color={colors.danger}>{error}</AppText> : null}
          <Button
            label={joining ? "Joining…" : `Join ${invite.inviterName}'s kitchen`}
            disabled={joining || Boolean(household)}
            onPress={() => void join()}
          />
          <Button label="Not now" variant="secondary" disabled={joining} onPress={close} />
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: { gap: spacing.lg },
  centered: { alignItems: "center", padding: spacing.xl },
  card: { gap: spacing.md },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  flex: { flex: 1, minWidth: 0, gap: 2 },
  private: { flexDirection: "row", gap: spacing.md, padding: spacing.lg, borderRadius: radius.card, backgroundColor: colors.successSoft }
});
