import { StyleSheet, Text } from "react-native";
import { AppModal } from "@/components/ui/AppModal";
import { ErrorState, LoadingState } from "@/components/ui/States";
import { useTheme } from "@/design-system/theme";
import { MarkCollected } from "@/features/documents/MarkCollected";
import { useBookingInvoice } from "@/features/documents/hooks";
import type { AttentionCase } from "@/lib/api/schemas";
import { formatMoney } from "@/lib/formatting";

export function CollectDueModal({
  item,
  bookingId,
  visible,
  onClose,
}: {
  item: Pick<AttentionCase, "customerName" | "stationName">;
  bookingId: string;
  visible: boolean;
  onClose: () => void;
}) {
  const theme = useTheme();
  const q = useBookingInvoice(bookingId);
  const due = q.data?.balance.due;

  return (
    <AppModal
      visible={visible}
      onClose={onClose}
      title="Collect the due"
      description={`${item.customerName}${item.stationName ? ` on ${item.stationName}` : ""}. The case closes when nothing is left to pay.`}
    >
      {q.isPending ? <LoadingState label="Loading balance" /> : null}
      {q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : null}
      {due && BigInt(due.amountMinor) === 0n ? (
        <Text style={[styles.muted, { color: theme.foregroundMuted }]}>
          Nothing is due on this booking any more.
        </Text>
      ) : null}
      {due && BigInt(due.amountMinor) > 0n ? (
        <>
          <Text style={[styles.due, { color: theme.foreground }]}>
            Unpaid: <Text style={styles.bold}>{formatMoney(due)}</Text>
          </Text>
          <MarkCollected bookingId={bookingId} due={due} onDone={onClose} />
        </>
      ) : null}
    </AppModal>
  );
}

const styles = StyleSheet.create({
  muted: { fontSize: 14 },
  due: { fontSize: 15 },
  bold: { fontWeight: "700", fontVariant: ["tabular-nums"] },
});
