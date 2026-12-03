import { describe, expect, it } from 'vitest';
import { businessYear, documentNumber, GSTIN_RE, HSN_SAC_RE, outstandingMinor, PLACE_OF_SUPPLY_RE, taxForLines, taxInclusive } from '../../src/modules/billing/invoice-math';
import { formatMinor, renderText } from '../../src/modules/finance/documents.service';

describe('invoice numbering and tax math (U-8, U-9 defaults)', () => {
  it('extracts tax from tax-inclusive amounts, half-up to the paisa', () => {
    expect(taxInclusive(11800, 1800)).toEqual({ taxMinor: 1800, netMinor: 10000 });
    expect(taxInclusive(10000, 1800)).toEqual({ taxMinor: 1525, netMinor: 8475 }); // 1525.42 -> 1525
    expect(taxInclusive(1, 1800)).toEqual({ taxMinor: 0, netMinor: 1 });
    expect(taxInclusive(59, 1800)).toEqual({ taxMinor: 9, netMinor: 50 }); // 9.0 exactly
    expect(taxInclusive(5000, null)).toEqual({ taxMinor: 0, netMinor: 5000 });
    expect(taxInclusive(5000, 0)).toEqual({ taxMinor: 0, netMinor: 5000 });
    expect(taxInclusive(5000, 10000)).toEqual({ taxMinor: 2500, netMinor: 2500 });
    expect(taxInclusive(Number.MAX_SAFE_INTEGER, 1800).taxMinor + taxInclusive(Number.MAX_SAFE_INTEGER, 1800).netMinor).toBe(Number.MAX_SAFE_INTEGER);
  });

  it('rejects invalid amounts and rates', () => {
    expect(() => taxInclusive(-1, 1800)).toThrow(RangeError);
    expect(() => taxInclusive(1.5, 1800)).toThrow(RangeError);
    expect(() => taxInclusive(100, 10001)).toThrow(RangeError);
    expect(() => taxInclusive(100, 12.5)).toThrow(RangeError);
  });

  it('rounds per line and the printed lines always add up to the totals', () => {
    const t = taxForLines([10000, 2500, 1], 1800);
    expect(t.totalMinor).toBe(12501);
    expect(t.taxMinor).toBe(t.lines.reduce((s, l) => s + l.taxMinor, 0));
    expect(t.netMinor + t.taxMinor).toBe(t.totalMinor);
  });

  it('labels business years and pads numbers', () => {
    expect(businessYear('2026-01-01', 1)).toBe('2026');
    expect(businessYear('2026-12-31', 1)).toBe('2026');
    expect(businessYear('2026-03-31', 4)).toBe('2025-26');
    expect(businessYear('2026-04-01', 4)).toBe('2026-27');
    expect(businessYear('2099-07-01', 4)).toBe('2099-00');
    expect(documentNumber('INV', '2026', 1)).toBe('INV-2026-000001');
    expect(documentNumber('CN', '2026-27', 123456)).toBe('CN-2026-27-123456');
  });

  it('computes outstanding dues net of credit notes and processed refunds, never negative', () => {
    expect(outstandingMinor({ billedMinor: 15000, creditedMinor: 0, capturedMinor: 5000, refundedMinor: 0 })).toBe(10000);
    expect(outstandingMinor({ billedMinor: 15000, creditedMinor: 0, capturedMinor: 15000, refundedMinor: 0 })).toBe(0);
    // A refund backed by a credit note does not reopen the due.
    expect(outstandingMinor({ billedMinor: 15000, creditedMinor: 4000, capturedMinor: 15000, refundedMinor: 4000 })).toBe(0);
    // Overpayment is not a negative due.
    expect(outstandingMinor({ billedMinor: 15000, creditedMinor: 0, capturedMinor: 30000, refundedMinor: 0 })).toBe(0);
  });

  it('formats money and renders printable text only from the snapshot', () => {
    expect(formatMinor('12345', 'INR')).toBe('INR 123.45');
    expect(formatMinor(5, 'INR')).toBe('INR 0.05');
    const text = renderText({
      number: 'INV-2026-000001', kind: 'invoice', issuedAt: '2026-01-01T00:00:00Z', timezone: 'Asia/Kolkata', currency: 'INR', taxInclusive: true,
      venue: { name: 'Zone', taxRegistrationNumber: 'GST123', placeOfSupply: '27' }, customer: { id: 'c', displayName: 'Asha' },
      lines: [{ lineNo: 1, description: 'Station S1 (60 min)', amountMinor: '11800', taxMinor: '1800', netMinor: '10000', rateBps: 1800, hsnSac: '997212' }],
      totals: { totalMinor: '11800', tax: { rateBps: 1800, taxMinor: '1800', netMinor: '10000' } }, reference: 'BMZ-1',
    }, '2026-01-01');
    expect(text).toContain('TAX INVOICE INV-2026-000001');
    expect(text).toContain('GSTIN: GST123');
    expect(text).toContain('Place of supply: 27');
    expect(text).toContain('Station S1 (60 min) [HSN/SAC 997212]');
    expect(text).toContain('Total: INR 118.00');
    expect(text).toContain('Includes tax at 18.00%: INR 18.00 (net INR 100.00)');
  });

  it('[U-8] GSTIN, place of supply and HSN/SAC formats (format only, no rates or legal treatment)', () => {
    expect(GSTIN_RE.test('27ABCDE1234F1Z5')).toBe(true);
    expect(GSTIN_RE.test('29AAAAA0000A1Z9')).toBe(true);
    for (const bad of ['27ABCDE1234F1Z', '27abcde1234f1z5', '00ABCDE1234F1Z5', '27ABCDE1234F1X5', '27ABCDE12345F1Z5', '']) expect(GSTIN_RE.test(bad), bad).toBe(false);
    for (const ok of ['01', '27', '38', '97', '99']) expect(PLACE_OF_SUPPLY_RE.test(ok), ok).toBe(true);
    for (const bad of ['0', '00', '39', '7', '270']) expect(PLACE_OF_SUPPLY_RE.test(bad), bad).toBe(false);
    for (const ok of ['9972', '997212', '99721200']) expect(HSN_SAC_RE.test(ok), ok).toBe(true);
    for (const bad of ['997', '997212001', 'ABCD', '99.72']) expect(HSN_SAC_RE.test(bad), bad).toBe(false);
  });
});
