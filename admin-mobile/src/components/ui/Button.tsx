import { ActivityIndicator, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { Icon, type IconName } from "@/design-system/icons";
import { radius, useTheme } from "@/design-system/theme";

export type ButtonVariant = "primary" | "secondary" | "destructive" | "ghost";
export type ButtonSize = "sm" | "md" | "lg" | "icon";

export interface ButtonProps {
  label?: string;
  children?: React.ReactNode;
  icon?: IconName;
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  disabled?: boolean;
  fullWidth?: boolean;
  accessibilityLabel?: string;
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
}

export function Button({
  label,
  children,
  icon,
  variant = "primary",
  size = "md",
  loading = false,
  disabled = false,
  fullWidth = false,
  accessibilityLabel,
  onPress,
  style,
}: ButtonProps) {
  const theme = useTheme();
  const isDisabled = disabled || loading;

  const bg =
    variant === "primary"
      ? theme.primary
      : variant === "destructive"
        ? theme.danger
        : variant === "secondary"
          ? theme.surfaceMuted
          : "transparent";

  const borderColor =
    variant === "secondary" ? theme.border : "transparent";

  const fg =
    variant === "primary"
      ? theme.primaryForeground
      : variant === "destructive"
        ? theme.dangerForeground
        : theme.foreground;

  const minHeight = size === "sm" ? 40 : size === "md" ? 44 : size === "lg" ? 48 : 44;
  const paddingHorizontal = size === "icon" ? 0 : size === "sm" ? 12 : size === "md" ? 14 : 18;
  const fontSize = size === "lg" ? 15 : size === "md" ? 14 : 13;

  const textContent = label ?? (typeof children === "string" || typeof children === "number" ? String(children) : undefined);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? textContent}
      accessibilityState={{ disabled: isDisabled, busy: loading }}
      disabled={isDisabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.base,
        {
          backgroundColor: bg,
          borderColor,
          borderWidth: variant === "secondary" ? 1 : 0,
          minHeight,
          width: size === "icon" ? 44 : fullWidth ? "100%" : undefined,
          paddingHorizontal,
          opacity: isDisabled ? 0.52 : pressed ? 0.84 : 1,
        },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={fg} />
      ) : (
        <View style={styles.inner}>
          {icon ? <Icon name={icon} size={size === "lg" ? 19 : 17} color={fg} /> : null}
          {textContent ? (
            <Text style={[styles.label, { color: fg, fontSize }]} numberOfLines={1}>
              {textContent}
            </Text>
          ) : (
            children
          )}
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    borderRadius: radius.lg,
    alignItems: "center",
    justifyContent: "center",
    flexDirection: "row",
  },
  inner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
  },
  label: {
    fontWeight: "600",
    includeFontPadding: false,
  },
});
