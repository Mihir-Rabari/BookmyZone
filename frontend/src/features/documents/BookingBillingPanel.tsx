"use client";

import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { ErrorState, LoadingState } from "@/components/ui/states";
import type { InvoiceDocument } from "@/lib/api/schemas";
import { useVenue } from "@/lib/auth/session";
import { formatInstant, formatMoney } from "@/lib/formatting";
import { DocumentView, KindBadge } from "./DocumentView";
import { useBookingInvoice } from "./hooks";

/** Balance, invoice, receipts and credit notes of one booking. */
export function BookingBillingPanel({ bookingId }: { bookingId: string }) {
  const venue = useVenue();
  const q = useBookingInvoice(bookingId);
  const [open, setOpen] = useState<InvoiceDocument | null>(null);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Invoice and dues</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        {q.isPending ? <LoadingState label="Loading invoice" rows={2} /> : null}
        {q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : null}
        {q.data ? (
          <>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 tabular-nums">
              <dt className="text-foreground-muted">Billed</dt>
              <dd>{formatMoney(q.data.balance.billed)}</dd>
              <dt className="text-foreground-muted">Paid</dt>
              <dd>{formatMoney(q.data.balance.paid)}</dd>
              <dt className="text-foreground-muted">Credited</dt>
              <dd>{formatMoney(q.data.balance.credited)}</dd>
              <dt className="font-medium">Due</dt>
              <dd className="font-medium">{formatMoney(q.data.balance.due)}</dd>
            </dl>
            {BigInt(q.data.balance.due.amountMinor) > 0n ? <p role="status" className="text-tone-warning-fg">This booking has an unpaid balance.</p> : null}
            <ul aria-label="Documents" className="flex flex-col gap-1">
              {[...(q.data.invoice ? [q.data.invoice] : []), ...q.data.receipts, ...q.data.creditNotes].map((d) => (
                <li key={d.id} className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2"><KindBadge kind={d.kind} /> {d.number} <span className="text-foreground-muted">{formatInstant(d.issuedAt, venue.timezone)}</span></span>
                  <Button variant="link" size="sm" aria-label={`View ${d.number}`} onClick={() => setOpen(d)}>View</Button>
                </li>
              ))}
            </ul>
            {!q.data.invoice && q.data.receipts.length === 0 && q.data.creditNotes.length === 0 ? <p className="text-foreground-muted">No documents have been issued for this booking.</p> : null}
          </>
        ) : null}
      </CardContent>
      <Dialog open={open !== null} onOpenChange={(o) => !o && setOpen(null)}>
        <DialogContent title={open?.number ?? "Document"} description="Issued documents are immutable.">{open ? <DocumentView doc={open} /> : null}</DialogContent>
      </Dialog>
    </Card>
  );
}
