"use client";

import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { ErrorState, LoadingState } from "@/components/ui/states";
import type { InvoiceDocument } from "@/lib/api/schemas";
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

/** Marks the unpaid balance of a finished booking as collected in cash: the whole due, or part of it. */
export function MarkCollected({ bookingId, due, onDone }: { bookingId: string; due: Money; onDone?: () => void }) {
  const { toast } = useToast();
  const collect = useCollectBookingDue(bookingId);
  const [amount, setAmount] = useState("");
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const minor = amount.trim() ? parseMajorToMinor(amount) : undefined;
    if (amount.trim() && !minor) return setError("Enter an amount greater than zero, with at most 2 decimals");
    if (minor && BigInt(minor) > BigInt(due.amountMinor)) return setError(`Cannot exceed ${formatMoney(due)}`);
    try {
      const r = await collect.mutateAsync(minor ? { amountMinor: minor } : {});
      const left = BigInt(r.balance.due.amountMinor);
      toast({ tone: "success", title: left === 0n ? "Marked collected" : "Part payment recorded", description: left === 0n ? "Nothing is due on this booking now." : `Still due: ${formatMoney(r.balance.due)}.` });
      setAmount("");
      onDone?.();
    } catch (err) {
      setError(err instanceof ApiError && err.fieldErrors?.amountMinor ? err.fieldErrors.amountMinor[0] : describeError(err).message);
    }
  };
  return (
    <form onSubmit={submit} noValidate aria-label="Mark due as collected" className="flex flex-col gap-2 rounded-md border p-3">
      <FormField label="Cash collected" help={`Leave empty to collect the full ${formatMoney(due)}, or enter a part payment.`} error={error ?? undefined}>
        <Input inputMode="decimal" autoComplete="off" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={minorToMajorInput(due)} />
      </FormField>
      <Button type="submit" size="sm" className="self-start" loading={collect.isPending}>Mark collected</Button>
    </form>
  );
}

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
            {BigInt(q.data.balance.due.amountMinor) > 0n ? <MarkCollected bookingId={bookingId} due={q.data.balance.due} /> : null}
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
