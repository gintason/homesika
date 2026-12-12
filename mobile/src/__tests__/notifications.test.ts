import Constants, { ExecutionEnvironment } from "expo-constants";
import { Platform } from "react-native";

import { notifications, pushSupported } from "@/lib/notifications";
import { registerForPush } from "@/lib/push";

// Expo Go on Android crashes if expo-notifications is even imported, so it must load lazily.
describe("notifications loader", () => {
  const original = { os: Platform.OS, env: Constants.executionEnvironment };
  const as = (os: string, env: ExecutionEnvironment | undefined) => {
    Object.defineProperty(Platform, "OS", { value: os, configurable: true });
    Object.defineProperty(Constants, "executionEnvironment", { value: env, configurable: true });
  };
  afterEach(() => as(original.os, original.env));

  it("does not load push in Expo Go on Android, and registration reports unavailable", async () => {
    as("android", ExecutionEnvironment.StoreClient);
    expect(pushSupported()).toBe(false);
    expect(notifications()).toBeNull();
    await expect(registerForPush({ alerts: "Alerts", updates: "Updates" })).resolves.toBe("unavailable");
  });

  it("loads push in a real Android build and on iOS Expo Go", () => {
    as("android", ExecutionEnvironment.Bare);
    expect(pushSupported()).toBe(true);
    expect(notifications()).not.toBeNull();
    as("ios", ExecutionEnvironment.StoreClient);
    expect(pushSupported()).toBe(true);
    expect(notifications()).not.toBeNull();
  });
});
