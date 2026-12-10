import { NativeStackScreenProps } from "@react-navigation/native-stack";
import { StyleSheet, View } from "react-native";

import { AppText } from "@/components/AppText";
import { ChoiceCard, PhotoBanner } from "@/components/PhotoParts";
import { Screen } from "@/components/Screen";
import { colors, spacing } from "@/config/theme";
import { todayKey } from "@/services/dates";
import { mealTypeForNow } from "@/services/photoMeal";
import { usePhotoSession } from "@/store/usePhotoSession";
import { RootStackParamList } from "@/types/navigation";

type Props = NativeStackScreenProps<RootStackParamList, "PhotoUnsure">;

/** Not sure (Penpot P7). The AI asks rather than guesses, and nothing is kept. */
export function PhotoUnsureScreen({ navigation }: Props) {
  const session = usePhotoSession((state) => state.session);
  const finish = usePhotoSession((state) => state.finish);
  const mealType = session?.mealType ?? mealTypeForNow();
  const date = session?.date ?? todayKey();
  const photo = session?.source.type === "photo" ? session.source : undefined;
  const words = session?.source.type === "words" ? session.source.text : photo?.words;

  function leave(go: () => void) {
    finish();
    go();
  }

  return (
    <Screen contentStyle={styles.screen}>
      {photo ? <PhotoBanner uri={photo.previewUri} dim onClose={() => leave(() => navigation.goBack())} /> : null}
      <View style={styles.body}>
        <AppText variant="title">{photo ? "I can't tell what this is" : "I can't tell what that was"}</AppText>
        <AppText color={colors.muted}>
          {session?.unsureReason ?? "The food is hard to make out. I'd rather ask than guess."}
        </AppText>
        <View style={styles.options}>
          <ChoiceCard
            icon="chatbox-ellipses-outline"
            title="Tell me in words"
            detail="“Beef stew, about two cups”"
            featured
            onPress={() => leave(() => navigation.replace("PhotoWords", { mealType, date, ...(words ? { text: words } : {}) }))}
          />
          <ChoiceCard
            icon="camera-outline"
            title="Retake with more light"
            detail="Or from a little higher up"
            onPress={() => leave(() => navigation.replace("PhotoCapture", { mealType, date }))}
          />
          <ChoiceCard
            icon="search"
            title="Search the food list"
            detail="Works without AI"
            onPress={() => leave(() => navigation.replace("FoodSearch", { mealType, date }))}
          />
          <ChoiceCard
            icon="flash-outline"
            title="Quick add calories"
            detail="Just a number, no food"
            onPress={() => leave(() => navigation.replace("QuickAdd", { mealType, date }))}
          />
        </View>
        <AppText variant="small" color={colors.muted} style={styles.center}>
          {photo ? "Your photo was not saved." : "Nothing was saved."}
        </AppText>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 0, gap: 0 },
  body: { padding: spacing.lg, gap: spacing.lg },
  options: { gap: spacing.md },
  center: { textAlign: "center" }
});
