import type { PaymentMethod } from "@/lib/api/schemas";

const LABELS: Record<string, string> = { cash: "Cash", razorpay: "Razorpay" };

/**
 * Payment methods offered when selling a membership term. UPI is never offered: the backend refuses a paid UPI
 * term (422 PAYMENT_METHOD_DISABLED) because memberships have no manual confirmation step. Razorpay is offered
 * only while the venue lists it. Cash is always offered.
 */
export function membershipMethodOptions(venueMethods: PaymentMethod[]): { value: PaymentMethod; label: string }[] {
  const out: { value: PaymentMethod; label: string }[] = [{ value: "cash", label: LABELS.cash }];
  if (venueMethods.includes("razorpay")) out.push({ value: "razorpay", label: LABELS.razorpay });
  return out;
}
