"use client";

import { Dialog, DialogContent } from "@/components/ui/dialog";
import { ErrorState, LoadingState } from "@/components/ui/states";
import type { AttentionCase } from "@/lib/api/schemas";
import { formatMoney } from "@/lib/formatting";
import { MarkCollected } from "@/features/documents/BookingBillingPanel";
import { useBookingInvoice } from "@/features/documents/hooks";

/** Unpaid dues are resolved by collecting the money, not by the check-in actions: this records the cash and the case closes itself at zero. */
export function CollectDueDialog({ item, bookingId, onOpenChange }: { item: Pick<AttentionCase, "customerName" | "stationName">; bookingId: string; onOpenChange: (o: boolean) => void }) {
  const q = useBookingInvoice(bookingId);
  const due = q.data?.balance.due;
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent title="Collect the due" description={`${item.customerName}${item.stationName ? ` on ${item.stationName}` : ""}. The case closes when nothing is left to pay.`}>
        {q.isPending ? <LoadingState label="Loading balance" rows={2} /> : null}
        {q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : null}
        {due && BigInt(due.amountMinor) === 0n ? <p className="text-sm text-foreground-muted">Nothing is due on this booking any more.</p> : null}
        {due && BigInt(due.amountMinor) > 0n ? (
          <div className="flex flex-col gap-3">
            <p className="text-sm">Unpaid: <strong>{formatMoney(due)}</strong></p>
            <MarkCollected bookingId={bookingId} due={due} onDone={() => onOpenChange(false)} />
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
