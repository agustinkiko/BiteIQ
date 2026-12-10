import { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { authClient } from "@/auth/authClient";
import { AppText } from "@/components/AppText";
import { Button } from "@/components/Button";
import { Card } from "@/components/Card";
import { DateField } from "@/components/DateField";
import { Screen } from "@/components/Screen";
import { ScreenTitle } from "@/components/ScreenTitle";
import { TextField } from "@/components/TextField";
import { colors, spacing } from "@/config/theme";
import { createClientId } from "@/repositories/diaryRepository";
import { profileRepository } from "@/repositories/profileRepository";
import { weightRepository } from "@/repositories/weightRepository";
import { todayKey } from "@/services/dates";
import { toKilograms, toUnit, weightUnit } from "@/services/weightPresentation";
import { RootStackParamList } from "@/types/navigation";

type Props = NativeStackScreenProps<RootStackParamList, "WeighIn">;

/** Log a weight for a day, or edit or delete a logged one. Weights are saved in kg. */
export function WeighInScreen({ navigation, route }: Props) {
  const editing = route.params?.id ? route.params : undefined;
  const userId = authClient.useSession().data?.user.id;
  const queryClient = useQueryClient();
  const profile = useQuery({ queryKey: ["profile", userId], queryFn: profileRepository.get, enabled: Boolean(userId) });
  const unit = weightUnit(profile.data?.measurementSystem);

  const [typed, setWeight] = useState<string>();
  // The logged weight shows once the profile says which unit to show it in.
  const weight = typed ?? (editing && !profile.isPending ? String(toUnit(editing.weightKg, unit)) : "");
  const [date, setDate] = useState(editing?.localDate ?? todayKey());
  const [problem, setProblem] = useState<string>();
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  // One id per form, so pressing Save again after a failure cannot log the weight twice.
  const clientId = useRef(createClientId());

  const done = () => {
    void queryClient.invalidateQueries({ queryKey: ["weight", userId] });
    void queryClient.invalidateQueries({ queryKey: ["goal", userId] });
    navigation.goBack();
  };
  const save = useMutation({
    mutationFn: (weightKg: number) =>
      editing
        ? weightRepository.updateWeighIn(editing.id, { localDate: date, weightKg })
        : weightRepository.createWeighIn({ clientId: clientId.current, localDate: date, weightKg }),
    onSuccess: done
  });
  const remove = useMutation({
    mutationFn: () => weightRepository.deleteWeighIn(editing!.id),
    onSuccess: done
  });
  const busy = save.isPending || remove.isPending;
  const failure = save.error ?? remove.error;

  function submit() {
    const value = Number(weight.trim().replace(",", "."));
    const kilograms = toKilograms(value, unit);
    if (!Number.isFinite(value) || kilograms < 20 || kilograms > 500) {
      setProblem(`Enter your weight in ${unit}, for example ${unit === "lb" ? "165.5" : "75.2"}.`);
      return;
    }
    setProblem(undefined);
    // An untouched field keeps the stored kg, so a pound round trip cannot nudge it.
    save.mutate(typed === undefined && editing ? editing.weightKg : Math.round(kilograms * 1000) / 1000);
  }

  return (
    <Screen contentStyle={styles.screen}>
      <ScreenTitle title={editing ? "Edit weigh-in" : "Log weight"} onBack={() => navigation.goBack()} />

      <Card style={styles.card}>
        <View>
          <TextField label="Weight" value={weight} onChangeText={setWeight} keyboardType="decimal-pad" placeholder="0.0" suffix={unit} editable={!busy} autoFocus={!editing} error={problem} />
        </View>
        <DateField label="Day" value={date} onChange={setDate} />
        <AppText variant="small" color={colors.muted}>
          One weigh-in a day. Logging another for the same day replaces it. Weigh in at the same time each day, before breakfast if you can.
        </AppText>
      </Card>

      {failure ? (
        <AppText accessibilityRole="alert" color={colors.danger}>{failure instanceof Error ? failure.message : "That did not save. Try again."}</AppText>
      ) : null}
      <Button label={save.isPending ? "Saving…" : editing ? "Save changes" : "Save weight"} onPress={submit} disabled={busy} style={styles.main} />
      {editing && !confirmingDelete ? (
        <Button label="Delete weigh-in" icon="trash" variant="secondary" onPress={() => setConfirmingDelete(true)} disabled={busy} />
      ) : null}
      {confirmingDelete ? (
        <Card style={styles.dangerCard}>
          <AppText weight="600">Delete this weigh-in?</AppText>
          <Button label="Confirm delete" icon="trash" variant="danger" onPress={() => remove.mutate()} disabled={busy} />
          <Button label="Keep weigh-in" variant="secondary" onPress={() => setConfirmingDelete(false)} disabled={busy} />
        </Card>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: { gap: spacing.lg },
  card: { gap: spacing.md },
  main: { minHeight: 56 },
  dangerCard: { gap: spacing.md, borderColor: colors.danger, backgroundColor: colors.dangerSoft }
});
