import { Ionicons } from "@expo/vector-icons";
import { Pressable, StyleSheet, View } from "react-native";

import { AppText } from "@/components/AppText";
import { GradientFill } from "@/components/GradientFill";
import { PressableScale } from "@/components/motion";
import { colors, gradients, radius, spacing } from "@/config/theme";
import { fromDateKey, isToday, shiftDateKey } from "@/services/dates";
import { useAppStore } from "@/store/useAppStore";

const letters = ["M", "T", "W", "T", "F", "S", "S"];

/**
 * Monday-to-Sunday strip for the selected date's week. Tapping a day selects
 * it; the chevrons step a whole week. The selected day wears the action
 * gradient; today keeps a sage dot so it stays findable after you move away.
 */
export function WeekStrip() {
  const selectedDate = useAppStore((state) => state.selectedDate);
  const setSelectedDate = useAppStore((state) => state.setSelectedDate);
  const mondayOffset = (fromDateKey(selectedDate).getDay() + 6) % 7;
  const monday = shiftDateKey(selectedDate, -mondayOffset);
  const days = letters.map((letter, index) => {
    const key = shiftDateKey(monday, index);
    return { key, letter, day: fromDateKey(key).getDate(), today: isToday(key) };
  });

  return (
    <View style={styles.row}>
      <PressableScale accessibilityRole="button" accessibilityLabel="Previous week" hitSlop={8} onPress={() => setSelectedDate(shiftDateKey(selectedDate, -7))} style={styles.arrow} pressedScale={0.85}>
        <Ionicons name="chevron-back" size={16} color={colors.subtle} />
      </PressableScale>
      {days.map((day) => {
        const selected = day.key === selectedDate;
        return (
          <Pressable
            key={day.key}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            accessibilityLabel={`${fromDateKey(day.key).toDateString()}${day.today ? ", today" : ""}`}
            onPress={() => setSelectedDate(day.key)}
            style={[styles.day, day.today && !selected ? styles.dayToday : null]}
          >
            {selected ? <GradientFill gradient={gradients.action} fill /> : null}
            <AppText variant="tiny" weight="600" color={selected ? colors.onPrimary : day.today ? colors.ink : colors.subtle}>
              {day.letter}
            </AppText>
            <AppText variant="h3" weight="700" color={selected ? colors.onPrimary : day.today ? colors.ink : colors.subtle}>
              {day.day}
            </AppText>
            <View style={[styles.todayDot, day.today ? { backgroundColor: selected ? colors.onPrimary : colors.accent } : null]} />
          </Pressable>
        );
      })}
      <PressableScale accessibilityRole="button" accessibilityLabel="Next week" hitSlop={8} onPress={() => setSelectedDate(shiftDateKey(selectedDate, 7))} style={styles.arrow} pressedScale={0.85}>
        <Ionicons name="chevron-forward" size={16} color={colors.subtle} />
      </PressableScale>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs
  },
  arrow: {
    width: 20,
    height: 44,
    alignItems: "center",
    justifyContent: "center"
  },
  day: {
    flex: 1,
    minHeight: 62,
    borderRadius: radius.button,
    borderWidth: 1,
    borderColor: "transparent",
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
    gap: 1,
    paddingVertical: spacing.sm
  },
  dayToday: {
    backgroundColor: colors.surface,
    borderColor: colors.border
  },
  todayDot: {
    width: 6,
    height: 6,
    borderRadius: 3
  }
});
