import { StyleSheet, View } from "react-native";

import { AppText } from "@/components/AppText";
import { GradientFill } from "@/components/GradientFill";
import { colors, Gradient, gradients } from "@/config/theme";
import { initials } from "@/repositories/householdRepository";

/** Sage for you, the brick gradient for everyone else, as on the Household boards. */
const sage: Gradient = { colors: ["#5E7D4A", "#7E9B68"], start: { x: 0, y: 0 }, end: { x: 1, y: 1 } };

type Props = {
  name: string;
  isYou?: boolean;
  size?: number;
};

export function Avatar({ name, isYou, size = 40 }: Props) {
  return (
    <View
      accessibilityLabel={isYou ? `${name} (you)` : name}
      style={[styles.circle, { width: size, height: size, borderRadius: size / 2 }]}
    >
      <GradientFill gradient={isYou ? sage : gradients.action} fill />
      <AppText weight="700" color={colors.onPrimary} style={{ fontSize: size * 0.4 }}>
        {initials(name)}
      </AppText>
    </View>
  );
}

/** Overlapping circles, e.g. the people in a kitchen at the top of Today. */
export function AvatarStack({ people, size = 34 }: { people: { name: string; isYou?: boolean }[]; size?: number }) {
  return (
    <View style={styles.stack} accessibilityLabel={`Kitchen: ${people.map((person) => person.name).join(", ")}`}>
      {people.map((person, index) => (
        <View key={`${person.name}-${index}`} style={[styles.ring, { marginLeft: index === 0 ? 0 : -size * 0.3, borderRadius: size }]}>
          <Avatar name={person.name} isYou={person.isYou} size={size} />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  circle: { overflow: "hidden", alignItems: "center", justifyContent: "center" },
  stack: { flexDirection: "row", alignItems: "center" },
  ring: { borderWidth: 2, borderColor: colors.surface }
});
