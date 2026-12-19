import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { radius, useTheme } from "@/design-system/theme";
import { formatTimer } from "@/lib/formatting";

export function HoldCountdown({
  expiresAt,
  onExpired,
}: {
  expiresAt: string;
  onExpired?: () => void;
}) {
  const theme = useTheme();
  const remaining = () => Math.max(0, Math.ceil((new Date(expiresAt).getTime() - Date.now()) / 1000));
  const [seconds, setSeconds] = useState(remaining);

  useEffect(() => {
    const t = setInterval(() => setSeconds(remaining()), 1000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expiresAt]);

  useEffect(() => {
    if (seconds === 0) onExpired?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seconds === 0]);

  if (seconds === 0) {
    return (
      <View
        style={[
          styles.box,
          { backgroundColor: theme.tones.danger.bg, borderColor: theme.tones.danger.border + "66" },
        ]}
      >
        <Text style={[styles.text, { color: theme.tones.danger.fg }]}>
          The payment hold expired. The booking was not confirmed. Check availability and create a new booking.
        </Text>
      </View>
    );
  }

  return (
    <View
      style={[
        styles.box,
        { backgroundColor: theme.tones.warning.bg, borderColor: theme.tones.warning.border + "66" },
      ]}
    >
      <Text style={[styles.text, { color: theme.tones.warning.fg }]}>
        Payment hold ends in <Text style={styles.bold}>{formatTimer(seconds)}</Text>. The booking is not confirmed until payment succeeds.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    borderRadius: radius.md,
    borderWidth: 1,
    padding: 12,
  },
  text: {
    fontSize: 13,
    lineHeight: 18,
  },
  bold: {
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
});
