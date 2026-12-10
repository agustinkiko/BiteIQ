import { Ionicons } from "@expo/vector-icons";
import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { StyleSheet, View } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";

import { authClient } from "@/auth/authClient";
import { AppText } from "@/components/AppText";
import { GradientFill } from "@/components/GradientFill";
import { PressableScale } from "@/components/motion";
import { featureFlags } from "@/config/features";
import { colors, elevation, fonts, gradients, motion } from "@/config/theme";
import { snapRoute, useAiSettings, usePhotoQueueLifecycle } from "@/hooks/usePhotoLogging";
import { useOfflineDiaryLifecycle } from "@/hooks/useServerDayLog";
import { AiSettings, aiKeys } from "@/repositories/aiRepository";
import { AiSettingsScreen } from "@/screens/AiSettingsScreen";
import { AssistantActivityScreen } from "@/screens/AssistantActivityScreen";
import { AssistantsScreen } from "@/screens/AssistantsScreen";
import { BarcodeScreen } from "@/screens/BarcodeScreen";
import { CheckInScreen } from "@/screens/CheckInScreen";
import { DeleteAccountScreen } from "@/screens/DeleteAccountScreen";
import { DiaryScreen } from "@/screens/DiaryScreen";
import { ExerciseScreen } from "@/screens/ExerciseScreen";
import { FoodDetailScreen } from "@/screens/FoodDetailScreen";
import { FoodSearchScreen } from "@/screens/FoodSearchScreen";
import { FoodSourcesScreen } from "@/screens/FoodSourcesScreen";
import { GoalsScreen } from "@/screens/GoalsScreen";
import { HomeScreen } from "@/screens/HomeScreen";
import { HouseholdScreen } from "@/screens/HouseholdScreen";
import { JoinKitchenScreen } from "@/screens/JoinKitchenScreen";
import { MealDetailScreen } from "@/screens/MealDetailScreen";
import { MoreScreen } from "@/screens/MoreScreen";
import { NewPotScreen } from "@/screens/NewPotScreen";
import { NewRecipeScreen } from "@/screens/NewRecipeScreen";
import { NoAiScreen } from "@/screens/NoAiScreen";
import { NutritionScreen } from "@/screens/NutritionScreen";
import { OnboardingScreen } from "@/screens/OnboardingScreen";
import { PhotoCaptureScreen } from "@/screens/PhotoCaptureScreen";
import { PhotoCheckScreen } from "@/screens/PhotoCheckScreen";
import { PhotoFixScreen } from "@/screens/PhotoFixScreen";
import { PhotoQueueScreen } from "@/screens/PhotoQueueScreen";
import { PhotoReadingScreen } from "@/screens/PhotoReadingScreen";
import { PhotoUnsureScreen } from "@/screens/PhotoUnsureScreen";
import { PhotoWordsScreen } from "@/screens/PhotoWordsScreen";
import { PotShareScreen } from "@/screens/PotShareScreen";
import { ProgressScreen } from "@/screens/ProgressScreen";
import { QuickAddScreen } from "@/screens/QuickAddScreen";
import { RecipePortionScreen } from "@/screens/RecipePortionScreen";
import { RecipesScreen } from "@/screens/RecipesScreen";
import { WeighInScreen } from "@/screens/WeighInScreen";
import { todayKey } from "@/services/dates";
import { mealTypeForNow } from "@/services/meals";
import { useAppStore } from "@/store/useAppStore";
import { MealType } from "@/types/domain";
import { MainTabParamList, RootStackParamList } from "@/types/navigation";

const Stack = createNativeStackNavigator<RootStackParamList>();
const Tabs = createBottomTabNavigator<MainTabParamList>();

export function AppNavigator() {
  const onboarded = useAppStore((state) => state.hasCompletedOnboarding);
  const session = authClient.useSession();
  const userId = session.data?.user.id;
  useOfflineDiaryLifecycle(userId);
  usePhotoQueueLifecycle(userId);

  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      {!onboarded ? <Stack.Screen name="Onboarding" component={OnboardingScreen} /> : null}
      <Stack.Screen name="MainTabs" component={MainTabs} />
      <Stack.Screen name="FoodSearch" component={FoodSearchScreen} options={{ animation: "slide_from_bottom" }} />
      <Stack.Screen name="FoodDetail" component={FoodDetailScreen} />
      <Stack.Screen name="QuickAdd" component={QuickAddScreen} />
      <Stack.Screen name="PhotoCapture" component={PhotoCaptureScreen} options={{ animation: "slide_from_bottom" }} />
      <Stack.Screen name="PhotoReading" component={PhotoReadingScreen} />
      <Stack.Screen name="PhotoCheck" component={PhotoCheckScreen} />
      <Stack.Screen name="PhotoFix" component={PhotoFixScreen} options={{ animation: "slide_from_bottom" }} />
      <Stack.Screen name="PhotoUnsure" component={PhotoUnsureScreen} />
      <Stack.Screen name="PhotoWords" component={PhotoWordsScreen} />
      <Stack.Screen name="PhotoQueue" component={PhotoQueueScreen} />
      <Stack.Screen name="NoAi" component={NoAiScreen} />
      <Stack.Screen name="Barcode" component={BarcodeScreen} />
      <Stack.Screen name="AiSettings" component={AiSettingsScreen} />
      <Stack.Screen name="MealDetail" component={MealDetailScreen} />
      <Stack.Screen name="Nutrition" component={NutritionScreen} />
      {featureFlags.exercise.enabled ? <Stack.Screen name="Exercise" component={ExerciseScreen} /> : null}
      <Stack.Screen name="Goals" component={GoalsScreen} />
      <Stack.Screen name="Assistants" component={AssistantsScreen} />
      <Stack.Screen name="AssistantActivity" component={AssistantActivityScreen} />
      <Stack.Screen name="Household" component={HouseholdScreen} />
      <Stack.Screen name="JoinKitchen" component={JoinKitchenScreen} />
      <Stack.Screen name="Recipes" component={RecipesScreen} />
      <Stack.Screen name="NewRecipe" component={NewRecipeScreen} />
      <Stack.Screen name="RecipePortion" component={RecipePortionScreen} />
      <Stack.Screen name="NewPot" component={NewPotScreen} />
      <Stack.Screen name="PotShare" component={PotShareScreen} />
      <Stack.Screen name="WeighIn" component={WeighInScreen} />
      <Stack.Screen name="CheckIn" component={CheckInScreen} />
      <Stack.Screen name="FoodSources" component={FoodSourcesScreen} />
      <Stack.Screen name="DeleteAccount" component={DeleteAccountScreen} />
    </Stack.Navigator>
  );
}

