import Constants, { ExecutionEnvironment } from "expo-constants";
import type * as NotificationsModule from "expo-notifications";
import { Platform } from "react-native";

/**
 * Expo Go on Android has no push support, and merely importing expo-notifications there crashes the app
 * ("Cannot find native module 'ExpoTopicSubscriptionModule'"). Load it only where it works: development
 * and store builds, and iOS. Alerts still reach people by SMS when push is unavailable.
 */
export function pushSupported(): boolean {
  return !(Platform.OS === "android" && Constants.executionEnvironment === ExecutionEnvironment.StoreClient);
}

/** The expo-notifications module, or null where it can't load. (require() caches it after the first load.) */
export function notifications(): typeof NotificationsModule | null {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return pushSupported() ? (require("expo-notifications") as typeof NotificationsModule) : null;
}
