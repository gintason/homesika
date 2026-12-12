import { View, type ViewProps } from "react-native";

type Props = ViewProps & { className?: string; tone?: "default" | "navy" | "danger" };

const TONES = {
  default: "bg-surface-card border border-surface-line shadow-sm",
  navy: "bg-primary-800 border border-primary-700 shadow-md",
  danger: "bg-danger-50 border border-danger-500",
};

/** Radius 20, a light border and a soft shadow (one level only: cheap on low-end Android). */
export function Card({ className = "", tone = "default", ...rest }: Props) {
  return <View className={`gap-3 rounded-xl p-5 ${TONES[tone]} ${className}`} {...rest} />;
}
