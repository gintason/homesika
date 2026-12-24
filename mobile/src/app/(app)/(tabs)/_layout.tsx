import { Ionicons } from "@expo/vector-icons";
import { Tabs } from "expo-router";
import type { ComponentProps } from "react";
import { useTranslation } from "react-i18next";
import { View, type ColorValue } from "react-native";

import tokens from "@/theme/tokens";

type IconName = ComponentProps<typeof Ionicons>["name"];

/** Filled icon in a soft pill when the tab is active, outline otherwise (the label always shows too). */
const icon = (name: string) => {
  const Icon = ({ color, focused }: { color: ColorValue; size: number; focused: boolean }) => (
    <View
      style={{
        paddingHorizontal: 14,
        paddingVertical: 3,
        borderRadius: tokens.radius.pill,
        backgroundColor: focused ? tokens.color.primary[50] : "transparent",
      }}
    >
      <Ionicons name={(focused ? name : `${name}-outline`) as IconName} size={22} color={typeof color === "number" ? undefined : (color ?? undefined)} />
    </View>
  );
  Icon.displayName = `TabIcon(${name})`;
  return Icon;
};

export default function TabsLayout() {
  const { t } = useTranslation();
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: tokens.color.primary[700],
        tabBarInactiveTintColor: tokens.color.ink[600],
        tabBarLabelStyle: { fontFamily: "Inter_600SemiBold", fontSize: tokens.font.size.xs, marginTop: 2 },
        tabBarItemStyle: { paddingTop: 6 },
        tabBarStyle: {
          backgroundColor: tokens.color.surface.card,
          borderTopColor: tokens.color.surface.line,
          minHeight: 64,
          shadowColor: tokens.color.primary[800],
          shadowOpacity: 0.08,
          shadowRadius: 12,
          shadowOffset: { width: 0, height: -4 },
          elevation: 8,
        },
      }}
    >
      <Tabs.Screen name="index" options={{ title: t("tabs.home"), tabBarIcon: icon("home") }} />
      <Tabs.Screen name="charges" options={{ title: t("tabs.charges"), tabBarIcon: icon("receipt") }} />
      <Tabs.Screen name="payments" options={{ title: t("tabs.payments"), tabBarIcon: icon("card") }} />
      <Tabs.Screen name="help" options={{ title: t("tabs.help"), tabBarIcon: icon("chatbubbles") }} />
      <Tabs.Screen name="profile" options={{ title: t("tabs.profile"), tabBarIcon: icon("person-circle") }} />
    </Tabs>
  );
}
