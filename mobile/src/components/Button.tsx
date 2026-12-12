import { Ionicons } from "@expo/vector-icons";
import { ActivityIndicator, Pressable, View, type PressableProps } from "react-native";

import tokens from "@/theme/tokens";

import { Text } from "./Text";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "destructive";

const STYLES: Record<ButtonVariant, { box: string; text: string; spinner: string }> = {
  primary: { box: "bg-primary-600 shadow-sm active:bg-primary-800", text: "text-white", spinner: "#FFFFFF" },
  secondary: {
    box: "border border-primary-200 bg-white active:bg-primary-50",
    text: "text-primary-700",
    spinner: tokens.color.primary[600],
  },
  ghost: { box: "bg-transparent active:bg-primary-50", text: "text-primary-600", spinner: tokens.color.primary[600] },
  destructive: { box: "bg-danger-500 active:bg-danger-700", text: "text-white", spinner: "#FFFFFF" },
};

type Props = Omit<PressableProps, "children"> & {
  title: string;
  variant?: ButtonVariant;
  loading?: boolean;
  /** Spoken while loading (defaults to the title). */
  loadingLabel?: string;
  /** Icon before the title (decorative; the title says what it does). */
  icon?: keyof typeof Ionicons.glyphMap;
  className?: string;
};

/** Min 48 tall, grows with large text. Disabled while loading so money actions can't double-submit. */
export function Button({ title, variant = "primary", loading, loadingLabel, icon, disabled, className = "", ...rest }: Props) {
  const s = STYLES[variant];
  const inactive = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={loading ? (loadingLabel ?? title) : title}
      accessibilityState={{ disabled: !!inactive, busy: !!loading }}
      disabled={inactive}
      className={`min-h-12 flex-row items-center justify-center rounded-lg px-5 py-3 ${s.box} ${disabled && !loading ? "opacity-50" : ""} ${className}`}
      {...rest}
    >
      <View className="flex-row items-center gap-2">
        {loading ? (
          <ActivityIndicator color={s.spinner} testID="button-spinner" />
        ) : icon ? (
          <Ionicons name={icon} size={18} color={s.spinner} />
        ) : null}
        <Text variant="label" className={`text-center ${s.text}`}>
          {title}
        </Text>
      </View>
    </Pressable>
  );
}
