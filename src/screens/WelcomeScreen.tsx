import { Ionicons } from "@expo/vector-icons";
import { StyleSheet, View } from "react-native";

import { PRIVATE_SERVER } from "@/auth/accountActions";
import { canCreateAccount, SignInMethods } from "@/auth/signInMethods";
import { AppText } from "@/components/AppText";
import { GradientFill } from "@/components/GradientFill";
import { PressableScale, Reveal } from "@/components/motion";
import { Screen } from "@/components/Screen";
import { TextLink } from "@/components/TextLink";
import { Wordmark } from "@/components/Wordmark";
import { colors, gradients, layout, radius, spacing } from "@/config/theme";

type Props = {
  /** Undefined while it loads or when the server cannot be reached. */
  methods?: SignInMethods;
  onCreateAccount: () => void;
  onSignIn: () => void;
};

// Penpot lists shared pots and learned targets here. Those need phases 5 and
// 6, so the list names what works today.
const promises = ["A private diary for every meal", "Your own calorie and protein target", "No ads, no data selling"];

/** F1.1: the first screen for someone who is signed out. */
export function WelcomeScreen({ methods, onCreateAccount, onSignIn }: Props) {
  const privateServer = methods !== undefined && !canCreateAccount(methods);

  return (
    <Screen contentStyle={styles.content} maxWidth={layout.maxFormWidth} backdrop={<GradientFill gradient={gradients.welcome} fill />}>
      <Reveal index={0} style={styles.hero}>
        <Wordmark />
        <AppText variant="display" color={colors.onPrimary}>
          Cook together. Track on your own terms.
        </AppText>
        <AppText color={colors.onSunsetMuted}>
          Log what you eat in a few taps. Everyone keeps their own goals and a private diary.
        </AppText>
        <View style={styles.list}>
          {promises.map((promise) => (
            <View key={promise} style={styles.item}>
              <Ionicons name="checkmark" size={20} color={colors.onPrimary} />
              <AppText color={colors.onPrimary}>{promise}</AppText>
            </View>
          ))}
        </View>
      </Reveal>

      <Reveal index={1} style={styles.actions}>
        {privateServer ? (
          <>
            <AppText color={colors.onPrimary} style={styles.centered}>
              {PRIVATE_SERVER}
            </AppText>
            <WhiteButton label="Sign in" onPress={onSignIn} />
          </>
        ) : (
          <>
            <WhiteButton label="Create account" onPress={onCreateAccount} />
            <TextLink label="I already have an account" color={colors.onPrimary} onPress={onSignIn} />
          </>
        )}
      </Reveal>
    </Screen>
  );
}

/** The board's white pill on the sunset gradient. */
function WhiteButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <PressableScale accessibilityRole="button" onPress={onPress} style={styles.whiteButton}>
      <AppText weight="700" color={colors.primary}>
        {label}
      </AppText>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  content: {
    justifyContent: "space-between",
    paddingTop: spacing.xxl + spacing.xl,
    gap: spacing.xxl
  },
  hero: {
    gap: spacing.xl,
    paddingHorizontal: spacing.sm
  },
  list: {
    gap: spacing.md,
    paddingTop: spacing.sm
  },
  item: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md
  },
  actions: {
    gap: spacing.md
  },
  centered: {
    textAlign: "center"
  },
  whiteButton: {
    minHeight: 56,
    borderRadius: radius.button,
    backgroundColor: colors.surface,
    alignItems: "center",
    justifyContent: "center"
  }
});
