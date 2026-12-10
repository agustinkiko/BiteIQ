import { Ionicons } from "@expo/vector-icons";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { ActivityIndicator, Linking, Platform, Pressable, StyleSheet, View } from "react-native";

import { ApiError } from "@/api/contracts";
import { AppText } from "@/components/AppText";
import { Button } from "@/components/Button";
import { Card } from "@/components/Card";
import { GradientFill } from "@/components/GradientFill";
import { Screen } from "@/components/Screen";
import { colors, gradients, layout, radius, spacing } from "@/config/theme";
import {
  ApprovalRequest,
  ASSISTANT_SCOPES,
  AssistantScope,
  assistantsRepository,
  scopeCopy
} from "@/repositories/assistantsRepository";

type Props = {
  requestId: string;
  /** Sends the browser back to the assistant. Tests pass their own. */
  goTo?: (url: string) => void;
};

function leaveFor(url: string) {
  if (Platform.OS === "web" && typeof window !== "undefined") {
    window.location.assign(url);
    return;
  }
  void Linking.openURL(url);
}

/**
 * Approve access (M4). An assistant's sign-in lands here. The person picks
 * what it may do, then the server sends the browser back with a code, or
 * with "access denied".
 */
export function ApproveAccessScreen({ requestId, goTo = leaveFor }: Props) {
  const approval = useQuery({
    queryKey: ["approval", requestId],
    queryFn: () => assistantsRepository.approvalRequest(requestId),
    retry: false
  });
  const [checked, setChecked] = useState<AssistantScope[]>([]);
  const [leavingTo, setLeavingTo] = useState<string>();

  const loaded: { request: ApprovalRequest; signedInAs: string } | undefined = approval.data;
  const request = loaded?.request;
  useEffect(() => {
    if (!request) return;
    setChecked(request.requestedScopes.filter((scope) => request.allowedScopes.includes(scope)));
  }, [request]);

  const decide = useMutation({
    mutationFn: (approve: boolean) =>
      assistantsRepository.decide(
        requestId,
        approve ? { decision: "approve", scopes: ASSISTANT_SCOPES.filter((scope) => checked.includes(scope)) } : { decision: "deny" }
      ),
    onSuccess: (redirectTo) => {
      setLeavingTo(new URL(redirectTo).host);
      goTo(redirectTo);
    }
  });

  if (approval.isPending) {
    return (
      <Screen>
        <ActivityIndicator color={colors.primary} accessibilityLabel="Loading the request" />
      </Screen>
    );
  }
  if (approval.isError || !request) {
    return (
      <Screen contentStyle={styles.center}>
        <AppText variant="h1" style={styles.centerText}>This request has ended</AppText>
        <AppText color={colors.muted} style={styles.centerText} accessibilityRole="alert">
          {approval.error instanceof ApiError && approval.error.status !== 401
            ? approval.error.message
            : "Start again from your assistant."}
        </AppText>
      </Screen>
    );
  }

  function toggle(scope: AssistantScope) {
    setChecked((current) => (current.includes(scope) ? current.filter((item) => item !== scope) : [...current, scope]));
  }

  return (
    <Screen maxWidth={layout.maxFormWidth} contentStyle={styles.content}>
      <View style={styles.marks}>
        <View style={styles.assistantMark}>
          <Ionicons name="sparkles-outline" size={26} color={colors.primaryDeep} />
        </View>
        <Ionicons name="link-outline" size={20} color={colors.subtle} />
        <View style={styles.bowlMark}>
          <GradientFill gradient={gradients.action} fill />
          <Ionicons name="restaurant-outline" size={26} color={colors.onPrimary} />
        </View>
      </View>

      <View style={styles.heading}>
        <AppText variant="h1" accessibilityRole="header" style={styles.centerText}>
          {request.clientName} wants to use your OpenBowl
        </AppText>
        <AppText variant="small" color={colors.muted} style={styles.centerText}>
          Signed in as {loaded?.signedInAs}
        </AppText>
      </View>

      <Card style={styles.list}>
        {ASSISTANT_SCOPES.map((scope, index) => {
          const locked = !request.allowedScopes.includes(scope);
          const on = !locked && checked.includes(scope);
          return (
            <Pressable
              key={scope}
              accessibilityRole="checkbox"
              accessibilityLabel={scopeCopy[scope].yours}
              accessibilityState={{ checked: on, disabled: locked }}
              accessibilityHint={locked ? "Turned off in Assistants" : undefined}
              disabled={locked}
              onPress={() => toggle(scope)}
              style={[styles.row, index > 0 ? styles.divider : null]}
            >
              <View style={[styles.box, on ? styles.boxOn : null]}>
                {on ? (
                  <>
                    <GradientFill gradient={gradients.action} fill />
                    <Ionicons name="checkmark" size={16} color={colors.onPrimary} />
                  </>
                ) : null}
              </View>
              <AppText weight={on ? "700" : "500"} color={locked ? colors.subtle : on ? colors.ink : colors.muted} style={styles.flex}>
                {scopeCopy[scope].yours}
              </AppText>
              {locked ? <Ionicons name="lock-closed-outline" size={16} color={colors.subtle} /> : null}
            </Pressable>
          );
        })}
      </Card>

      <View style={styles.note}>
        <Ionicons name="arrow-undo-outline" size={20} color={colors.ink} />
        <View style={styles.flex}>
          <AppText weight="700">You stay in charge</AppText>
          <AppText variant="small" color={colors.muted}>
            Every change is marked "by assistant". Undo it, or remove access, any time. Locked rows are off in Me, Assistants.
          </AppText>
          <AppText variant="small" color={colors.muted}>
            You will go back to {request.redirectHost}.
          </AppText>
        </View>
      </View>

      {decide.isError ? (
        <AppText accessibilityRole="alert" color={colors.danger}>
          {decide.error instanceof ApiError && decide.error.status < 500 && decide.error.status !== 0
            ? decide.error.message
            : "That did not go through. Check your connection and try again."}
        </AppText>
      ) : null}
      {leavingTo ? (
        <AppText color={colors.muted} style={styles.centerText}>Returning you to {leavingTo}…</AppText>
      ) : (
        <View style={styles.actions}>
          <Button
            label="Approve"
            onPress={() => decide.mutate(true)}
            disabled={checked.length === 0 || decide.isPending}
            style={styles.main}
          />
          <Button label="Deny" variant="secondary" onPress={() => decide.mutate(false)} disabled={decide.isPending} />
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing.xl, paddingTop: spacing.xxl },
  center: { justifyContent: "center", alignItems: "center", gap: spacing.md },
  centerText: { textAlign: "center" },
  marks: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.md },
  assistantMark: {
    width: 72,
    height: 72,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.primarySoft
  },
  bowlMark: {
    width: 72,
    height: 72,
    borderRadius: radius.pill,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.primary
  },
  heading: { gap: spacing.sm },
  list: { paddingVertical: 0 },
  row: { minHeight: 52, flexDirection: "row", alignItems: "center", gap: spacing.md },
  divider: { borderTopWidth: 1, borderTopColor: colors.border },
  box: {
    width: 24,
    height: 24,
    borderRadius: 7,
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center"
  },
  boxOn: { borderColor: colors.primary },
  flex: { flex: 1, gap: 2 },
  note: {
    flexDirection: "row",
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radius.card,
    backgroundColor: colors.surfaceRaised
  },
  actions: { gap: spacing.md },
  main: { minHeight: 56 }
});
