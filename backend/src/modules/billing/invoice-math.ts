/**
 * Pure numbering and tax arithmetic for invoices, receipts and credit notes (DECISIONS U-8, pending owner confirmation).
 * All amounts are integer minor units (paise). Prices are tax-inclusive: tax is extracted from the amount, never added to it.
 */

/** Format of an Indian GSTIN: 2-digit state code, 10-character PAN, entity number, 'Z', check character. Format only; the check character is not verified. */
export const GSTIN_RE = /^(0[1-9]|[12][0-9]|3[0-8]|9[79])[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
/** GST state code used as place of supply (two digits, 01..38 plus 97 and 99). Configuration only. */
export const PLACE_OF_SUPPLY_RE = /^(0[1-9]|[12][0-9]|3[0-8]|9[79])$/;
/** HSN (4 to 8 digits) or SAC (6 digits) code. */
export const HSN_SAC_RE = /^\d{4,8}$/;

export type DocumentSeries = 'INV' | 'RCP' | 'CN';

/** Tax contained in a tax-inclusive amount, half-up to the minor unit. BigInt keeps `amount * rate` exact for any safe amount. */
export function taxInclusive(amountMinor: number, rateBps: number | null | undefined): { taxMinor: number; netMinor: number } {
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 0) throw new RangeError('amountMinor must be a non-negative safe integer');
  if (!rateBps) return { taxMinor: 0, netMinor: amountMinor };
  if (!Number.isInteger(rateBps) || rateBps < 0 || rateBps > 10_000) throw new RangeError('rateBps must be an integer in 0..10000');
  const gross = BigInt(rateBps) + 10_000n;
  const tax = (BigInt(amountMinor) * BigInt(rateBps) * 2n + gross) / (gross * 2n);
  return { taxMinor: Number(tax), netMinor: amountMinor - Number(tax) };
}

/** Tax per line, then summed (line level rounding, so printed lines always add up to the printed total). */
export function taxForLines(amounts: number[], rateBps: number | null | undefined) {
  const lines = amounts.map((a) => ({ amountMinor: a, ...taxInclusive(a, rateBps) }));
  return { lines, totalMinor: lines.reduce((s, l) => s + l.amountMinor, 0), taxMinor: lines.reduce((s, l) => s + l.taxMinor, 0), netMinor: lines.reduce((s, l) => s + l.netMinor, 0) };
}

/**
 * Business-year label for a venue-local date. `startMonth` 1 gives the calendar year ("2026"); another start month gives
 * the year in which the business year began plus the short end year ("2026-27" for a year starting in April).
 */
export function businessYear(localDate: string, startMonth: number): string {
  const [y, m] = localDate.split('-').map(Number) as [number, number];
  if (startMonth === 1) return String(y);
  const start = m >= startMonth ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

export function documentNumber(series: DocumentSeries, period: string, seq: number): string {
  return `${series}-${period}-${String(seq).padStart(6, '0')}`;
}

/** Money still owed on a booking: what was billed, less credit notes, less money actually kept (captured minus processed refunds). Never negative. */
export function outstandingMinor(p: { billedMinor: number; creditedMinor: number; capturedMinor: number; refundedMinor: number }): number {
  return Math.max(0, p.billedMinor - p.creditedMinor - (p.capturedMinor - p.refundedMinor));
}
