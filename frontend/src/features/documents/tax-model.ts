/**
 * U-8 tax configuration (published contract: GET and PATCH /invoice-settings). Nothing here supplies a rate or a legal
 * treatment: the owner enters every value and should confirm them with their accountant. Only the shape of each entry
 * is checked. Prices are tax inclusive: the backend refuses tax exclusive pricing (400 exclusive_unsupported).
 */
export const GSTIN_PATTERN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
export const HSN_SAC_PATTERN = /^\d{4,8}$/;
/** GST state code, two digits. */
export const PLACE_OF_SUPPLY_PATTERN = /^\d{2}$/;

export const ACCOUNTANT_NOTICE =
  "Verify with your accountant. These values are entered by you and are not checked against GST law. The system supplies no tax rates and gives no tax advice.";

export interface TaxDraft {
  rate: string;
  gstin: string;
  /** Two digit GST state code. */
  taxPlaceOfSupply: string;
  taxHsnSac: string;
  /** Optional separate code for membership lines. */
  taxHsnSacMembership: string;
}

export const emptyTaxDraft: TaxDraft = { rate: "", gstin: "", taxPlaceOfSupply: "", taxHsnSac: "", taxHsnSacMembership: "" };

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
  taxPlaceOfSupply: string | null;
  taxHsnSac: string | null;
  taxHsnSacMembership: string | null;
  taxInclusive: true;
}

const orNull = (s: string) => (s.trim() === "" ? null : s.trim());

/**
 * Every field is optional, as in the backend. A rate is never assumed: it is null until the owner types one.
 * Missing GSTIN, place of supply or HSN or SAC with a rate set is not blocked; the server answers `taxWarnings`
 * and the form shows them.
 */
export function validateTax(d: TaxDraft): { errors: Record<string, string>; values: TaxValues | null } {
  const errors: Record<string, string> = {};
  const gstin = d.gstin.trim().toUpperCase();
  const bps = bpsFromPercent(d.rate);
  if (bps === undefined) errors.taxRateBps = "Enter a percentage from 0 to 100 with at most 2 decimals";
  if (gstin !== "" && !GSTIN_PATTERN.test(gstin)) errors.taxRegistrationNumber = "A GSTIN has 15 characters, for example 22AAAAA0000A1Z5. The format is checked, not whether it is registered";
  if (d.taxPlaceOfSupply.trim() !== "" && !PLACE_OF_SUPPLY_PATTERN.test(d.taxPlaceOfSupply.trim())) errors.taxPlaceOfSupply = "Use the two digit GST state code";
  for (const k of ["taxHsnSac", "taxHsnSacMembership"] as const) if (d[k].trim() !== "" && !HSN_SAC_PATTERN.test(d[k].trim())) errors[k] = "Use 4 to 8 digits";
  if (Object.keys(errors).length) return { errors, values: null };
  return {
    errors,
    values: {
      taxRateBps: bps as number | null,
      taxRegistrationNumber: gstin === "" ? null : gstin,
      taxPlaceOfSupply: orNull(d.taxPlaceOfSupply),
      taxHsnSac: orNull(d.taxHsnSac),
      taxHsnSacMembership: orNull(d.taxHsnSacMembership),
      taxInclusive: true,
    },
  };
}
