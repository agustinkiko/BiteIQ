import { Ionicons } from "@expo/vector-icons";
import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { useEffect } from "react";
import { StyleSheet, View } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";

import { authClient } from "@/auth/authClient";
import { AppText } from "@/components/AppText";
import { GradientFill } from "@/components/GradientFill";
import { PressableScale } from "@/components/motion";
import { featureFlags } from "@/config/features";
import { colors, elevation, fonts, gradients, motion } from "@/config/theme";
import { useOfflineDiaryLifecycle } from "@/hooks/useServerDayLog";
import { AddMealScreen } from "@/screens/AddMealScreen";
import { AIReviewScreen } from "@/screens/AIReviewScreen";
import { AssistantActivityScreen } from "@/screens/AssistantActivityScreen";
import { AssistantScreen } from "@/screens/AssistantScreen";
import { AssistantsScreen } from "@/screens/AssistantsScreen";
import { CheckInScreen } from "@/screens/CheckInScreen";
import { DiaryScreen } from "@/screens/DiaryScreen";
import { ExerciseScreen } from "@/screens/ExerciseScreen";
import { FoodDetailScreen } from "@/screens/FoodDetailScreen";
import { FoodSearchScreen } from "@/screens/FoodSearchScreen";
import { GoalsScreen } from "@/screens/GoalsScreen";
import { HomeScreen } from "@/screens/HomeScreen";
import { HouseholdScreen } from "@/screens/HouseholdScreen";
import { JoinKitchenScreen } from "@/screens/JoinKitchenScreen";
import { MealDetailScreen } from "@/screens/MealDetailScreen";
import { MoreScreen } from "@/screens/MoreScreen";
import { NewPotScreen } from "@/screens/NewPotScreen";
import { NewRecipeScreen } from "@/screens/NewRecipeScreen";
import { NutritionScreen } from "@/screens/NutritionScreen";
import { OnboardingScreen } from "@/screens/OnboardingScreen";
import { PotShareScreen } from "@/screens/PotShareScreen";
import { ProgressScreen } from "@/screens/ProgressScreen";
import { QuickAddScreen } from "@/screens/QuickAddScreen";
import { RecipePortionScreen } from "@/screens/RecipePortionScreen";
import { RecipesScreen } from "@/screens/RecipesScreen";
import { SettingsScreen } from "@/screens/SettingsScreen";
import { WeighInScreen } from "@/screens/WeighInScreen";
import { todayKey } from "@/services/dates";
import { mealTypeForNow } from "@/services/meals";
import { useAppStore } from "@/store/useAppStore";
import { MainTabParamList, RootStackParamList } from "@/types/navigation";

const Stack = createNativeStackNavigator<RootStackParamList>();
const Tabs = createBottomTabNavigator<MainTabParamList>();

export function AppNavigator() {
  const onboarded = useAppStore((state) => state.hasCompletedOnboarding);
  const session = authClient.useSession();
  const userId = session.data?.user.id;
  useOfflineDiaryLifecycle(userId);

  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      {!onboarded ? <Stack.Screen name="Onboarding" component={OnboardingScreen} /> : null}
      <Stack.Screen name="MainTabs" component={MainTabs} />
      <Stack.Screen name="FoodSearch" component={FoodSearchScreen} options={{ animation: "slide_from_bottom" }} />
      <Stack.Screen name="FoodDetail" component={FoodDetailScreen} />
      <Stack.Screen name="QuickAdd" component={QuickAddScreen} />
      {featureFlags.mealPhoto.enabled || featureFlags.barcode.enabled || featureFlags.label.enabled || featureFlags.voice.enabled || featureFlags.naturalLanguageAi.enabled ? (
        <Stack.Screen name="AddMeal" component={AddMealScreen} />
      ) : null}
      {featureFlags.naturalLanguageAi.enabled ? <Stack.Screen name="AIReview" component={AIReviewScreen} /> : null}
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
      {featureFlags.naturalLanguageAi.enabled ? <Stack.Screen name="Assistant" component={AssistantScreen} /> : null}
      {featureFlags.aiProviderConfig.enabled ? <Stack.Screen name="Settings" component={SettingsScreen} /> : null}
    </Stack.Navigator>
  );
}

function MainTabs() {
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
        name="AddCapture"
        component={AddCapturePlaceholder}
        options={({ navigation }) => ({
          tabBarLabel: "",
          tabBarButton: () => <CenterAddButton onPress={() => openLogging(navigation)} />
        })}
      />
      <Tabs.Screen name="Progress" component={ProgressScreen} />
      <Tabs.Screen name="More" component={MoreScreen} />
    </Tabs.Navigator>
  );
}

/**
 * The center button drops straight into food search for whichever meal slot
 * fits the time of day — the fastest path to a logged food. AI capture is one
 * tap deeper, from the chips at the top of search.
 */
function openLogging(navigation: any) {
  const { selectedDate } = useAppStore.getState();
  const date = selectedDate || todayKey();
  const mealType = mealTypeForNow();
  navigation.getParent()?.navigate("FoodSearch", {
    mealType,
    date
  });
}

/** Line icons, as in the design; the current tab tints to the brand color. */
function tabIcon(route: keyof MainTabParamList, _focused: boolean): keyof typeof Ionicons.glyphMap {
  if (route === "Home") return "home-outline";
  if (route === "Diary") return "book-outline";
  if (route === "AddCapture") return "add";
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

function AddCapturePlaceholder() {
  return null;
}

/** The biggest button in the app: a raised gradient circle, one thumb reach from any tab. */
function CenterAddButton({ onPress }: { onPress: () => void }) {
  return (
    <View style={styles.addButtonWrap}>
      <PressableScale accessibilityRole="button" accessibilityLabel="Log food" onPress={onPress} pressedScale={0.9} style={styles.addButton}>
        <GradientFill gradient={gradients.action} fill />
        <Ionicons name="add" size={30} color={colors.onPrimary} />
      </PressableScale>
      <AppText variant="tiny" weight="700" color={colors.primary}>
        Log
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
