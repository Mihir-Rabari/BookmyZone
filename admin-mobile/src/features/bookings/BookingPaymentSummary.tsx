import type { ComponentType, ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useTheme } from "@/design-system/theme";
import { PaymentLines } from "@/features/documents/PaymentLines";
import { useBookingInvoice } from "@/features/documents/hooks";
import { summarizePayment } from "@/features/documents/payment-summary";
import { formatMoney } from "@/lib/formatting";

export function BookingPaymentSummary({
  bookingId,
  Row,
}: {
  bookingId: string;
  Row: ComponentType<{ label: string; children: ReactNode }>;
}) {
  const theme = useTheme();
  const q = useBookingInvoice(bookingId);
  if (q.isPending) return <Row label="Payment">Loading payment status</Row>;
  if (q.error || !q.data) return <Row label="Payment">Payment status is unavailable</Row>;

  const { balance, payments } = q.data;
  const s = summarizePayment(balance);
  const color =
    s.state === "paid"
      ? theme.tones.success.fg
      : s.state === "part_paid"
        ? theme.tones.warning.fg
        : s.state === "unpaid"
          ? theme.tones.danger.fg
          : theme.foregroundMuted;

  return (
    <>
      <Row label="Payment">
        <View style={styles.right}>
          <Text style={[styles.label, { color }]}>{s.label}</Text>
          {s.state === "part_paid" || s.state === "unpaid" ? (
            <Text style={[styles.meta, { color: theme.foregroundSubtle }]}>
              Paid {formatMoney(balance.paid)} of {formatMoney(balance.billed)}, due {formatMoney(balance.due)}
            </Text>
          ) : s.state === "paid" ? (
            <Text style={[styles.meta, { color: theme.foregroundSubtle }]}>
              Paid {formatMoney(balance.paid)}
            </Text>
          ) : null}
        </View>
      </Row>
      <View style={styles.paymentsBlock}>
        <Text style={[styles.sectionLabel, { color: theme.foregroundMuted }]}>Payments</Text>
        <PaymentLines payments={payments} />
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  right: { alignItems: "flex-end", gap: 2 },
  label: { fontSize: 14, fontWeight: "700" },
  meta: { fontSize: 12, textAlign: "right", fontVariant: ["tabular-nums"] },
  paymentsBlock: { gap: 8, paddingTop: 10 },
  sectionLabel: { fontSize: 13, fontWeight: "600" },
});
