import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { ActivityIndicator, StyleSheet, View } from "react-native";

import { AppText } from "@/components/AppText";
import { Button } from "@/components/Button";
import { Card } from "@/components/Card";
import { Screen } from "@/components/Screen";
import { ScreenTitle } from "@/components/ScreenTitle";
import { colors, radius, spacing } from "@/config/theme";
import { useHousehold } from "@/hooks/useHousehold";
import { FoodSource, accountRepository } from "@/repositories/accountRepository";

/** Read-only: which food databases this server searches. The server owner sets them. */
export function FoodSourcesScreen({ navigation }: { navigation: { goBack: () => void } }) {
  const query = useQuery({ queryKey: ["foods", "sources"], queryFn: accountRepository.foodSources });
  // TanStack types `data` as any on this TypeScript version.
  const sources: FoodSource[] | undefined = query.data;
  const { household } = useHousehold();

  return (
    <Screen contentStyle={styles.screen}>
      <ScreenTitle title="Food sources" onBack={() => navigation.goBack()} />
      <AppText color={colors.muted}>
        Search looks in your kitchen's recipes and in foods already saved on this server, then in the database below.
      </AppText>

      {query.isError ? (
        <Card style={styles.card}>
          <AppText accessibilityRole="alert" color={colors.danger}>Could not check the food sources.</AppText>
          <Button label="Try again" variant="secondary" onPress={() => void query.refetch()} style={styles.inCard} />
        </Card>
      ) : !sources ? (
        <View style={styles.state}>
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : sources.length === 0 ? (
        <Card style={styles.card}>
          <AppText weight="700">No food database on this server</AppText>
          <AppText color={colors.muted}>
            Search finds only foods already saved here. The server owner can add a USDA FoodData Central key.
          </AppText>
        </Card>
      ) : (
        <Card style={styles.list}>
          {sources.map((source, index) => (
            <SourceRow key={source.id} source={source} divided={index > 0} />
          ))}
        </Card>
      )}

      <Card style={styles.list}>
        <View style={styles.row}>
          <View style={styles.icon}>
            <Ionicons name="basket-outline" size={20} color={colors.ink} />
          </View>
          <View style={styles.copy}>
            <AppText weight="700">{household ? "Shared recipes" : "Your recipes"}</AppText>
            <AppText variant="small" color={colors.muted}>
              {household ? `Recipes saved in ${household.name}` : "Recipes you save show up in search"}
            </AppText>
          </View>
        </View>
      </Card>

      <AppText variant="small" color={colors.muted}>
        The person who runs this server chooses the food databases.
      </AppText>
    </Screen>
  );
}

function SourceRow({ source, divided }: { source: FoodSource; divided: boolean }) {
  return (
    <View style={[styles.row, divided ? styles.divider : null]}>
      <View style={styles.icon}>
        <Ionicons name={source.testData ? "flask-outline" : "shield-checkmark-outline"} size={20} color={colors.ink} />
      </View>
      <View style={styles.copy}>
        <AppText weight="700">{source.testData ? "Development test foods" : source.name}</AppText>
        <AppText variant="small" color={source.testData ? colors.warning : colors.muted}>
          {source.testData ? "Sample foods for development. Not for real tracking." : source.attribution}
        </AppText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { gap: spacing.lg },
  state: { paddingVertical: spacing.xl, alignItems: "center" },
  card: { gap: spacing.md },
  list: { paddingVertical: 0 },
  inCard: { minHeight: 44 },
  row: { minHeight: 72, flexDirection: "row", alignItems: "center", gap: spacing.md, paddingVertical: spacing.md },
  divider: { borderTopWidth: 1, borderTopColor: colors.border },
  icon: { width: 40, height: 40, borderRadius: radius.pill, alignItems: "center", justifyContent: "center", backgroundColor: colors.surfaceRaised },
  copy: { flex: 1, gap: 2 }
});
