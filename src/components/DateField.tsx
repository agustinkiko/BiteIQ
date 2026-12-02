import { Ionicons } from "@expo/vector-icons";
import { useRef, useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";

import { AppText } from "@/components/AppText";
import { Button } from "@/components/Button";
import { noBrowserOutline } from "@/components/TextField";
import { colors, elevation, radius, spacing } from "@/config/theme";
import { DateKey, fromDateKey, toDateKey, todayKey } from "@/services/dates";

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December"
];
const WEEKDAYS = ["S", "M", "T", "W", "T", "F", "S"];
const FIRST_YEAR = 1900;
const YEAR_ROW_HEIGHT = 44;

type Props = {
  label: string;
  /** A day as YYYY-MM-DD. Anything else shows as "not chosen yet". */
  value: DateKey;
  onChange: (value: DateKey) => void;
  error?: string;
  /** Latest day that can be picked, as YYYY-MM-DD. Defaults to today. */
  maxDate?: DateKey;
};

type Month = { year: number; month: number };

/** A date-of-birth style picker: a month grid, with a year list for long jumps. */
export function DateField({ label, value, onChange, error, maxDate = todayKey() }: Props) {
  const [open, setOpen] = useState(false);
  const [showYears, setShowYears] = useState(false);
  const [view, setView] = useState<Month>(() => monthOf(value, maxDate));
  const yearList = useRef<ScrollView>(null);

  const latest = fromDateKey(maxDate);
  const latestMonth: Month = { year: latest.getFullYear(), month: latest.getMonth() };
  const years = Array.from({ length: latestMonth.year - FIRST_YEAR + 1 }, (_, index) => latestMonth.year - index);
  const canGoBack = view.year > FIRST_YEAR || view.month > 0;
  const canGoForward = monthNumber(view) < monthNumber(latestMonth);

  const show = () => {
    setView(monthOf(value, maxDate));
    setShowYears(false);
    setOpen(true);
  };
  const step = (by: number) => {
    const next = new Date(view.year, view.month + by, 1);
    setView({ year: next.getFullYear(), month: next.getMonth() });
  };
  const pickYear = (year: number) => {
    const month = year === latestMonth.year ? Math.min(view.month, latestMonth.month) : view.month;
    setView({ year, month });
    setShowYears(false);
  };
  const pickDay = (key: DateKey) => {
    onChange(key);
    setOpen(false);
  };

  return (
    <View style={styles.wrap}>
      <AppText variant="small" color={colors.muted} weight="600">
        {label}
      </AppText>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={show}
        style={[styles.field, noBrowserOutline, error ? styles.invalid : null]}
      >
        <AppText color={isDay(value) ? colors.ink : colors.subtle} weight="500">
          {isDay(value) ? shortDate(value) : "Choose a date"}
        </AppText>
        <Ionicons name="calendar-outline" size={20} color={colors.subtle} />
      </Pressable>
      {error ? (
        <AppText variant="tiny" color={colors.danger}>
          {error}
        </AppText>
      ) : null}

      <Modal transparent animationType="fade" visible={open} onRequestClose={() => setOpen(false)}>
        <View style={styles.backdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setOpen(false)} />
          <View style={styles.sheet}>
            <View style={styles.header}>
              <ArrowButton name="chevron-back" label="Previous month" disabled={!canGoBack} onPress={() => step(-1)} />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Choose year"
                onPress={() => setShowYears((shown) => !shown)}
                style={styles.title}
              >
                <AppText variant="h3" weight="700">{`${MONTHS[view.month]} ${view.year}`}</AppText>
                <Ionicons name={showYears ? "chevron-up" : "chevron-down"} size={16} color={colors.muted} />
              </Pressable>
              <ArrowButton name="chevron-forward" label="Next month" disabled={!canGoForward} onPress={() => step(1)} />
            </View>

            {showYears ? (
              <ScrollView
                ref={yearList}
                style={styles.years}
                onLayout={() =>
                  yearList.current?.scrollTo({
                    y: Math.max(0, years.indexOf(view.year) * YEAR_ROW_HEIGHT - YEAR_ROW_HEIGHT * 2),
                    animated: false
                  })
                }
              >
                {years.map((year) => (
                  <Pressable
                    key={year}
                    accessibilityRole="button"
                    accessibilityLabel={`${year}`}
                    accessibilityState={{ selected: year === view.year }}
                    onPress={() => pickYear(year)}
                    style={[styles.yearRow, year === view.year ? styles.chosen : null]}
                  >
                    <AppText weight={year === view.year ? "700" : "500"} color={year === view.year ? colors.onPrimary : colors.ink}>
                      {`${year}`}
                    </AppText>
                  </Pressable>
                ))}
              </ScrollView>
            ) : (
              <View>
                <View style={styles.week}>
                  {WEEKDAYS.map((day, index) => (
                    <View key={index} style={styles.cell}>
                      <AppText variant="tiny" color={colors.subtle} weight="700">{day}</AppText>
                    </View>
                  ))}
                </View>
                {weeksOf(view).map((week, row) => (
                  <View key={row} style={styles.week}>
                    {week.map((day, column) => (
                      <View key={column} style={styles.cell}>
                        {day === undefined ? null : (
                          <DayButton view={view} day={day} chosen={value} maxDate={maxDate} onPick={pickDay} />
                        )}
                      </View>
                    ))}
                  </View>
                ))}
              </View>
            )}

            <Button label="Cancel" variant="ghost" onPress={() => setOpen(false)} />
          </View>
        </View>
      </Modal>
    </View>
  );
}

