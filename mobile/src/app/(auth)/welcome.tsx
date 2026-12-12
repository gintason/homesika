import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { router } from "expo-router";
import { useTranslation } from "react-i18next";
import { Pressable, View } from "react-native";

import { Button, Screen, Text } from "@/components";
import { LANGUAGES } from "@/i18n";
import { useSession } from "@/store/session";
import tokens from "@/theme/tokens";

const logo = require("../../../assets/homesika-logo.png");

export default function Welcome() {
  const { t } = useTranslation();
  const language = useSession((s) => s.language);
  const setLanguage = useSession((s) => s.setLanguage);

  return (
    <Screen
      footer={
        <View className="gap-3">
          <Button title={t("welcome.getStarted")} onPress={() => router.push("/register")} />
          <Button title={t("welcome.haveAccount")} variant="secondary" onPress={() => router.push("/login")} />
        </View>
      }
    >
      <View className="flex-1 justify-center gap-7">
        <View className="items-center">
          <Image source={logo} style={{ width: 220, height: 161 }} contentFit="contain" accessibilityLabel="Homesika" />
        </View>
        <View className="gap-2">
          <Text variant="title" className="text-center text-primary-800" accessibilityRole="header">
            {t("welcome.title")}
          </Text>
          <View className="h-1 w-10 self-center rounded-pill bg-gold-400" />
          <Text className="text-center text-ink-600">{t("welcome.subtitle")}</Text>
        </View>
        <View className="gap-3">
          {(
            [
              ["wallet-outline", "welcome.point1"],
              ["construct-outline", "welcome.point2"],
              ["shield-checkmark-outline", "welcome.point3"],
            ] as const
          ).map(([icon, key]) => (
            <View key={key} className="flex-row items-center gap-3">
              <View className="h-9 w-9 items-center justify-center rounded-lg bg-primary-50">
                <Ionicons name={icon} size={18} color={tokens.color.primary[600]} />
              </View>
              <Text className="flex-1 text-ink-800">{t(key)}</Text>
            </View>
          ))}
        </View>
        <View className="flex-row self-center rounded-pill border border-surface-line bg-surface-muted p-1" accessibilityRole="radiogroup">
          {LANGUAGES.map((l) => {
            const selected = language === l.code;
            return (
              <Pressable
                key={l.code}
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                accessibilityLabel={t(`language.${l.code}`)}
                onPress={() => setLanguage(l.code)}
                className={`min-h-11 min-w-[112px] items-center justify-center rounded-pill px-4 ${selected ? "bg-primary-700" : "bg-transparent"}`}
              >
                <Text variant="label" className={`text-sm ${selected ? "text-white" : "text-ink-600"}`}>
                  {t(`language.${l.code}`)}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    </Screen>
  );
}
