import type { ViewStyle } from "react-native";

/**
 * Shadows as plain React Native styles, NOT Tailwind `shadow-*` classes. Those are built on CSS variables,
 * and when a class change adds one (e.g. a button switching from ghost to primary) NativeWind swaps the
 * component's internals at runtime, which crashed the app in development ("Couldn't find a navigation context").
 */
export const elevation = {
  sm: {
    shadowColor: "#0B2B63",
    shadowOpacity: 0.06,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 1,
  },
  md: {
    shadowColor: "#0B2B63",
    shadowOpacity: 0.16,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 4,
  },
} satisfies Record<string, ViewStyle>;
