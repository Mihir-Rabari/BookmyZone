"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { Input, Textarea } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { formatMoneyOrNone } from "@/lib/formatting";
import { confirmPaymentInputSchema, type ConfirmPaymentInput } from "@/lib/api/schemas";
import { useBooking, useVenueMutation } from "@/lib/query/hooks";
import { ActionError } from "./action-error";

/**
 * Admin confirms a UPI payment. The UTR is optional for staff but must be 6 to 30 letters or digits when given (same rule as the backend). The note is optional too.
 * It loads the booking itself so the version sent is always the latest one.
 */
export function ConfirmPaymentDialog({ bookingId, open, onOpenChange, onDone }: { bookingId: string; open: boolean; onOpenChange: (o: boolean) => void; onDone?: () => void }) {
  const { toast } = useToast();
  const booking = useBooking(bookingId);
  const b = booking.data?.booking;
  const form = useForm<ConfirmPaymentInput>({ resolver: zodResolver(confirmPaymentInputSchema), defaultValues: { utr: "", note: "" } });
  const cash = b?.payment?.method === "cash";
  const claimed = b?.payment?.claimedUtr ?? null;
  const { errors } = form.formState;
  const confirm = useVenueMutation({
    intent: "booking.confirm-payment",
    mutationFn: (c, v: ConfirmPaymentInput & { expectedVersion: number; bookingId: string; cash: boolean }) =>
      c.api.bookings.confirmPayment(c.venueId, v.bookingId, v.cash ? { method: "cash", ...(v.note ? { note: v.note } : {}) } : { utr: v.utr, ...(v.note ? { note: v.note } : {}) }, { idempotencyKey: c.idempotencyKey, expectedVersion: v.expectedVersion }),
  });

  const send = (v: ConfirmPaymentInput) => {
    if (!b) return;
    confirm.mutate(
      { bookingId, expectedVersion: b.version, utr: v.utr, note: v.note?.trim() || undefined, cash },
      {
        onSuccess: (res) => {
          if (res.outcome === "recorded_released") toast({ title: "Payment recorded, booking already released", description: `${b.customerName} on ${b.stationName}. The station was released before this payment, so it is waiting in Attention Needed.`, tone: "warning" });
          else toast({ title: "Payment confirmed", description: `${b.customerName} on ${b.stationName}`, tone: "success" });
          onOpenChange(false);
          onDone?.();
        },
      },
    );
  };
  const submit = cash ? (e: React.FormEvent) => { e.preventDefault(); send({ utr: "", note: form.getValues("note") }); } : form.handleSubmit(send);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={cash ? "Confirm cash booking" : "Confirm payment"}
        description={b ? (cash ? `Approve the booking from ${b.customerName}. They pay ${formatMoneyOrNone(b.total)} in cash at the venue.` : `Confirm the UPI payment of ${formatMoneyOrNone(b.total)} from ${b.customerName}. Check the bank app. The UTR is optional.`) : "Loading the booking"}
      >
        <form onSubmit={submit} noValidate className="flex flex-col gap-4">
          {!cash && claimed ? (
            <p className="rounded-md border bg-surface-muted p-3 text-sm" data-testid="claimed-utr">
              Customer says they paid with UTR <strong>{claimed}</strong>. Match it with the bank statement.{" "}
              <button type="button" className="text-primary-text underline" onClick={() => form.setValue("utr", claimed, { shouldValidate: true })}>
                Use this UTR
              </button>
            </p>
          ) : null}
          {cash ? null : <FormField label="UTR number (optional)" error={errors.utr?.message} help="6 to 30 letters or digits, as shown in the bank statement. You can confirm without it.">
            <Input autoFocus autoComplete="off" spellCheck={false} {...form.register("utr")} />
          </FormField>}
          <FormField label="Note (optional)" error={errors.note?.message}>
            <Textarea rows={2} {...form.register("note")} />
          </FormField>
          <ActionError error={confirm.error ?? booking.error} />
          <DialogFooter>
            <Button variant="secondary" onClick={() => onOpenChange(false)}>
              Close
            </Button>
            <Button type="submit" loading={confirm.isPending} disabled={!b}>
              {cash ? "Confirm booking" : "Confirm payment"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
