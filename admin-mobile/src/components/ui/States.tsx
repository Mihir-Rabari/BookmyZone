import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { Icon, type IconName } from "@/design-system/icons";
import { radius, spacing, useTheme } from "@/design-system/theme";
import { describeError } from "@/lib/api/error-messages";
import { Button } from "./Button";

export function LoadingState({ label = "Loading..." }: { label?: string }) {
  const theme = useTheme();
  return (
    <View style={[styles.box, { backgroundColor: theme.surface, borderColor: theme.border }]}>
      <ActivityIndicator size="small" color={theme.primary} />
      <Text style={[styles.text, { color: theme.foregroundMuted }]}>{label}</Text>
    </View>
  );
}

export function EmptyState({
  icon = "info",
  title,
  description,
  action,
}: {
  icon?: IconName;
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  const theme = useTheme();
  return (
    <View style={[styles.box, { backgroundColor: theme.surface, borderColor: theme.border }]}>
      <View style={[styles.iconCircle, { backgroundColor: theme.surfaceMuted }]}>
        <Icon name={icon} size={24} color={theme.foregroundMuted} />
      </View>
      <Text style={[styles.title, { color: theme.foreground }]}>{title}</Text>
      {description ? (
        <Text style={[styles.text, { color: theme.foregroundMuted }]}>{description}</Text>
      ) : null}
      {action}
    </View>
  );
}

export function ErrorState({
  error,
  onRetry,
}: {
  error: unknown;
  onRetry?: () => void;
}) {
  const theme = useTheme();
  const info = describeError(error);
  return (
    <View
      style={[
        styles.box,
        {
          backgroundColor: theme.tones.danger.bg,
          borderColor: theme.tones.danger.border + "55",
        },
      ]}
    >
      <Icon name="warning" size={24} color={theme.tones.danger.fg} />
      <Text style={[styles.title, { color: theme.tones.danger.fg }]}>{info.title}</Text>
      <Text style={[styles.text, { color: theme.tones.danger.fg }]}>{info.message}</Text>
      {onRetry ? (
        <Button icon="refresh" variant="secondary" label="Try again" onPress={onRetry} />
      ) : null}
    </View>
  );
}

export function ForbiddenState({
  title = "Access restricted",
  description = "Your account does not have permission to use the fast operations console.",
  onSignOut,
}: {
  title?: string;
  description?: string;
  onSignOut?: () => void;
}) {
  const theme = useTheme();
  return (
    <View style={[styles.box, styles.centered, { backgroundColor: theme.surface, borderColor: theme.border }]}>
      <View style={[styles.iconCircle, { backgroundColor: theme.tones.danger.bg }]}>
        <Icon name="shield" size={26} color={theme.tones.danger.fg} />
      </View>
      <Text style={[styles.title, { color: theme.foreground }]}>{title}</Text>
      <Text style={[styles.text, { color: theme.foregroundMuted }]}>{description}</Text>
      {onSignOut ? (
        <Button icon="logout" variant="secondary" label="Sign out" onPress={onSignOut} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    borderRadius: radius.xl,
    borderWidth: 1,
    padding: spacing.xl,
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
  },
  centered: {
    margin: spacing.lg,
  },
  iconCircle: {
    width: 48,
    height: 48,
    borderRadius: radius.full,
    alignItems: "center",
    justifyContent: "center",
  },
  title: {
    fontSize: 16,
    fontWeight: "700",
    textAlign: "center",
  },
  text: {
    fontSize: 14,
    lineHeight: 20,
    textAlign: "center",
  },
});
