/**
 * U-8 tax configuration. Nothing here supplies a rate or a legal treatment: the owner enters every value
 * and should confirm them with their accountant. Only the shape of each entry is checked.
 */
export const GSTIN_PATTERN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
export const HSN_SAC_PATTERN = /^\d{4,8}$/;

export const ACCOUNTANT_NOTICE =
  "Verify with your accountant. These values are entered by you and are not checked against GST law. The system supplies no tax rates and gives no tax advice.";

export interface TaxDraft {
  rate: string;
  gstin: string;
  placeOfSupply: string;
  hsnSac: string;
  /** "" means the owner has not chosen. */
  inclusive: "" | "inclusive" | "exclusive";
}

export const emptyTaxDraft: TaxDraft = { rate: "", gstin: "", placeOfSupply: "", hsnSac: "", inclusive: "" };

/** `1800` basis points shown as `18` percent, and back. Returns null for an empty field and undefined for invalid input. */
export const bpsFromPercent = (v: string): number | null | undefined => {
  const t = v.trim();
  if (t === "") return null;
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(t)) return undefined;
  const bps = Math.round(Number(t) * 100);
  return bps >= 0 && bps <= 10000 ? bps : undefined;
};
export const percentFromBps = (bps: number | null) => (bps === null ? "" : String(bps / 100));

export interface TaxValues {
  taxRateBps: number | null;
  taxRegistrationNumber: string | null;
  placeOfSupply: string | null;
  hsnSac: string | null;
  taxInclusive: boolean | null;
}

/**
 * All blank means "no tax charged". Once any value is entered, the rate, GSTIN, place of supply, HSN or SAC
 * code and the inclusive or exclusive choice are all required: a rate is never assumed.
 * `extended` false is a backend that does not publish place of supply, HSN or SAC and the inclusive choice yet
 * (PROPOSED fields): only the rate and the GSTIN are required then, and the other three are never sent.
 */
export function validateTax(d: TaxDraft, extended = true): { errors: Record<string, string>; values: TaxValues | null } {
  const errors: Record<string, string> = {};
  const gstin = d.gstin.trim().toUpperCase();
  const place = d.placeOfSupply.trim();
  const hsn = d.hsnSac.trim();
  const any = [d.rate, gstin, ...(extended ? [place, hsn] : [])].some((x) => x.trim() !== "") || (extended && d.inclusive !== "");
  if (!any) return { errors, values: { taxRateBps: null, taxRegistrationNumber: null, placeOfSupply: null, hsnSac: null, taxInclusive: null } };

  const bps = bpsFromPercent(d.rate);
  if (bps === undefined) errors.taxRateBps = "Enter a percentage from 0 to 100 with at most 2 decimals";
  else if (bps === null) errors.taxRateBps = "Enter the tax rate yourself. No rate is assumed";
  if (gstin === "") errors.taxRegistrationNumber = "Enter the GSTIN";
  else if (!GSTIN_PATTERN.test(gstin)) errors.taxRegistrationNumber = "A GSTIN has 15 characters, for example 22AAAAA0000A1Z5. The format is checked, not whether it is registered";
  if (!extended) {
    if (Object.keys(errors).length) return { errors, values: null };
    return { errors, values: { taxRateBps: bps as number, taxRegistrationNumber: gstin, placeOfSupply: null, hsnSac: null, taxInclusive: null } };
  }
  if (place === "") errors.placeOfSupply = "Enter the place of supply (state or union territory)";
  else if (place.length > 100) errors.placeOfSupply = "Keep it under 100 characters";
  if (hsn === "") errors.hsnSac = "Enter the HSN or SAC code";
  else if (!HSN_SAC_PATTERN.test(hsn)) errors.hsnSac = "Use 4 to 8 digits";
  if (d.inclusive === "") errors.taxInclusive = "Choose whether prices include tax";

  if (Object.keys(errors).length) return { errors, values: null };
  return {
    errors,
    values: { taxRateBps: bps as number, taxRegistrationNumber: gstin, placeOfSupply: place, hsnSac: hsn, taxInclusive: d.inclusive === "inclusive" },
  };
}
