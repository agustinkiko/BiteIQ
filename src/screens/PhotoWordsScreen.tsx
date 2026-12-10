import { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useState } from "react";
import { Pressable, StyleSheet, TextInput, View } from "react-native";

import { AppText } from "@/components/AppText";
import { Button } from "@/components/Button";
import { Card } from "@/components/Card";
import { Screen } from "@/components/Screen";
import { ScreenTitle } from "@/components/ScreenTitle";
import { noBrowserOutline } from "@/components/TextField";
import { colors, spacing } from "@/config/theme";
import { createClientId } from "@/repositories/diaryRepository";
import { mealWord } from "@/services/amounts";
import { usePhotoSession } from "@/store/usePhotoSession";
import { RootStackParamList } from "@/types/navigation";

type Props = NativeStackScreenProps<RootStackParamList, "PhotoWords">;

/** Describe a meal in words. The AI names the foods; calories still come from the food database. */
export function PhotoWordsScreen({ navigation, route }: Props) {
  const { mealType, date } = route.params;
  const [text, setText] = useState(route.params.text ?? "");
  const [error, setError] = useState<string>();
  const start = usePhotoSession((state) => state.start);

  function read() {
    const words = text.trim();
    if (words.length < 2) {
      setError("Tell me what you ate, for example “rice and chicken adobo”.");
      return;
    }
    start({ clientId: createClientId(), date, mealType, source: { type: "words", text: words } });
    navigation.navigate("PhotoReading");
  }

  return (
    <Screen contentStyle={styles.screen}>
      <ScreenTitle title="Tell me in words" onBack={() => navigation.goBack()} />
      <AppText color={colors.muted}>Name each food and about how much. You check it before it is saved.</AppText>
      <Card>
        {/* On the web a bare input paints under the card's gradient. The wrapping View lifts it above. */}
        <View>
          <TextInput
            accessibilityLabel="What did you eat?"
            value={text}
            onChangeText={setText}
            placeholder="Beef stew, about two cups"
            placeholderTextColor={colors.subtle}
            multiline
            maxLength={300}
            autoFocus
            style={[styles.input, noBrowserOutline]}
            selectionColor={colors.primary}
          />
        </View>
      </Card>
      {error ? <AppText accessibilityRole="alert" color={colors.danger}>{error}</AppText> : null}
      <Button label={`Read it for ${mealWord(mealType)}`} onPress={read} />
      <Pressable accessibilityRole="button" onPress={() => navigation.replace("FoodSearch", { mealType, date })} hitSlop={8} style={styles.center}>
        <AppText weight="700" color={colors.primary}>Search the food list instead</AppText>
      </Pressable>
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: { gap: spacing.lg },
  input: { minHeight: 96, color: colors.ink, fontSize: 17, textAlignVertical: "top" },
  center: { alignSelf: "center", paddingVertical: spacing.sm }
});
