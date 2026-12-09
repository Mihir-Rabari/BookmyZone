"use client";

import { Badge } from "@/components/ui/badge";
import type { InvoiceDocument } from "@/lib/api/schemas";
import { useVenue } from "@/lib/auth/session";
import { formatInstant, formatMoney } from "@/lib/formatting";
import { PaymentLines } from "./PaymentLines";

export const KIND_LABEL: Record<InvoiceDocument["kind"], string> = { invoice: "Invoice", supplementary_invoice: "Extra time invoice", receipt: "Receipt", credit_note: "Credit note" };
const KIND_TONE = { invoice: "info", supplementary_invoice: "info", receipt: "success", credit_note: "warning" } as const;

export function KindBadge({ kind }: { kind: InvoiceDocument["kind"] }) {
  return <Badge tone={KIND_TONE[kind]}>{KIND_LABEL[kind]}</Badge>;
}

/** One issued document. Issued documents are immutable, so this view has no actions. */
export function DocumentView({ doc }: { doc: InvoiceDocument }) {
  const venue = useVenue();
  return (
    <article aria-label={`${KIND_LABEL[doc.kind]} ${doc.number}`} className="flex flex-col gap-4">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
        <dt className="text-foreground-muted">Number</dt>
        <dd className="font-medium">{doc.number}</dd>
        <dt className="text-foreground-muted">Type</dt>
        <dd><KindBadge kind={doc.kind} /></dd>
        <dt className="text-foreground-muted">Issued</dt>
        <dd>{formatInstant(doc.issuedAt, venue.timezone)}</dd>
        <dt className="text-foreground-muted">Customer</dt>
        <dd>{doc.customer.displayName}</dd>
        <dt className="text-foreground-muted">Issued by</dt>
        <dd>{doc.venue.name}{doc.venue.taxRegistrationNumber ? ` (tax registration ${doc.venue.taxRegistrationNumber})` : ""}</dd>
        {doc.relatedInvoiceNumber ? (
          <>
            <dt className="text-foreground-muted">Corrects</dt>
            <dd>{doc.relatedInvoiceNumber}</dd>
          </>
        ) : null}
        {doc.reason ? (
          <>
            <dt className="text-foreground-muted">Reason</dt>
            <dd>{doc.reason}</dd>
          </>
        ) : null}
      </dl>
      <ul aria-label="Lines" className="flex flex-col gap-1 rounded-md border p-3 text-sm">
        {doc.lines.map((l) => (
          <li key={l.lineNo} className="flex justify-between gap-4">
            <span>{l.description}</span>
            <span className="tabular-nums">{formatMoney(l.amount)}</span>
          </li>
        ))}
        <li className="mt-1 flex justify-between gap-4 border-t pt-2 font-semibold">
          <span>Total{doc.taxInclusive ? " (tax inclusive)" : ""}</span>
          <span className="tabular-nums">{formatMoney(doc.total)}</span>
        </li>
      </ul>
      {doc.payments ? (
        <section aria-label="Payments" className="flex flex-col gap-2 text-sm">
          <h3 className="text-sm font-medium">Payments</h3>
          <PaymentLines payments={doc.payments} />
          {doc.paid && doc.balanceDue ? (
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 tabular-nums">
              <dt className="text-foreground-muted">Paid</dt>
              <dd data-testid="invoice-paid">{formatMoney(doc.paid)}</dd>
              <dt className="font-medium">Balance due</dt>
              <dd className="font-medium" data-testid="invoice-balance-due">{formatMoney(doc.balanceDue)}</dd>
            </dl>
          ) : null}
          {doc.paymentsAsOf ? <p className="text-xs text-foreground-muted">As of {formatInstant(doc.paymentsAsOf, venue.timezone)}. The invoice itself is unchanged; payments are read when you open it.</p> : null}
        </section>
      ) : null}
      <section aria-label="Printable text">
        <h3 className="mb-1 text-sm font-medium">Printable text</h3>
        <pre className="overflow-x-auto whitespace-pre-wrap rounded-md border bg-surface-muted p-3 text-xs">{doc.printable.text}</pre>
      </section>
    </article>
  );
}
