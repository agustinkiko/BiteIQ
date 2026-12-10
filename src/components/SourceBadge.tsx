import { Ionicons } from "@expo/vector-icons";
import { StyleSheet, View } from "react-native";

import { AppText } from "@/components/AppText";
import { colors, radius, spacing } from "@/config/theme";
import { sourceLabels } from "@/services/food/foodSources";
import { DatabaseFood } from "@/types/domain";

type Props = {
  food: Pick<DatabaseFood, "source" | "dataQuality" | "developmentExample">;
  /** The long form names the database in full, for the portion screen. */
  long?: boolean;
};

/** Where a food's numbers come from. Sage means verified, grey means everything else. */
export function SourceBadge({ food, long }: Props) {
  const verified = food.dataQuality === "verified_authoritative" || food.dataQuality === "verified_manufacturer";
  const label = food.developmentExample
    ? "Example data"
    : long && food.source === "usda"
      ? `USDA FoodData Central${verified ? " · verified" : ""}`
      : sourceLabels[food.source];
  return (
    <View style={[styles.badge, verified ? styles.verified : styles.plain]}>
      {verified ? <Ionicons name="shield-checkmark" size={12} color={colors.successDeep} /> : null}
      <AppText variant="tiny" weight="700" color={verified ? colors.successDeep : colors.muted}>
        {label}
      </AppText>
    </View>
  );
}

/** Marks a typed-in number, so it never passes for a verified one. */
export function EstimateBadge() {
  return (
    <View style={[styles.badge, styles.plain]}>
      <AppText variant="tiny" weight="700" color={colors.muted}>
        Estimate
      </AppText>
    </View>
  );
}

/** Marks an entry an assistant made or changed over MCP. */
export function AssistantBadge({ name }: { name: string }) {
  return (
    <View style={[styles.badge, styles.assistant]} accessibilityLabel={`By assistant, ${name}`}>
      <Ionicons name="sparkles" size={11} color={colors.primaryDeep} />
      <AppText variant="tiny" weight="700" color={colors.primaryDeep}>
        By assistant
      </AppText>
    </View>
  );
}

/** "Shared pot" or "Shared recipe": food that came from the kitchen. */
export function KitchenBadge({ label }: { label: string }) {
  return (
    <View style={[styles.badge, styles.kitchen]}>
      <Ionicons name="basket-outline" size={12} color={colors.primaryDeep} />
      <AppText variant="tiny" weight="700" color={colors.primaryDeep}>
        {label}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    borderRadius: radius.badge,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3
  },
  verified: { backgroundColor: colors.successSoft },
  plain: { backgroundColor: colors.surfaceRaised },
  kitchen: { backgroundColor: colors.primarySoft },
  assistant: { backgroundColor: colors.primarySoft }
});
