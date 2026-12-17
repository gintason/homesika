import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { router } from "expo-router";
import { useTranslation } from "react-i18next";
import { Pressable, View } from "react-native";
import Animated, { FadeIn, FadeInDown } from "react-native-reanimated";

import { Button, Screen, Text } from "@/components";
import { LANGUAGES } from "@/i18n";
import { useSession } from "@/store/session";
import tokens from "@/theme/tokens";

const logo = require("../../../assets/homesika-logo.png");

const POINTS = [
  ["wallet-outline", "welcome.point1"],
  ["construct-outline", "welcome.point2"],
  ["shield-checkmark-outline", "welcome.point3"],
] as const;

/**
 * Entrance animation: each block fades up in turn. Reanimated skips it when the phone's "reduce motion"
 * setting is on. Animated wrappers carry no className (NativeWind styles go on the plain Views inside).
 */
const rise = (step: number) => FadeInDown.delay(120 + step * 110).duration(520);

export default function Welcome() {
  const { t } = useTranslation();
  const language = useSession((s) => s.language);
  const setLanguage = useSession((s) => s.setLanguage);

  return (
    <Screen
      footer={
        <Animated.View entering={rise(7)}>
          <View className="gap-3">
            <Button title={t("welcome.getStarted")} onPress={() => router.push("/register")} />
            <Button title={t("welcome.haveAccount")} variant="secondary" onPress={() => router.push("/login")} />
          </View>
        </Animated.View>
      }
    >
      <View className="flex-1 justify-center gap-6 py-2">
        <Animated.View entering={FadeIn.duration(600)}>
          <View className="items-center">
            <Image source={logo} style={{ width: 150, height: 110 }} contentFit="contain" accessibilityLabel="Homesika" />
          </View>
        </Animated.View>

        <View className="items-center gap-3">
          <Animated.View entering={rise(1)}>
            <View className="rounded-pill bg-primary-50 px-3 py-1">
              <Text variant="caption" className="font-semibold uppercase text-primary-700" style={{ letterSpacing: 1 }}>
                {t("welcome.eyebrow")}
              </Text>
            </View>
          </Animated.View>
          <Animated.View entering={rise(2)}>
            <Text variant="display" className="text-center text-primary-800" accessibilityRole="header">
              {t("welcome.title")}
            </Text>
          </Animated.View>
          <Animated.View entering={rise(3)}>
            <View className="h-1 w-12 rounded-pill bg-gold-400" />
          </Animated.View>
          <Animated.View entering={rise(4)}>
            <Text className="px-2 text-center text-lg text-ink-700">{t("welcome.subtitle")}</Text>
          </Animated.View>
        </View>

        <Animated.View entering={rise(5)}>
          <View className="rounded-xl border border-surface-line bg-surface-card px-4">
            {POINTS.map(([icon, key], i) => (
              <View
                key={key}
                className={`min-h-14 flex-row items-center gap-3 py-3 ${i < POINTS.length - 1 ? "border-b border-surface-line" : ""}`}
              >
                <View className="h-9 w-9 items-center justify-center rounded-lg bg-primary-50">
                  <Ionicons name={icon} size={18} color={tokens.color.primary[600]} />
                </View>
                <Text className="flex-1 text-ink-800">{t(key)}</Text>
                <Ionicons name="checkmark-circle" size={18} color={tokens.color.gold[400]} />
              </View>
            ))}
          </View>
        </Animated.View>

        <Animated.View entering={rise(6)}>
          <View className="flex-row items-center justify-center gap-3">
            <Ionicons name="language-outline" size={18} color={tokens.color.ink[600]} />
            <View
              className="flex-row rounded-pill border border-surface-line bg-surface-muted p-1"
              accessibilityRole="radiogroup"
              accessibilityLabel={t("welcome.language")}
            >
              {LANGUAGES.map((l) => {
                const selected = language === l.code;
                return (
                  <Pressable
                    key={l.code}
                    accessibilityRole="radio"
                    accessibilityState={{ selected }}
                    accessibilityLabel={t(`language.${l.code}`)}
                    onPress={() => setLanguage(l.code)}
                    className={`min-h-11 min-w-[96px] items-center justify-center rounded-pill px-4 ${selected ? "bg-primary-700" : "bg-transparent"}`}
                  >
                    <Text variant="label" className={`text-sm ${selected ? "text-white" : "text-ink-600"}`}>
                      {t(`language.${l.code}`)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        </Animated.View>
      </View>
    </Screen>
  );
}
