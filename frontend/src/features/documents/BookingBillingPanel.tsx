"use client";

import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { ErrorState, LoadingState } from "@/components/ui/states";
import type { BookingPayment, InvoiceDocument } from "@/lib/api/schemas";
import { useVenue } from "@/lib/auth/session";
import { formatInstant, formatMoney } from "@/lib/formatting";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { ApiError, describeError } from "@/lib/api";
import type { Money } from "@/lib/api/schemas";
import { minorToMajorInput, parseMajorToMinor } from "@/features/payments/lib";
import { DocumentView, KindBadge } from "./DocumentView";
import { useBookingInvoice, useCollectBookingDue } from "./hooks";
import { MarkUnpaidDialog } from "./MarkUnpaidDialog";
import { PaymentLines } from "./PaymentLines";

/** Marks the unpaid balance of a booking as collected, in cash or by UPI: the whole due, or part of it. */
export function MarkCollected({ bookingId, due, onDone }: { bookingId: string; due: Money; onDone?: () => void }) {
  const { toast } = useToast();
  const collect = useCollectBookingDue(bookingId);
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<"cash" | "upi">("cash");
  const [utr, setUtr] = useState("");
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const minor = amount.trim() ? parseMajorToMinor(amount) : undefined;
    if (amount.trim() && !minor) return setError("Enter an amount greater than zero, with at most 2 decimals");
    if (minor && BigInt(minor) > BigInt(due.amountMinor)) return setError(`Cannot exceed ${formatMoney(due)}`);
    try {
      const r = await collect.mutateAsync({ ...(minor ? { amountMinor: minor } : {}), method, ...(method === "upi" && utr.trim() ? { utr: utr.trim() } : {}) });
      const left = BigInt(r.balance.due.amountMinor);
      toast({ tone: "success", title: left === 0n ? "Marked collected" : "Part payment recorded", description: left === 0n ? "Nothing is due on this booking now." : `Still due: ${formatMoney(r.balance.due)}.` });
      setAmount("");
      setUtr("");
      onDone?.();
    } catch (err) {
      setError(err instanceof ApiError && err.fieldErrors?.amountMinor ? err.fieldErrors.amountMinor[0] : err instanceof ApiError && err.fieldErrors?.utr ? err.fieldErrors.utr[0] : describeError(err).message);
    }
  };
  return (
    <form onSubmit={submit} noValidate aria-label="Mark due as collected" className="flex flex-col gap-2 rounded-md border p-3">
      <div role="group" aria-label="Collected by" className="flex gap-2">
        <Button iconless type="button" size="sm" variant={method === "cash" ? "primary" : "secondary"} aria-pressed={method === "cash"} onClick={() => setMethod("cash")}>Cash</Button>
        <Button iconless type="button" size="sm" variant={method === "upi" ? "primary" : "secondary"} aria-pressed={method === "upi"} onClick={() => setMethod("upi")}>UPI</Button>
      </div>
      <FormField label="Amount collected" help={`Leave empty to collect the full ${formatMoney(due)}, or enter a part payment.`} error={error ?? undefined}>
        <Input inputMode="decimal" autoComplete="off" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={minorToMajorInput(due)} />
      </FormField>
      {method === "upi" ? (
        <FormField label="UPI reference (UTR)" help="Optional. Each reference can be used once.">
          <Input autoComplete="off" value={utr} onChange={(e) => setUtr(e.target.value)} />
        </FormField>
      ) : null}
      <Button icon="collect" type="submit" size="sm" className="self-start" loading={collect.isPending}>Mark collected</Button>
    </form>
  );
}

/** Balance, invoice, receipts and credit notes of one booking. */
/** States where a balance can be collected here; a pending-payment booking is confirmed (cash or UPI) from its own action instead. */
const COLLECTABLE = ["confirmed", "live", "completed", "released_attention"];

export function BookingBillingPanel({ bookingId, state }: { bookingId: string; state?: string }) {
  const venue = useVenue();
  const q = useBookingInvoice(bookingId);
  const [open, setOpen] = useState<InvoiceDocument | null>(null);
  const [unpaying, setUnpaying] = useState<BookingPayment | null>(null);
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
            {BigInt(q.data.balance.due.amountMinor) > 0n && (!state || COLLECTABLE.includes(state)) ? <MarkCollected bookingId={bookingId} due={q.data.balance.due} /> : null}
            <div className="flex flex-col gap-1">
              <p className="font-medium">Payments</p>
              <PaymentLines payments={q.data.payments} onMarkUnpaid={!state || COLLECTABLE.includes(state) ? setUnpaying : undefined} />
            </div>
            <ul aria-label="Documents" className="flex flex-col gap-1">
              {[...(q.data.invoice ? [q.data.invoice] : []), ...q.data.supplementaryInvoices, ...q.data.receipts, ...q.data.creditNotes].map((d) => (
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
      {unpaying ? <MarkUnpaidDialog bookingId={bookingId} payment={unpaying} open onOpenChange={(o) => !o && setUnpaying(null)} /> : null}
      <Dialog open={open !== null} onOpenChange={(o) => !o && setOpen(null)}>
        <DialogContent title={open?.number ?? "Document"} description="Issued documents are immutable.">{open ? <DocumentView doc={open} /> : null}</DialogContent>
      </Dialog>
    </Card>
  );
}
