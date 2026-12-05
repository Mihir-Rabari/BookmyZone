import type { PaymentMethod } from "@/lib/api/schemas";

const LABELS: Record<string, string> = { cash: "Cash", upi: "UPI (confirm with UTR)", razorpay: "Razorpay" };

/**
 * Payment methods offered when selling a membership term. Cash is always offered. UPI is offered when the venue lists it:
 * the term then waits for the admin to confirm the UTR before its benefits can be used. Razorpay is offered only while the venue lists it.
 */
export function membershipMethodOptions(venueMethods: PaymentMethod[]): { value: PaymentMethod; label: string }[] {
  const out: { value: PaymentMethod; label: string }[] = [{ value: "cash", label: LABELS.cash }];
  if (venueMethods.includes("upi")) out.push({ value: "upi", label: LABELS.upi });
  if (venueMethods.includes("razorpay")) out.push({ value: "razorpay", label: LABELS.razorpay });
  return out;
}
