import { describe, expect, it } from 'vitest';
import { proRataCreditMinor, refundableCreditMinor, unusedWindow } from '../../src/modules/billing/charge-math';
import { outstandingMinor, taxForLines, taxInclusive } from '../../src/modules/billing/invoice-math';

/** Deterministic pseudo-random numbers so a failure reproduces. */
function rng(seed: number) {
  let s = seed;
  return (max: number) => {
    s = (s * 1_103_515_245 + 12_345) & 0x7fffffff;
    return s % max;
  };
}
const MIN = 60_000;

describe('early end arithmetic', () => {
  it('counts whole unused minutes of the booked window; a part minute counts as played; overrun leaves nothing', () => {
    const end = 100 * MIN;
    expect(unusedWindow(end, 61 * MIN, 60)).toEqual({ unusedMinutes: 39, playedMinutes: 21 });
    expect(unusedWindow(end, 61 * MIN + 30_000, 60)).toEqual({ unusedMinutes: 38, playedMinutes: 22 }); // 38.5 left: 38 credited
    expect(unusedWindow(end, end, 60)).toEqual({ unusedMinutes: 0, playedMinutes: 60 });
    expect(unusedWindow(end, end + 10 * MIN, 60)).toEqual({ unusedMinutes: 0, playedMinutes: 60 });
    expect(unusedWindow(end, 0, 60)).toEqual({ unusedMinutes: 60, playedMinutes: 0 }); // never more than the reserved minutes
  });

  it('credits the proportional share of what was billed, floored to the paisa', () => {
    expect(proRataCreditMinor(15000, 60, 39)).toBe(9750);
    expect(proRataCreditMinor(7500, 60, 39)).toBe(4875);
    expect(proRataCreditMinor(10001, 60, 1)).toBe(166); // 166.68 floors
    expect(proRataCreditMinor(0, 60, 30)).toBe(0);
    expect(proRataCreditMinor(15000, 60, 0)).toBe(0);
    expect(proRataCreditMinor(15000, 60, 80)).toBe(15000); // capped at the whole bill
    expect(proRataCreditMinor(Number.MAX_SAFE_INTEGER, 90, 45)).toBe(Math.floor(Number.MAX_SAFE_INTEGER / 2));
  });

  it('property: credit + kept = billed for every split, the credit never exceeds the bill and grows with the unused minutes', () => {
    const r = rng(7);
    for (let i = 0; i < 5000; i++) {
      const billed = r(5_000_000);
      const reserved = 15 * (1 + r(16));
      const unused = r(reserved + 1);
      const credit = proRataCreditMinor(billed, reserved, unused);
      expect(credit).toBeGreaterThanOrEqual(0);
      expect(credit).toBeLessThanOrEqual(billed);
      expect(credit + (billed - credit)).toBe(billed);
      if (unused > 0) expect(credit).toBeGreaterThanOrEqual(proRataCreditMinor(billed, reserved, unused - 1));
      // the venue never loses a paisa to rounding: credit <= exact share
      expect(credit * reserved).toBeLessThanOrEqual(billed * unused);
    }
  });

  it('property: GST of the credit note and of what is kept add up to the GST of the whole (within one paisa per document), and each document adds up on its own', () => {
    const r = rng(11);
    for (let i = 0; i < 3000; i++) {
      const billed = r(2_000_000) + 1;
      const rate = [0, 500, 1200, 1800, 2800][r(5)]!;
      const credit = proRataCreditMinor(billed, 60, r(61));
      const kept = billed - credit;
      for (const amount of [credit, kept]) {
        const t = taxInclusive(amount, rate);
        expect(t.taxMinor + t.netMinor).toBe(amount); // net + tax is the printed total, exactly
      }
      const whole = taxInclusive(billed, rate).taxMinor;
      const parts = taxInclusive(credit, rate).taxMinor + taxInclusive(kept, rate).taxMinor;
      expect(Math.abs(whole - parts)).toBeLessThanOrEqual(1); // per-document half-up rounding, as the engine does for every document
      const doc = taxForLines([credit], rate);
      expect(doc.totalMinor).toBe(credit);
      expect(doc.netMinor + doc.taxMinor).toBe(credit);
    }
  });

  it('a refund is only what was paid in excess of the reduced bill: never more than the credit, never more than the money kept', () => {
    expect(refundableCreditMinor(9750, 15000, 15000)).toBe(9750); // fully paid: the whole credit
    expect(refundableCreditMinor(9750, 15000, 3000)).toBe(0); // part paid: the credit only shrinks the bill
    expect(refundableCreditMinor(9750, 15000, 7000)).toBe(1750); // 7000 kept vs a new bill of 5250
    expect(refundableCreditMinor(9750, 15000, 0)).toBe(0);
    const r = rng(3);
    for (let i = 0; i < 5000; i++) {
      const billed = r(1_000_000);
      const credit = r(billed + 1);
      const kept = r(billed + 1);
      const refund = refundableCreditMinor(credit, billed, kept);
      expect(refund).toBeGreaterThanOrEqual(0);
      expect(refund).toBeLessThanOrEqual(credit);
      expect(refund).toBeLessThanOrEqual(kept);
      // after the credit and the refund the booking is never under-collected relative to what it owes now, nor over-refunded
      const due = outstandingMinor({ billedMinor: billed - credit, creditedMinor: 0, capturedMinor: kept, refundedMinor: refund });
      expect(kept - refund).toBeGreaterThanOrEqual(Math.min(kept, billed - credit));
      expect(due).toBe(Math.max(0, billed - credit - (kept - refund)));
    }
  });
});
