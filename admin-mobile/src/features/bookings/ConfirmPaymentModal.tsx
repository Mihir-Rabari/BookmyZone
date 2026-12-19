import { zodResolver } from "@hookform/resolvers/zod";
import { Controller, useForm } from "react-hook-form";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { ActionError } from "@/components/ui/ActionError";
import { AppModal } from "@/components/ui/AppModal";
import { Button } from "@/components/ui/Button";
import { FormField, Input } from "@/components/ui/Input";
import { useToast } from "@/components/ui/Toast";
import { radius, useTheme } from "@/design-system/theme";
import { confirmPaymentInputSchema, type ConfirmPaymentInput } from "@/lib/api/schemas";
import { formatMoneyOrNone } from "@/lib/formatting";
import { useBooking, useVenueMutation } from "@/lib/query/hooks";

export function ConfirmPaymentModal({
  bookingId,
  visible,
  onClose,
  onDone,
}: {
  bookingId: string;
  visible: boolean;
  onClose: () => void;
  onDone?: () => void;
}) {
  const theme = useTheme();
  const { toast } = useToast();
  const booking = useBooking(bookingId);
  const b = booking.data?.booking;
  const cash = b?.payment?.method === "cash";
  const claimed = b?.payment?.claimedUtr ?? null;

  const form = useForm<ConfirmPaymentInput>({
    resolver: zodResolver(confirmPaymentInputSchema),
    defaultValues: { utr: "", note: "" },
  });
  const { errors } = form.formState;

  const confirm = useVenueMutation({
    intent: "booking.confirm-payment",
    mutationFn: (c, v: ConfirmPaymentInput & { expectedVersion: number; bookingId: string; cash: boolean }) =>
      c.api.bookings.confirmPayment(
        c.venueId,
        v.bookingId,
        v.cash
          ? { method: "cash", ...(v.note ? { note: v.note } : {}) }
          : { utr: v.utr, ...(v.note ? { note: v.note } : {}) },
        { idempotencyKey: c.idempotencyKey, expectedVersion: v.expectedVersion },
      ),
  });

  const send = (v: ConfirmPaymentInput) => {
    if (!b) return;
    confirm.mutate(
      { bookingId, expectedVersion: b.version, utr: v.utr, note: v.note?.trim() || undefined, cash },
      {
        onSuccess: (res) => {
          if (res.outcome === "recorded_released") {
            toast({
              title: "Payment recorded, booking already released",
              description: `${b.customerName} on ${b.stationName}. It is waiting in Attention Needed.`,
              tone: "warning",
            });
          } else {
            toast({ title: "Payment confirmed", description: `${b.customerName} on ${b.stationName}`, tone: "success" });
          }
          onClose();
          onDone?.();
        },
      },
    );
  };

  const handleConfirm = cash
    ? () => send({ utr: "", note: form.getValues("note") })
    : form.handleSubmit(send);

  return (
    <AppModal
      visible={visible}
      onClose={onClose}
      title={cash ? "Confirm cash booking" : "Confirm payment"}
      description={
        b
          ? cash
            ? `Approve the booking from ${b.customerName}. They pay ${formatMoneyOrNone(b.total)} in cash at the venue.`
            : `Confirm the UPI payment of ${formatMoneyOrNone(b.total)} from ${b.customerName}. Check the bank app. The UTR is optional.`
          : "Loading the booking"
      }
      footer={
        <View style={styles.footer}>
          <Button icon="close" variant="secondary" label="Close" onPress={onClose} />
          <Button
            icon="confirm"
            label={cash ? "Confirm booking" : "Confirm payment"}
            loading={confirm.isPending}
            disabled={!b}
            onPress={() => void handleConfirm()}
          />
        </View>
      }
    >
      {!cash && claimed ? (
        <View style={[styles.claimedBox, { backgroundColor: theme.surfaceMuted, borderColor: theme.border }]}>
          <Text style={[styles.claimedText, { color: theme.foreground }]}>
            Customer says they paid with UTR <Text style={styles.bold}>{claimed}</Text>. Match it with the bank statement.
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => form.setValue("utr", claimed, { shouldValidate: true })}
          >
            <Text style={[styles.useLink, { color: theme.primaryText }]}>Use this UTR</Text>
          </Pressable>
        </View>
      ) : null}

      {cash ? null : (
        <Controller
          control={form.control}
          name="utr"
          render={({ field: { onChange, value } }) => (
            <FormField
              label="UTR number (optional)"
              help="6 to 30 letters or digits, as shown in the bank statement. You can confirm without it."
              error={errors.utr?.message}
            >
              <Input
                value={value}
                onChangeText={onChange}
                autoCapitalize="characters"
                autoCorrect={false}
                autoFocus
                error={Boolean(errors.utr)}
              />
            </FormField>
          )}
        />
      )}

      <Controller
        control={form.control}
        name="note"
        render={({ field: { onChange, value } }) => (
          <FormField label="Note (optional)" error={errors.note?.message}>
            <Input multiline value={value} onChangeText={onChange} />
          </FormField>
        )}
      />

      <ActionError error={confirm.error ?? booking.error} />
    </AppModal>
  );
}

const styles = StyleSheet.create({
  footer: { flexDirection: "row", gap: 10 },
  claimedBox: {
    borderRadius: radius.md,
    borderWidth: 1,
    padding: 12,
    gap: 6,
  },
  claimedText: { fontSize: 13, lineHeight: 19 },
  bold: { fontWeight: "700" },
  useLink: { fontSize: 13, fontWeight: "700", textDecorationLine: "underline" },
});