function MainTabs() {
  // Loaded here so Snap knows at once whether to open the camera or P9.
  useAiSettings();
  const queryClient = useQueryClient();
  const userId = authClient.useSession().data?.user.id;

  return (
    <Tabs.Navigator
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.subtle,
        tabBarShowLabel: true,
        tabBarLabel: tabLabel(route.name),
        tabBarLabelStyle: {
          fontFamily: fonts["500"],
          fontSize: 11
        },
        tabBarStyle: {
          backgroundColor: colors.surface,
          borderTopColor: colors.border,
          height: 72,
          paddingBottom: 10,
          paddingTop: 8,
          ...elevation.card
        },
        tabBarIcon: ({ focused }) => <TabIcon name={tabIcon(route.name, focused)} color={focused ? colors.primary : colors.subtle} focused={focused} />
      })}
    >
      <Tabs.Screen name="Home" component={HomeScreen} />
      <Tabs.Screen name="Diary" component={DiaryScreen} />
      <Tabs.Screen
        name="Snap"
        component={SnapPlaceholder}
        options={({ navigation }) => ({
          tabBarLabel: "",
          tabBarButton: () => (
            <SnapButton onPress={() => openSnap(navigation, queryClient.getQueryData<AiSettings>(aiKeys.settings(userId)))} />
          )
        })}
      />
      <Tabs.Screen name="Progress" component={ProgressScreen} />
      <Tabs.Screen name="More" component={MoreScreen} />
    </Tabs.Navigator>
  );
}

/**
 * Snap opens the camera when an AI model is set up, and P9 when photo
 * logging is off. Search stays one tap away on every meal card.
 */
function openSnap(navigation: TabNavigation, settings: AiSettings | undefined) {
  const { selectedDate } = useAppStore.getState();
  navigation.getParent()?.navigate(snapRoute(settings), { mealType: mealTypeForNow(), date: selectedDate || todayKey() });
}

type TabNavigation = {
  getParent: () =>
    | { navigate: (route: "PhotoCapture" | "NoAi", params: { mealType: MealType; date: string }) => void }
    | undefined;
};

/** Line icons, as in the design; the current tab tints to the brand color. */
function tabIcon(route: keyof MainTabParamList, _focused: boolean): keyof typeof Ionicons.glyphMap {
  if (route === "Home") return "home-outline";
  if (route === "Diary") return "book-outline";
  if (route === "Snap") return "camera-outline";
  if (route === "Progress") return "stats-chart-outline";
  return "person-outline";
}

/** The active tab's icon pops up a touch when it becomes current. */
function TabIcon({ name, color, focused }: { name: keyof typeof Ionicons.glyphMap; color: string; focused: boolean }) {
  const active = useSharedValue(focused ? 1 : 0);

  useEffect(() => {
    active.value = withSpring(focused ? 1 : 0, motion.settle);
  }, [active, focused]);

  const iconStyle = useAnimatedStyle(() => ({ transform: [{ translateY: -active.value * 1.5 }, { scale: 1 + active.value * 0.06 }] }));

  return (
    <Animated.View style={[styles.tabIcon, iconStyle]}>
      <Ionicons name={name} size={23} color={color} />
    </Animated.View>
  );
}

function tabLabel(route: keyof MainTabParamList) {
  if (route === "Home") return "Today";
  if (route === "Diary") return "Diary";
  if (route === "Progress") return "Progress";
  if (route === "More") return "Me";
  return "";
}

function SnapPlaceholder() {
  return null;
}

/** The biggest button in the app: a raised gradient circle, one thumb reach from any tab. */
function SnapButton({ onPress }: { onPress: () => void }) {
  return (
    <View style={styles.addButtonWrap}>
      <PressableScale accessibilityRole="button" accessibilityLabel="Snap a meal" onPress={onPress} pressedScale={0.9} style={styles.addButton}>
        <GradientFill gradient={gradients.action} fill />
        <Ionicons name="camera-outline" size={28} color={colors.onPrimary} />
      </PressableScale>
      <AppText variant="tiny" weight="700" color={colors.primary}>
        Snap
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  addButtonWrap: {
    flex: 1,
    alignItems: "center",
    justifyContent: "flex-end",
    paddingBottom: 12
  },
  addButton: {
    width: 62,
    height: 62,
    marginTop: -30,
    marginBottom: 2,
    borderRadius: 31,
    borderWidth: 4,
    borderColor: colors.surface,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.primary,
    ...elevation.raised
  },
  tabIcon: {
    width: 40,
    height: 28,
    alignItems: "center",
    justifyContent: "center"
  }
});
