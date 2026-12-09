import { describe, expect, it } from 'vitest';
import { paymentConfirmedOf, paymentStatusOf, type MoneyFacts } from '../../src/modules/bookings/payment-status';
import { formatMinor, renderText } from '../../src/modules/finance/documents.service';

const m = (billed: number, captured: number, extra: Partial<MoneyFacts> = {}): MoneyFacts => ({ billedMinor: billed, creditedMinor: 0, capturedMinor: captured, refundedMinor: 0, ...extra });

describe('paymentStatusOf: the money decides, the booking state only adds awaiting_confirmation', () => {
  it('walk-in or confirmed booking: unpaid, part_paid, paid', () => {
    expect(paymentStatusOf('confirmed', m(15000, 0))).toBe('unpaid');
    expect(paymentStatusOf('confirmed', m(15000, 5000))).toBe('part_paid');
    expect(paymentStatusOf('confirmed', m(15000, 15000))).toBe('paid');
    expect(paymentStatusOf('completed', m(15000, 15000, { refundedMinor: 5000 }))).toBe('part_paid');
    expect(paymentStatusOf('live', m(15000, 5000, { creditedMinor: 10000 }))).toBe('paid');
  });
  it('a zero total has nothing due, whatever the state', () => {
    expect(paymentStatusOf('confirmed', m(0, 0))).toBe('nothing_due');
    expect(paymentStatusOf('completed', m(15000, 0, { creditedMinor: 15000 }))).toBe('nothing_due');
  });
  it('pending_payment awaits confirmation even when nothing was captured', () => {
    expect(paymentStatusOf('pending_payment', m(15000, 0))).toBe('awaiting_confirmation');
  });
  it('a no-show is not paid unless money was kept; cancelled or expired with nothing kept owe nothing', () => {
    expect(paymentStatusOf('no_show', m(15000, 0))).toBe('unpaid');
    expect(paymentStatusOf('no_show', m(15000, 15000))).toBe('paid');
    expect(paymentStatusOf('cancelled', m(15000, 15000, { refundedMinor: 15000 }))).toBe('nothing_due');
    expect(paymentStatusOf('expired', m(15000, 0))).toBe('nothing_due');
  });
  it('confirmed (legacy flag) follows captured against billed', () => {
    expect(paymentConfirmedOf('confirmed', m(15000, 0))).toBe(false);
    expect(paymentConfirmedOf('confirmed', m(15000, 15000))).toBe(true);
    expect(paymentConfirmedOf('no_show', m(15000, 0))).toBe(false);
    expect(paymentConfirmedOf('pending_payment', m(0, 0))).toBe(false);
    expect(paymentConfirmedOf('cancelled', m(15000, 15000))).toBe(false);
  });
});

describe('renderText: Paid by block', () => {
  const snap = {
    number: 'INV-1', kind: 'invoice', issuedAt: '2026-01-01T00:00:00Z', timezone: 'Asia/Kolkata', currency: 'INR', taxInclusive: true,
    venue: { name: 'V', taxRegistrationNumber: null }, customer: { id: 'c', displayName: 'C' },
    lines: [{ lineNo: 1, description: 'Session', amountMinor: '15000' }], totals: { totalMinor: '15000', tax: null },
  };
  it('lists each method, UTR, paid and balance; receipts and credit notes pass no block', () => {
    const t = renderText(snap, '2026-01-01', { lines: [{ method: 'cash', amountMinor: '7500', utr: null }, { method: 'upi', amountMinor: '7500', utr: 'U1' }], paidMinor: '15000', dueMinor: '0', asOfText: '2026-01-01 10:00 (Asia/Kolkata)' });
    expect(t).toContain('Paid by\nCash INR 75.00\nUPI INR 75.00 (UTR U1)\nPaid: INR 150.00\nBalance due INR 0.00, as of 2026-01-01 10:00 (Asia/Kolkata)');
    expect(renderText(snap, '2026-01-01')).not.toContain('Paid by');
    expect(formatMinor('7500', 'INR')).toBe('INR 75.00');
  });
});
