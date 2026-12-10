import { Ionicons } from "@expo/vector-icons";
import { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { ActivityIndicator, Platform, Pressable, Share, StyleSheet, TextInput, View } from "react-native";

import { AppText } from "@/components/AppText";
import { Avatar, AvatarStack } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { Card } from "@/components/Card";
import { GradientFill } from "@/components/GradientFill";
import { Overline } from "@/components/Overline";
import { Screen } from "@/components/Screen";
import { ScreenTitle } from "@/components/ScreenTitle";
import { noBrowserOutline } from "@/components/TextField";
import { colors, fonts, gradients, radius, spacing } from "@/config/theme";
import { householdKeys, refreshHousehold, useHousehold, usePots } from "@/hooks/useHousehold";
import { createClientId } from "@/repositories/diaryRepository";
import { Household, KitchenMember, Pot, householdRepository } from "@/repositories/householdRepository";
import { inviteLinkFor, parseInviteToken } from "@/services/inviteLink";
import { RootStackParamList } from "@/types/navigation";

type Props = NativeStackScreenProps<RootStackParamList, "Household">;

/** Household (Penpot H1): who is in the kitchen, what it shares, and invites. */
export function HouseholdScreen({ navigation }: Props) {
  const queryClient = useQueryClient();
  const { household, isLoading, isError, refetch, userId } = useHousehold();
  const pots = usePots(Boolean(household));
  const potList: Pot[] = pots.data ?? [];
  const cooking = potList.filter((pot) => pot.open);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [invite, setInvite] = useState<{ link: string; copied: boolean }>();
  const [confirm, setConfirm] = useState<{ kind: "leave" } | { kind: "remove"; member: KitchenMember }>();
  const [pasted, setPasted] = useState("");
  // A failed create keeps its id, so a retry cannot make a second kitchen or invite.
  const ids = useRef({ kitchen: createClientId(), invite: createClientId() });

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await action();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "That did not work. Try again.");
    } finally {
      setBusy(false);
    }
  }

  function setKitchen(next: Household | null) {
    queryClient.setQueryData(householdKeys.kitchen(userId), next);
    void refreshHousehold(queryClient, userId);
  }

  const startKitchen = () =>
    run(async () => {
      setKitchen(await householdRepository.create(ids.current.kitchen));
      ids.current.kitchen = createClientId();
    });

  const makeInvite = () =>
    run(async () => {
      const created = await householdRepository.createInvite(ids.current.invite);
      ids.current.invite = createClientId();
      const link = inviteLinkFor(created.token);
      setInvite({ link, copied: await copyText(link) });
    });

  const leave = () =>
    run(async () => {
      await householdRepository.leave();
      setConfirm(undefined);
      setInvite(undefined);
      setKitchen(null);
    });

  const remove = (member: KitchenMember) =>
    run(async () => {
      setKitchen(await householdRepository.removeMember(member.userId));
      setConfirm(undefined);
    });

  function joinPasted() {
    const token = parseInviteToken(pasted);
    if (!token) {
      setError("That is not an invite link. Paste the whole link you were sent.");
      return;
    }
    navigation.navigate("JoinKitchen", { token });
  }

  if (isLoading) {
    return (
      <Screen contentStyle={styles.screen}>
        <ScreenTitle title="Household" onBack={() => navigation.goBack()} />
        <View style={styles.centered}>
          <ActivityIndicator color={colors.primary} />
        </View>
      </Screen>
    );
  }

  if (isError) {
    return (
      <Screen contentStyle={styles.screen}>
        <ScreenTitle title="Household" onBack={() => navigation.goBack()} />
        <Card style={styles.stack}>
          <AppText weight="700">Your kitchen didn't load</AppText>
          <AppText variant="small" color={colors.muted}>Kitchens need a connection. Check it, then try again.</AppText>
          <Button label="Try again" variant="secondary" onPress={() => void refetch()} />
        </Card>
      </Screen>
    );
  }

  return (
    <Screen contentStyle={styles.screen}>
      <ScreenTitle title="Household" onBack={() => navigation.goBack()} />

      {household ? (
        <View style={styles.hero}>
          <GradientFill gradient={gradients.sunset} fill />
          <AppText variant="title" color={colors.onPrimary}>{household.name}</AppText>
          <AppText variant="small" color={colors.onSunsetMuted}>{kitchenSummary(household)}</AppText>
          <AvatarStack people={household.members} />
        </View>
      ) : (
        <View style={styles.hero}>
          <GradientFill gradient={gradients.sunset} fill />
          <AppText variant="title" color={colors.onPrimary}>No kitchen yet</AppText>
          <AppText variant="small" color={colors.onSunsetMuted}>
            Cook for more than one? A kitchen shares recipes and pots with the people you cook with.
          </AppText>
        </View>
      )}

      {household ? (
        <View style={styles.section}>
          <Overline>Members</Overline>
          <Card style={styles.list}>
            {household.members.map((member, index) => {
              const removable = household.role === "owner" && !member.isYou;
              const row = (
                <>
                  <Avatar name={member.name} isYou={member.isYou} />
                  <View style={styles.rowCopy}>
                    <AppText weight="700">{member.isYou ? "You" : member.name}</AppText>
                    <AppText variant="small" color={colors.muted}>Own goals · private diary</AppText>
                  </View>
                  <AppText variant="small" color={colors.muted}>{member.role === "owner" ? "Owner" : "Member"}</AppText>
                  {removable ? <Ionicons name="close-circle-outline" size={20} color={colors.subtle} /> : null}
                </>
              );
              return removable ? (
                <Pressable
                  key={member.userId}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${member.name} from the kitchen`}
                  onPress={() => setConfirm({ kind: "remove", member })}
                  style={[styles.row, index > 0 ? styles.divider : null]}
                >
                  {row}
                </Pressable>
              ) : (
                <View key={member.userId} style={[styles.row, index > 0 ? styles.divider : null]}>{row}</View>
              );
            })}
          </Card>
        </View>
      ) : null}

      {confirm ? (
        <Card style={styles.confirm}>
          <AppText weight="700">
            {confirm.kind === "leave" ? "Leave this kitchen?" : `Remove ${confirm.member.name} from the kitchen?`}
          </AppText>
          <AppText variant="small" color={colors.muted}>
            {confirm.kind === "leave"
              ? household?.members.length === 1
                ? "You are the last one here, so the kitchen is deleted. Your diary stays as it is."
                : household?.role === "owner"
                  ? `${household.members.find((member) => !member.isYou)?.name ?? "The next member"} becomes the owner. Your diary stays as it is.`
                  : "Your recipes leave with you. Your diary stays as it is."
              : `Their recipes leave with them. Pot shares already logged stay in their diary.`}
          </AppText>
          <Button
            label={confirm.kind === "leave" ? "Leave kitchen" : "Remove"}
            variant="danger"
            disabled={busy}
            onPress={() => (confirm.kind === "leave" ? void leave() : void remove(confirm.member))}
          />
          <Button label="Cancel" variant="secondary" disabled={busy} onPress={() => setConfirm(undefined)} />
        </Card>
      ) : null}

      {household && cooking.length > 0 ? (
        <View style={styles.section}>
          <Overline>Cooking now</Overline>
          <Card style={styles.list}>
            {cooking.map((pot, index) => (
              <Pressable
                key={pot.id}
                accessibilityRole="button"
                accessibilityLabel={`${pot.name}, ${Math.round(Number(pot.leftGrams)).toLocaleString("en-US")} g left`}
                onPress={() => navigation.navigate("PotShare", { potId: pot.id })}
                style={[styles.row, index > 0 ? styles.divider : null]}
              >
                <IconCircle icon="restaurant-outline" />
                <View style={styles.rowCopy}>
                  <AppText weight="700">{pot.name}</AppText>
                  <AppText variant="small" color={colors.muted}>
                    {pot.cook.isYou ? "You cooked" : `${pot.cook.name} cooked`} · {Math.round(Number(pot.leftGrams)).toLocaleString("en-US")} g left
                  </AppText>
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.subtle} />
              </Pressable>
            ))}
          </Card>
        </View>
      ) : null}

      <View style={styles.section}>
        <Overline>What's shared</Overline>
        <Card style={styles.list}>
          <SharedRow
            icon="basket-outline"
            title="Recipes"
            detail="Anyone in the kitchen can use them"
            status={household ? "Shared" : "Yours"}
            onPress={() => navigation.navigate("Recipes", { mode: "browse" })}
          />
          <SharedRow
            icon="people-outline"
            title="Shared pots"
            detail="Each person logs their own share"
            status={household ? "Shared" : "Yours"}
            onPress={() => navigation.navigate("Recipes", { mode: "pot" })}
            divider
          />
          <SharedRow icon="lock-closed-outline" title="Diary, goals, weight" detail="Always private. Not even a setting." status="Private" privateRow divider />
        </Card>
      </View>

      {error ? <AppText accessibilityRole="alert" color={colors.danger}>{error}</AppText> : null}

      {household ? (
        <>
          <Button label="Cook a shared pot" icon="flame-outline" variant="secondary" onPress={() => navigation.navigate("Recipes", { mode: "pot" })} />
          {invite ? (
            <Card style={styles.stack}>
              <AppText weight="700">Send this link to the person you cook with</AppText>
              <AppText selectable variant="small" style={styles.link}>{invite.link}</AppText>
              <Button
                label={invite.copied ? "Link copied" : "Copy link"}
                icon={invite.copied ? "checkmark" : "copy-outline"}
                variant="secondary"
                onPress={() => void copyText(invite.link).then((copied) => setInvite({ ...invite, copied }))}
              />
            </Card>
          ) : null}
          <Button label={busy ? "Making a link…" : invite ? "Make another link" : "Invite someone"} icon="mail-outline" disabled={busy} onPress={() => void makeInvite()} />
          <AppText variant="small" color={colors.muted} style={styles.center}>Invite link works once and expires in 7 days.</AppText>
          {confirm?.kind !== "leave" ? (
            <Pressable accessibilityRole="button" hitSlop={8} onPress={() => setConfirm({ kind: "leave" })} style={styles.leave}>
              <AppText weight="700" color={colors.primary}>Leave kitchen</AppText>
            </Pressable>
          ) : null}
        </>
      ) : (
        <>
          <Button label={busy ? "Starting…" : "Start a new kitchen"} icon="add" disabled={busy} onPress={() => void startKitchen()} />
          <Card style={styles.stack}>
            <AppText weight="700">Got an invite link?</AppText>
            <View style={styles.pasteRow}>
              <TextInput
                accessibilityLabel="Invite link"
                value={pasted}
                onChangeText={setPasted}
                placeholder="Paste the link here"
                placeholderTextColor={colors.subtle}
                autoCapitalize="none"
                autoCorrect={false}
                style={[styles.pasteInput, noBrowserOutline]}
              />
            </View>
            <Button label="Open invite" variant="secondary" disabled={!pasted.trim()} onPress={joinPasted} />
          </Card>
        </>
      )}
    </Screen>
  );
}

/** "2 people · 6 shared recipes · 1 pot cooking" */
export function kitchenSummary(household: Household): string {
  const people = `${household.members.length} ${household.members.length === 1 ? "person" : "people"}`;
  const recipes = `${household.recipeCount} shared ${household.recipeCount === 1 ? "recipe" : "recipes"}`;
  const pots = household.openPotCount > 0 ? ` · ${household.openPotCount} ${household.openPotCount === 1 ? "pot" : "pots"} cooking` : "";
  return `${people} · ${recipes}${pots}`;
}

async function copyText(text: string): Promise<boolean> {
  if (Platform.OS === "web") {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }
  try {
    await Share.share({ message: text });
    return true;
  } catch {
    return false;
  }
}

function SharedRow({
  icon,
  title,
  detail,
  status,
  onPress,
  divider,
  privateRow
}: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  detail: string;
  status: string;
  onPress?: () => void;
  divider?: boolean;
  privateRow?: boolean;
}) {
  const content = (
    <>
      <IconCircle icon={icon} soft={privateRow} />
      <View style={styles.rowCopy}>
        <AppText weight="700">{title}</AppText>
        <AppText variant="small" color={colors.muted}>{detail}</AppText>
      </View>
      <AppText variant="small" color={colors.muted}>{status}</AppText>
    </>
  );
  return onPress ? (
    <Pressable accessibilityRole="button" accessibilityLabel={title} onPress={onPress} style={[styles.row, divider ? styles.divider : null]}>
      {content}
    </Pressable>
  ) : (
    <View style={[styles.row, divider ? styles.divider : null]}>{content}</View>
  );
}

function IconCircle({ icon, soft }: { icon: keyof typeof Ionicons.glyphMap; soft?: boolean }) {
  return (
    <View style={[styles.icon, soft ? styles.iconPrivate : null]}>
      <Ionicons name={icon} size={20} color={soft ? colors.successDeep : colors.ink} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { gap: spacing.lg },
  centered: { alignItems: "center", padding: spacing.xl },
  center: { textAlign: "center" },
  hero: { borderRadius: radius.card, overflow: "hidden", padding: spacing.xl, gap: spacing.sm },
  section: { gap: spacing.sm },
  list: { paddingVertical: 0 },
  row: { minHeight: 68, paddingVertical: spacing.md, flexDirection: "row", alignItems: "center", gap: spacing.md },
  divider: { borderTopWidth: 1, borderTopColor: colors.border },
  rowCopy: { flex: 1, minWidth: 0, gap: 2 },
  icon: { width: 40, height: 40, borderRadius: radius.pill, alignItems: "center", justifyContent: "center", backgroundColor: colors.surfaceRaised },
  iconPrivate: { backgroundColor: colors.successSoft },
  stack: { gap: spacing.md },
  confirm: { gap: spacing.md, borderColor: colors.danger },
  link: { padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.surfaceRaised },
  pasteRow: {},
  pasteInput: {
    minHeight: 48,
    borderRadius: radius.md,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.md,
    color: colors.ink,
    fontFamily: fonts["500"],
    fontSize: 15
  },
  leave: { alignSelf: "center", paddingVertical: spacing.sm }
});
