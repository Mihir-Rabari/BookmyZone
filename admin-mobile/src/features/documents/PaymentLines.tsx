import { StyleSheet, Text, View } from "react-native";
import { radius, useTheme } from "@/design-system/theme";
import type { BookingPayment } from "@/lib/api/schemas";
import { useVenue } from "@/lib/auth/session";
import { formatInstant, formatMoney } from "@/lib/formatting";
import { METHOD_LABEL } from "./payment-summary";

export function PaymentLines({ payments }: { payments: BookingPayment[] }) {
  const theme = useTheme();
  const venue = useVenue();
  const shown = payments.filter((p) => p.state === "captured" || p.state === "voided");

  if (shown.length === 0) {
    return <Text style={[styles.empty, { color: theme.foregroundMuted }]}>No payments recorded.</Text>;
  }

  return (
    <View style={styles.list}>
      {shown.map((p) => {
        const voided = p.state === "voided";
        const when = p.capturedAt ? formatInstant(p.capturedAt, venue.timezone) : null;
        return (
          <View
            key={p.id}
            style={[styles.row, { borderColor: theme.border, backgroundColor: theme.surfaceMuted }]}
          >
            <Text
              style={[
                styles.amount,
                { color: voided ? theme.foregroundSubtle : theme.foreground },
                voided && styles.strike,
              ]}
            >
              {METHOD_LABEL[p.method] ?? p.method} {formatMoney(p.amount)}
            </Text>
            <Text style={[styles.meta, { color: theme.foregroundSubtle }]}>
              {p.utr ? `UTR ${p.utr}` : p.method === "upi" ? "No UTR" : null}
              {p.utr || p.method === "upi" ? ", " : ""}
              {when ?? "Time not recorded"}
              {p.receiptNumber ? `, receipt ${p.receiptNumber}` : ""}
            </Text>
            {voided ? (
              <Text style={[styles.meta, { color: theme.tones.danger.fg }]}>
                Marked unpaid{p.voidedAt ? ` on ${formatInstant(p.voidedAt, venue.timezone)}` : ""}
                {p.voidReason ? `: ${p.voidReason}` : ""}
              </Text>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: 8 },
  row: {
    borderRadius: radius.md,
    borderWidth: 1,
    padding: 10,
    gap: 2,
  },
  amount: {
    fontSize: 14,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
  strike: {
    textDecorationLine: "line-through",
  },
  meta: {
    fontSize: 12,
    lineHeight: 16,
  },
  empty: {
    fontSize: 13,
  },
});