function DayButton({ view, day, chosen, maxDate, onPick }: { view: Month; day: number; chosen: DateKey; maxDate: DateKey; onPick: (key: DateKey) => void }) {
  const key = toDateKey(new Date(view.year, view.month, day));
  const disabled = key > maxDate;
  const selected = key === chosen;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${day} ${MONTHS[view.month]} ${view.year}`}
      accessibilityState={{ disabled, selected }}
      disabled={disabled}
      onPress={() => onPick(key)}
      style={[styles.day, selected ? styles.chosen : null]}
    >
      <AppText weight={selected ? "700" : "500"} color={selected ? colors.onPrimary : disabled ? colors.periwinkle : colors.ink}>
        {`${day}`}
      </AppText>
    </Pressable>
  );
}

function ArrowButton({ name, label, disabled, onPress }: { name: "chevron-back" | "chevron-forward"; label: string; disabled: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={8}
      onPress={onPress}
      style={styles.arrow}
    >
      <Ionicons name={name} size={20} color={disabled ? colors.periwinkle : colors.ink} />
    </Pressable>
  );
}

function isDay(value: DateKey): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && toDateKey(fromDateKey(value)) === value;
}

/** The month to open on: the chosen day's, or else the latest allowed one. */
function monthOf(value: DateKey, maxDate: DateKey): Month {
  const date = fromDateKey(isDay(value) ? value : maxDate);
  return { year: date.getFullYear(), month: date.getMonth() };
}

function monthNumber({ year, month }: Month): number {
  return year * 12 + month;
}

function shortDate(key: DateKey): string {
  const date = fromDateKey(key);
  return `${date.getDate()} ${MONTHS[date.getMonth()].slice(0, 3)} ${date.getFullYear()}`;
}

/** Rows of seven, Sunday first. A gap is `undefined`. */
function weeksOf({ year, month }: Month): (number | undefined)[][] {
  const gaps = new Date(year, month, 1).getDay();
  const length = new Date(year, month + 1, 0).getDate();
  const cells: (number | undefined)[] = [
    ...Array<undefined>(gaps).fill(undefined),
    ...Array.from({ length }, (_, index) => index + 1)
  ];
  while (cells.length % 7 !== 0) cells.push(undefined);
  return Array.from({ length: cells.length / 7 }, (_, row) => cells.slice(row * 7, row * 7 + 7));
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.sm, minWidth: 0 },
  field: {
    minHeight: 52,
    width: "100%",
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.lg - 2
  },
  invalid: { borderColor: colors.danger },
  backdrop: { flex: 1, alignItems: "center", justifyContent: "center", padding: spacing.xl, backgroundColor: colors.scrim },
  sheet: {
    width: "100%",
    maxWidth: 360,
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radius.xl,
    backgroundColor: colors.surface,
    ...elevation.raised
  },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  title: { flexDirection: "row", alignItems: "center", gap: spacing.xs, paddingVertical: spacing.xs },
  arrow: { width: 36, height: 36, alignItems: "center", justifyContent: "center" },
  week: { flexDirection: "row" },
  cell: { width: `${100 / 7}%`, height: 42, alignItems: "center", justifyContent: "center" },
  day: { width: 38, height: 38, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  chosen: { backgroundColor: colors.primary },
  years: { height: YEAR_ROW_HEIGHT * 6 },
  yearRow: { height: YEAR_ROW_HEIGHT, alignItems: "center", justifyContent: "center", borderRadius: radius.md }
});
