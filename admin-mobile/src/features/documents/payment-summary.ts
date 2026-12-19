import type { BookingInvoice } from "@/lib/api/schemas";

export type PaymentSummaryState = "paid" | "part_paid" | "unpaid" | "nothing_due";

export interface PaymentSummary {
  state: PaymentSummaryState;
  label: string;
}

/**
 * The real payment state of a booking, derived from its invoice balance (billed less credit notes, less money kept).
 * A booking is Paid only when nothing is due; "Confirmed" says the booking is secured, not that the money is in.
 */
export function summarizePayment(balance: BookingInvoice["balance"]): PaymentSummary {
  const due = BigInt(balance.due.amountMinor);
  const paid = BigInt(balance.paid.amountMinor);
  if (due > 0n) return paid > 0n ? { state: "part_paid", label: "Part paid" } : { state: "unpaid", label: "Unpaid" };
  if (paid === 0n) return { state: "nothing_due", label: "Nothing to pay" };
  return { state: "paid", label: "Paid" };
}

export const METHOD_LABEL: Record<string, string> = { cash: "Cash", upi: "UPI", razorpay: "Razorpay" };
