import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { Icon, type IconName } from "@/design-system/icons";
import type { Tone } from "@/design-system/patterns/status";
import { radius, useTheme } from "@/design-system/theme";

export function Badge({
  tone = "neutral",
  icon,
  children,
  style,
}: {
  tone?: Tone;
  icon?: IconName;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const theme = useTheme();
  const palette = theme.tones[tone];
  return (
    <View
      style={[
        styles.badge,
        {
          backgroundColor: palette.bg,
          borderColor: theme.isDark ? palette.border + "55" : palette.border + "33",
        },
        style,
      ]}
    >
      {icon ? <Icon name={icon} size="inline" color={palette.fg} /> : null}
      <Text style={[styles.text, { color: palette.fg }]} numberOfLines={1}>
        {children}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: radius.full,
    borderWidth: 1,
    alignSelf: "flex-start",
  },
  text: {
    fontSize: 12,
    fontWeight: "600",
    includeFontPadding: false,
  },
});
