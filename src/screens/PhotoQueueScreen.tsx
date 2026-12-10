import { Ionicons } from "@expo/vector-icons";
import { NativeStackScreenProps } from "@react-navigation/native-stack";
import { Image, Pressable, StyleSheet, View } from "react-native";

import { authClient } from "@/auth/authClient";
import { AppText } from "@/components/AppText";
import { Card } from "@/components/Card";
import { ChoiceCard } from "@/components/PhotoParts";
import { Overline } from "@/components/Overline";
import { Screen } from "@/components/Screen";
import { ScreenTitle } from "@/components/ScreenTitle";
import { colors, radius, spacing } from "@/config/theme";
import { mealWord } from "@/services/amounts";
import { formatTime } from "@/services/dates";
import { mealLabel } from "@/services/photoMeal";
import { QueuedPhoto, usePhotoQueue } from "@/store/usePhotoQueue";
import { usePhotoSession } from "@/store/usePhotoSession";
import { RootStackParamList } from "@/types/navigation";

type Props = NativeStackScreenProps<RootStackParamList, "PhotoQueue">;

const NO_PHOTOS: QueuedPhoto[] = [];

/** Offline photos (Penpot P8). Photos wait on this phone and are read when it is back online. */
export function PhotoQueueScreen({ navigation, route }: Props) {
  const { mealType, date } = route.params;
  const userId = authClient.useSession().data?.user.id;
  const photos = usePhotoQueue((state) => (userId ? state.photosByUser[userId] : undefined) ?? NO_PHOTOS);
  const start = usePhotoSession((state) => state.start);
  const setReading = usePhotoSession((state) => state.setReading);
  const waiting = photos.filter((photo) => photo.status === "waiting").length;

  function open(photo: QueuedPhoto) {
    if (!userId) return;
    if (photo.status === "failed") {
      usePhotoQueue.getState().update(userId, photo.clientId, { status: "waiting", error: undefined });
      return;
    }
    if (!photo.reading) return;
    start({
      clientId: photo.clientId,
      date: photo.date,
      mealType: photo.mealType,
      queuedClientId: photo.clientId,
      source: { type: "photo", kind: "meal", image: "", thumbnail: photo.thumbnail, previewUri: dataUrl(photo.thumbnail), ...(photo.words ? { words: photo.words } : {}) }
    });
    setReading(photo.reading);
    if (photo.status === "unsure") {
      // Nothing was kept for an unsure photo, so it leaves the queue.
      usePhotoQueue.getState().remove(userId, photo.clientId);
      navigation.navigate("PhotoUnsure");
    } else {
      navigation.navigate("PhotoCheck");
    }
  }

  return (
    <Screen contentStyle={styles.screen}>
      <ScreenTitle title={`Add to ${mealWord(mealType)}`} onBack={() => navigation.goBack()} />

      {waiting > 0 ? (
        <View style={styles.offline}>
          <View style={styles.offlineIcon}>
            <Ionicons name="cloud-offline-outline" size={24} color={colors.ink} />
          </View>
          <View style={styles.flex}>
            <AppText weight="700">You're offline</AppText>
            <AppText variant="small" color={colors.muted}>Photos wait here. I'll read them when you're back.</AppText>
          </View>
        </View>
      ) : null}

      {photos.length > 0 ? (
        <View style={styles.section}>
          <Overline>{`Waiting · ${photos.length} ${photos.length === 1 ? "photo" : "photos"}`}</Overline>
          {photos.map((photo) => (
            <QueueRow
              key={photo.clientId}
              photo={photo}
              onOpen={() => open(photo)}
              onRemove={() => userId && usePhotoQueue.getState().remove(userId, photo.clientId)}
            />
          ))}
        </View>
      ) : (
        <AppText color={colors.muted}>No photos are waiting.</AppText>
      )}

      <View style={styles.section}>
        <Overline>Or log it now · from this phone</Overline>
        <ChoiceCard icon="search" title="Search your recent foods" detail="Saved here until you're back online" onPress={() => navigation.navigate("FoodSearch", { mealType, date })} />
        <ChoiceCard icon="flash-outline" title="Quick add calories" detail="Just a number, no food" onPress={() => navigation.navigate("QuickAdd", { mealType, date })} />
      </View>
    </Screen>
  );
}

function QueueRow({ photo, onOpen, onRemove }: { photo: QueuedPhoto; onOpen: () => void; onRemove: () => void }) {
  const status = statusLine(photo);
  const actionable = photo.status !== "waiting";
  return (
    <Card style={styles.row}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${mealLabel(photo.mealType)} · ${formatTime(photo.createdAt)}: ${status}`}
        accessibilityState={{ disabled: !actionable }}
        disabled={!actionable}
        onPress={onOpen}
        style={styles.rowMain}
      >
        <Image source={{ uri: dataUrl(photo.thumbnail) }} style={styles.thumb} accessibilityIgnoresInvertColors />
        <View style={styles.flex}>
          <AppText weight="700">{`${mealLabel(photo.mealType)} · ${formatTime(photo.createdAt)}`}</AppText>
          <AppText variant="small" color={photo.status === "failed" ? colors.danger : colors.muted}>{status}</AppText>
        </View>
        <Ionicons
          name={photo.status === "waiting" ? "time-outline" : photo.status === "failed" ? "refresh" : "chevron-forward"}
          size={20}
          color={colors.subtle}
        />
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel="Remove this photo" hitSlop={10} onPress={onRemove}>
        <Ionicons name="trash-outline" size={18} color={colors.subtle} />
      </Pressable>
    </Card>
  );
}

function statusLine(photo: QueuedPhoto): string {
  if (photo.status === "waiting") return "Will be read when online";
  if (photo.status === "ready") return "Read. Tap to check it";
  if (photo.status === "unsure") return "Could not tell. Tap for other ways";
  return `${photo.error ?? "Not read."} Tap to try again`;
}

function dataUrl(base64: string): string {
  return `data:image/jpeg;base64,${base64}`;
}

const styles = StyleSheet.create({
  screen: { gap: spacing.lg },
  flex: { flex: 1, minWidth: 0 },
  section: { gap: spacing.md },
  offline: { flexDirection: "row", alignItems: "center", gap: spacing.md, padding: spacing.lg, borderRadius: radius.lg, backgroundColor: colors.surfaceRaised },
  offlineIcon: { width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center", backgroundColor: colors.surface },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingVertical: spacing.md },
  rowMain: { flex: 1, flexDirection: "row", alignItems: "center", gap: spacing.md },
  thumb: { width: 48, height: 48, borderRadius: radius.md, backgroundColor: colors.surfaceRaised }
});
