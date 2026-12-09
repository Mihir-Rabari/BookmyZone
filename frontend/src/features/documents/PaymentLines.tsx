"use client";

import { Button } from "@/components/ui/button";
import type { BookingPayment } from "@/lib/api/schemas";
import { useVenue } from "@/lib/auth/session";
import { formatInstant, formatMoney } from "@/lib/formatting";
import { METHOD_LABEL } from "./payment-summary";

/**
 * Every payment of a booking with method, amount, UTR and time. A voided payment stays in the list, struck through, with the reason.
 * Pass `onMarkUnpaid` to offer the Mark unpaid action on payments that can be reversed (manual payments with no refund).
 */
export function PaymentLines({ payments, onMarkUnpaid }: { payments: BookingPayment[]; onMarkUnpaid?: (p: BookingPayment) => void }) {
  const venue = useVenue();
  const shown = payments.filter((p) => p.state === "captured" || p.state === "voided");
  if (shown.length === 0) return <p className="text-foreground-muted">No payments recorded.</p>;
  return (
    <ul aria-label="Payments" className="flex flex-col gap-2">
      {shown.map((p) => {
        const voided = p.state === "voided";
        const when = p.capturedAt ? formatInstant(p.capturedAt, venue.timezone) : null;
        return (
          <li key={p.id} data-testid="payment-line" data-state={p.state} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-2">
            <span className="flex flex-col">
              <span className={voided ? "text-foreground-muted line-through" : "font-medium"}>
                {METHOD_LABEL[p.method] ?? p.method} {formatMoney(p.amount)}
              </span>
              <span className="text-xs text-foreground-muted">
                {p.utr ? `UTR ${p.utr}` : p.method === "upi" ? "No UTR" : null}
                {p.utr || p.method === "upi" ? ", " : ""}
                {when ?? "Time not recorded"}
                {p.receiptNumber ? `, receipt ${p.receiptNumber}` : ""}
              </span>
              {voided ? (
                <span className="text-xs text-tone-danger-fg">
                  Marked unpaid{p.voidedAt ? ` on ${formatInstant(p.voidedAt, venue.timezone)}` : ""}
                  {p.voidReason ? `: ${p.voidReason}` : ""}
                </span>
              ) : null}
            </span>
            {onMarkUnpaid && p.voidable ? (
              <Button icon="restore" size="sm" variant="secondary" aria-label={`Mark ${METHOD_LABEL[p.method] ?? p.method} payment of ${formatMoney(p.amount)} unpaid`} onClick={() => onMarkUnpaid(p)}>
                Mark unpaid
              </Button>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
