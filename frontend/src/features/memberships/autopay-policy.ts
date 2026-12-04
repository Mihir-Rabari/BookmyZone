import type { CustomerMembership } from "@/lib/api/schemas";

/** U-3 policy wording shown wherever autopay is explained. The server enforces it; the UI only states it. */
export const AUTOPAY_POLICY = [
  "Autopay needs the customer's explicit consent, recorded with the provider mandate details.",
  "A failed autopay charge is not retried automatically.",
  "After a failed charge the membership expires at the end of its term and an attention case is created for follow-up.",
  "If the renewal price goes up, the earlier consent no longer covers it and fresh consent is required.",
] as const;

/**
 * True when autopay is on and the next renewal costs more than the customer agreed to.
 * Both prices come from the server. They are only compared here, never calculated. Unknown prices never claim an increase.
 */
export function needsFreshConsent(m: Pick<CustomerMembership, "autopayConsent" | "renewalPrice" | "consentedRenewalPrice">): boolean {
  if (m.autopayConsent !== "granted" || !m.renewalPrice || !m.consentedRenewalPrice) return false;
  if (m.renewalPrice.currency !== m.consentedRenewalPrice.currency) return true;
  return BigInt(m.renewalPrice.amountMinor) > BigInt(m.consentedRenewalPrice.amountMinor);
}

export interface ConsentDetails {
  providerMandateId: string;
  /** Optional. The backend defaults it to membership_renewal. */
  scope?: string;
  /** Optional. The backend defaults it to the recording administrator. */
  evidenceRef?: string;
  /** Minor units of the renewal price the customer was shown. The backend rejects the consent (field error price_changed) when the price differs. */
  acknowledgedPriceMinor?: string;
}

/** Only the mandate id is required (published contract, Round 3). Scope and evidence are optional. Returns field errors, empty when valid. */
export function validateConsentDetails(d: ConsentDetails): Partial<Record<keyof ConsentDetails, string>> {
  const errors: Partial<Record<keyof ConsentDetails, string>> = {};
  if (!d.providerMandateId.trim()) errors.providerMandateId = "Enter the provider mandate id";
  else if (d.providerMandateId.trim().length > 200) errors.providerMandateId = "Use at most 200 characters";
  if ((d.scope ?? "").trim().length > 200) errors.scope = "Use at most 200 characters";
  if ((d.evidenceRef ?? "").trim().length > 500) errors.evidenceRef = "Use at most 500 characters";
  return errors;
}
