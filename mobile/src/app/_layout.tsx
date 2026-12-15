import "../../global.css";
import "@/i18n";

import { Inter_400Regular, Inter_500Medium, Inter_600SemiBold } from "@expo-google-fonts/inter";
import { Montserrat_600SemiBold, Montserrat_700Bold, useFonts } from "@expo-google-fonts/montserrat";
import { QueryClientProvider } from "@tanstack/react-query";
import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";

import { useAppLock } from "@/hooks/useAppLock";
import { makeQueryClient } from "@/lib/queryClient";
import { useSession } from "@/store/session";
import tokens from "@/theme/tokens";

SplashScreen.preventAutoHideAsync().catch(() => {});

/** Startup must never hang on the splash screen: if reading saved state stalls, start signed out. */
export const BOOT_TIMEOUT_MS = 8000;

export default function RootLayout() {
  const [queryClient] = useState(makeQueryClient);
  const [fontsLoaded, fontError] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Montserrat_600SemiBold,
    Montserrat_700Bold,
  });
  const status = useSession((s) => s.status);
  const hydrate = useSession((s) => s.hydrate);

  useAppLock();

  // Fonts that fail to load fall back to the system font rather than holding the splash screen forever.
  const fontsReady = fontsLoaded || !!fontError;

  useEffect(() => {
    const signOutIfStillBooting = () => {
      if (useSession.getState().status === "booting") useSession.setState({ status: "signedOut" });
    };
    const timer = setTimeout(signOutIfStillBooting, BOOT_TIMEOUT_MS);
    hydrate()
      .catch(signOutIfStillBooting)
      .finally(() => clearTimeout(timer));
    return () => clearTimeout(timer);
  }, [hydrate]);

  useEffect(() => {
    if (fontsReady && status !== "booting") SplashScreen.hideAsync().catch(() => {});
  }, [fontsReady, status]);

  // Never leave one user's cached data around for the next session.
  useEffect(() => {
    if (status === "signedOut") queryClient.clear();
  }, [status, queryClient]);

  if (!fontsReady || status === "booting") return null; // splash stays visible

  const background = tokens.color.surface.background;
  return (
    <QueryClientProvider client={queryClient}>
      <StatusBar style={status === "ready" ? "light" : "dark"} />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: background } }}>
        <Stack.Protected guard={status === "ready"}>
          <Stack.Screen name="(app)" />
        </Stack.Protected>
        {/* Linked phone: the PIN screen comes first; the auth screens stay reachable for "Forgot PIN?". */}
        <Stack.Protected guard={status === "locked"}>
          <Stack.Screen name="lock" options={{ gestureEnabled: false, animation: "fade" }} />
        </Stack.Protected>
        <Stack.Protected guard={status === "signedOut" || status === "locked"}>
          <Stack.Screen name="(auth)" />
        </Stack.Protected>
      </Stack>
    </QueryClientProvider>
  );
}
