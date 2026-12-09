"use client";

import { useState } from "react";
import { ActionError } from "@/features/bookings/action-error";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { Textarea } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import type { BookingPayment } from "@/lib/api/schemas";
import { formatMoney } from "@/lib/formatting";
import { useVoidPayment } from "./hooks";
import { METHOD_LABEL } from "./payment-summary";

/**
 * Reverses a cash or UPI payment that was recorded by mistake. The payment stays on record as voided with the reason, the receipt already
 * issued is not changed, and the booking owes the amount again. It asks only for a reason: no customer code, and it is not the attention
 * case resolve dialog.
 */
export function MarkUnpaidDialog({ bookingId, payment, open, onOpenChange, onDone }: { bookingId: string; payment: BookingPayment; open: boolean; onOpenChange: (o: boolean) => void; onDone?: () => void }) {
  const { toast } = useToast();
  const mark = useVoidPayment(bookingId, payment.id);
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const missing = reason.trim() === "";
  const method = METHOD_LABEL[payment.method] ?? payment.method;
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (missing) return;
    mark.mutate(
      { reason: reason.trim() },
      {
        onSuccess: (r) => {
          toast({ tone: "success", title: "Marked unpaid", description: `${formatMoney(payment.amount)} ${method} payment reversed. Due now: ${formatMoney(r.balance.due)}.` });
          setReason("");
          setTouched(false);
          onOpenChange(false);
          onDone?.();
        },
      },
    );
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Mark payment unpaid" description={`The ${method} payment of ${formatMoney(payment.amount)}${payment.utr ? ` (UTR ${payment.utr})` : ""} will be marked as not received.`}>
        <form onSubmit={submit} noValidate aria-label="Mark payment unpaid" className="flex flex-col gap-4">
          <p className="rounded-md border bg-surface-muted p-3 text-sm">
            The payment stays on record as voided with your reason, and the receipt already issued is not changed. The booking owes {formatMoney(payment.amount)} again and the due is collected as usual.
          </p>
          <FormField label="Reason" help="Why was this payment not received? It is kept in the audit log." error={touched && missing ? "Enter a reason" : undefined}>
            <Textarea rows={3} autoFocus value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
          </FormField>
          <ActionError error={mark.error} />
          <DialogFooter>
            <Button icon="close" type="button" variant="secondary" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button icon="restore" type="submit" variant="destructive" loading={mark.isPending}>
              Mark unpaid
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
