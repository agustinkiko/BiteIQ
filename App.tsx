// React Native 0.74 throws on URL.origin, URL.host and URLSearchParams.get.
import "react-native-url-polyfill/auto";
import "react-native-gesture-handler";

import { DMSans_400Regular, DMSans_500Medium, DMSans_600SemiBold, DMSans_700Bold } from "@expo-google-fonts/dm-sans";
import { Fraunces_600SemiBold } from "@expo-google-fonts/fraunces";
import { useFonts } from "expo-font";
import { DefaultTheme, NavigationContainer, Theme } from "@react-navigation/native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StatusBar } from "expo-status-bar";
import { PropsWithChildren, useMemo } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { currentApprovalRequestId } from "@/auth/approvalLink";
import { AuthGate } from "@/auth/AuthGate";
import { colors } from "@/config/theme";
import { AppNavigator } from "@/navigation/AppNavigator";
import { ApproveAccessScreen } from "@/screens/ApproveAccessScreen";
import { captureInviteFromUrl } from "@/services/inviteLink";
import { useAppStore } from "@/store/useAppStore";
import { useOfflineStore } from "@/store/useOfflineStore";

// An invite link opens the web app at /join/<token>. Keep the token, show "/".
captureInviteFromUrl();

/** Keeps navigator backgrounds on-palette during screen transitions. */
const navigationTheme: Theme = {
  ...DefaultTheme,
  colors: {
    ...DefaultTheme.colors,
    primary: colors.primary,
    background: colors.background,
    card: colors.backgroundElevated,
    text: colors.ink,
    border: colors.border,
    notification: colors.accent
  }
};

export default function App() {
  const queryClient = useMemo(() => new QueryClient(), []);
  const approvalRequestId = useMemo(currentApprovalRequestId, []);

  return (
    <QueryClientProvider client={queryClient}>
      <SafeAreaProvider>
        <NavigationContainer theme={navigationTheme} documentTitle={{ formatter: () => "OpenBowl" }}>
          <StatusBar style="dark" backgroundColor={colors.background} />
          <FontGate>
            <AppReadyGate>
              <AuthGate>
                {approvalRequestId ? <ApproveAccessScreen requestId={approvalRequestId} /> : <AppNavigator />}
              </AuthGate>
            </AppReadyGate>
          </FontGate>
        </NavigationContainer>
      </SafeAreaProvider>
    </QueryClientProvider>
  );
}

/**
 * Fonts ship in the bundle, so this resolves almost immediately. A load
 * failure falls through to system fonts rather than blocking the app.
 */
function FontGate({ children }: PropsWithChildren) {
  const [fontsLoaded, fontError] = useFonts({
    DMSans_400Regular,
    DMSans_500Medium,
    DMSans_600SemiBold,
    DMSans_700Bold,
    Fraunces_600SemiBold
  });
  if (fontsLoaded || fontError) return <>{children}</>;
  return <View style={styles.splash} />;
}

export function AppReadyGate({ children }: PropsWithChildren) {
  // Both stores use AsyncStorage. Subscribing to both prevents a cold-start
  // diary query from racing ahead of its cached day and queued creates.
  const hasAppHydrated = useAppStore((state) => state.hasHydrated);
  const hasOfflineHydrated = useOfflineStore((state) => state.hasHydrated);
  if (hasAppHydrated && hasOfflineHydrated) return <>{children}</>;
  return (
    <View style={styles.splash} accessibilityLabel="Loading saved data">
      <ActivityIndicator color={colors.primary} size="large" />
    </View>
  );
}

const styles = StyleSheet.create({
  splash: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.background
  }
});
