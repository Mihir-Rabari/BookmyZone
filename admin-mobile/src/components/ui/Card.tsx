import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { radius, spacing, useTheme } from "@/design-system/theme";

export function Card({
  children,
  accent,
  style,
}: {
  children: React.ReactNode;
  accent?: "primary" | "danger";
  style?: StyleProp<ViewStyle>;
}) {
  const theme = useTheme();
  const borderColor =
    accent === "primary"
      ? theme.primary + "66"
      : accent === "danger"
        ? theme.tones.danger.border + "66"
        : theme.border;

  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: theme.surface,
          borderColor,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: radius.xl,
    borderWidth: 1,
    padding: spacing.lg,
    gap: spacing.md,
  },
});
