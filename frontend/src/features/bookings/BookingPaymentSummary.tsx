"use client";

import type { ComponentType, ReactNode } from "react";
import { PaymentLines } from "@/features/documents/PaymentLines";
import { useBookingInvoice } from "@/features/documents/hooks";
import { summarizePayment, type PaymentSummaryState } from "@/features/documents/payment-summary";
import { formatMoney } from "@/lib/formatting";

const TONE: Record<PaymentSummaryState, string> = { paid: "text-tone-success-fg", part_paid: "text-tone-warning-fg", unpaid: "text-tone-danger-fg", nothing_due: "text-foreground-muted" };

/**
 * Payment rows of the booking summary, from the invoice balance: the real state (Paid, Part paid, Unpaid) with the amounts, then every
 * payment with its method, UTR and time. "Confirmed" would only say the booking is secured, not that the money is in.
 */
export function BookingPaymentSummary({ bookingId, Row }: { bookingId: string; Row: ComponentType<{ label: string; children: ReactNode }> }) {
  const q = useBookingInvoice(bookingId);
  if (q.isPending) return <Row label="Payment">Loading payment status</Row>;
  if (q.error || !q.data) return <Row label="Payment">Payment status is unavailable</Row>;
  const { balance, payments } = q.data;
  const s = summarizePayment(balance);
  return (
    <>
      <Row label="Payment">
        <span data-testid="payment-summary" data-state={s.state} className={TONE[s.state]}>
          {s.label}
        </span>
        {s.state === "part_paid" || s.state === "unpaid" ? (
          <span className="block text-xs font-normal text-foreground-muted">
            Paid {formatMoney(balance.paid)} of {formatMoney(balance.billed)}, due {formatMoney(balance.due)}
          </span>
        ) : s.state === "paid" ? (
          <span className="block text-xs font-normal text-foreground-muted">Paid {formatMoney(balance.paid)}</span>
        ) : null}
      </Row>
      <Row label="Payments">
        <div className="text-left sm:text-right">
          <PaymentLines payments={payments} />
        </div>
      </Row>
    </>
  );
}
