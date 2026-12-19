import { StyleSheet, Text, View } from "react-native";
import { radius, useTheme } from "@/design-system/theme";
import { ApiError } from "@/lib/api/errors";
import { describeError } from "@/lib/api/error-messages";

export function ActionError({ error }: { error: unknown }) {
  const theme = useTheme();
  if (!error) return null;
  const info = describeError(error);
  const fields =
    error instanceof ApiError && error.fieldErrors
      ? Object.entries(error.fieldErrors).flatMap(([k, msgs]) => msgs.map((m) => `${k}: ${m}`))
      : [];

  return (
    <View
      accessibilityRole="alert"
      style={[
        styles.box,
        {
          backgroundColor: theme.tones.danger.bg,
          borderColor: theme.tones.danger.border + "66",
        },
      ]}
    >
      <Text style={[styles.title, { color: theme.tones.danger.fg }]}>{info.title}</Text>
      <Text style={[styles.msg, { color: theme.tones.danger.fg }]}>{info.message}</Text>
      {fields.map((line) => (
        <Text key={line} style={[styles.field, { color: theme.tones.danger.fg }]}>
          • {line}
        </Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    borderRadius: radius.md,
    borderWidth: 1,
    padding: 12,
    gap: 4,
  },
  title: {
    fontSize: 13,
    fontWeight: "700",
  },
  msg: {
    fontSize: 13,
    lineHeight: 18,
  },
  field: {
    fontSize: 12,
    lineHeight: 16,
  },
});
