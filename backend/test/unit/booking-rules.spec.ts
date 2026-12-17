import { describe, expect, it } from 'vitest';
import { canonicalJson } from '../../src/common/db/idempotency.service';
import { localParts, withinOpeningHours, zonedToUtc, type Schedule } from '../../src/common/time';
import { computeCancellation } from '../../src/modules/bookings/cancellation';
import { permittedActions } from '../../src/modules/bookings/bookings.service';
import { peakUsage } from '../../src/modules/bookings/stock';
import { DEFAULT_RULES, bookingRules, cancellation, policyPayload, tariffPayload } from '../../src/modules/config/policy-schemas';
import { BookingContextService } from '../../src/modules/bookings/booking-context.service';

const d = (s: string) => new Date(s);

describe('accessory stock sweep (whole interval, half-open)', () => {
  const a = (s: string, e: string, qty = 1) => ({ startAt: d(s), endAt: d(e), qty });
  it('adjacent allocations never stack', () => {
    expect(peakUsage([a('2030-01-01T10:00Z', '2030-01-01T11:00Z'), a('2030-01-01T11:00Z', '2030-01-01T12:00Z')], d('2030-01-01T10:00Z'), d('2030-01-01T12:00Z'))).toBe(1);
  });
  it('detects mid-interval overlap that the start instant would miss', () => {
    const allocs = [a('2030-01-01T10:30Z', '2030-01-01T11:30Z')];
    expect(peakUsage(allocs, d('2030-01-01T10:00Z'), d('2030-01-01T12:00Z'))).toBe(1);
    expect(peakUsage(allocs, d('2030-01-01T11:30Z'), d('2030-01-01T12:00Z'))).toBe(0);
  });
  it('sums quantities (maintenance qty) and ignores non-overlapping ones', () => {
    const allocs = [a('2030-01-01T10:00Z', '2030-01-01T12:00Z', 2), a('2030-01-01T11:00Z', '2030-01-01T13:00Z', 1), a('2030-01-01T14:00Z', '2030-01-01T15:00Z', 9)];
    expect(peakUsage(allocs, d('2030-01-01T10:00Z'), d('2030-01-01T13:00Z'))).toBe(3);
  });
});

describe('free minutes from a start', () => {
  const busy = [{ startAt: d('2030-01-01T11:00Z'), endAt: d('2030-01-01T12:00Z') }];
  it('full, partial and none', () => {
    expect(BookingContextService.freeMinutesFrom(busy, d('2030-01-01T09:00Z'), 60)).toBe(60);
    expect(BookingContextService.freeMinutesFrom(busy, d('2030-01-01T10:30Z'), 60)).toBe(30);
    expect(BookingContextService.freeMinutesFrom(busy, d('2030-01-01T11:30Z'), 60)).toBe(0);
    expect(BookingContextService.freeMinutesFrom(busy, d('2030-01-01T12:00Z'), 60)).toBe(60);
  });
});

describe('time zone handling', () => {
  it('converts local wall time in Asia/Kolkata (UTC+05:30)', () => {
    expect(zonedToUtc('2030-06-01', 10 * 60, 'Asia/Kolkata').toISOString()).toBe('2030-06-01T04:30:00.000Z');
    expect(localParts(d('2030-06-01T20:00:00Z'), 'Asia/Kolkata')).toMatchObject({ date: '2030-06-02', minutes: 90 });
  });
  const weekly = (weekday: number, o: string, c: string, overnight = false) => ({ weekday, opensLocal: o, closesLocal: c, overnight });
  const sched: Schedule = { weekly: [0, 1, 2, 3, 4, 5, 6].map((w) => weekly(w, '10:00', '22:00')), exceptions: [] };
  it('accepts intervals fully inside a window and rejects ones that cross open/close', () => {
    expect(withinOpeningHours(sched, 'Asia/Kolkata', d('2030-06-01T04:30:00Z'), d('2030-06-01T05:30:00Z'))).toBe(true);
    expect(withinOpeningHours(sched, 'Asia/Kolkata', d('2030-06-01T04:00:00Z'), d('2030-06-01T05:00:00Z'))).toBe(false);
    expect(withinOpeningHours(sched, 'Asia/Kolkata', d('2030-06-01T16:00:00Z'), d('2030-06-01T17:30:00Z'))).toBe(false);
    expect(withinOpeningHours(sched, 'Asia/Kolkata', d('2030-06-01T15:30:00Z'), d('2030-06-01T16:30:00Z'))).toBe(true);
  });
  it('supports overnight windows and closed-day exceptions', () => {
    const night: Schedule = { weekly: [0, 1, 2, 3, 4, 5, 6].map((w) => weekly(w, '18:00', '02:00', true)), exceptions: [{ startDate: '2030-06-02', endDate: '2030-06-02', closed: true }] };
    expect(withinOpeningHours(night, 'Asia/Kolkata', d('2030-06-01T19:30:00Z'), d('2030-06-01T20:30:00Z'))).toBe(true); // 01:00-02:00 local on the 2nd, window opened the 1st
    expect(withinOpeningHours(night, 'Asia/Kolkata', d('2030-06-02T13:00:00Z'), d('2030-06-02T14:00:00Z'))).toBe(false); // closed exception day
  });
});

describe('cancellation fee math (integer paise, half-up, fixed XOR percent)', () => {
  const now = d('2030-01-01T10:00:00Z');
  const start = d('2030-01-01T12:00:00Z');
  const pol = (o: object) => cancellation.parse({ kind: 'cancellation', ...o });
  it('none: full refund', () => {
    expect(computeCancellation({ policy: pol({}), capturedMinor: 10000, previousRefundsMinor: 0, startAt: start, now })).toEqual({ feeMinor: 0, refundMinor: 10000 });
  });
  it('percent rounds half-up once and subtracts previous refunds', () => {
    expect(computeCancellation({ policy: pol({ mode: 'percent', percent: 12.5 }), capturedMinor: 10001, previousRefundsMinor: 0, startAt: start, now }).feeMinor).toBe(1250);
    expect(computeCancellation({ policy: pol({ mode: 'percent', percent: 50 }), capturedMinor: 1001, previousRefundsMinor: 0, startAt: start, now }).feeMinor).toBe(501);
    expect(computeCancellation({ policy: pol({ mode: 'percent', percent: 10 }), capturedMinor: 10000, previousRefundsMinor: 2000, startAt: start, now })).toEqual({ feeMinor: 1000, refundMinor: 7000 });
  });
  it('fixed is capped at the captured amount and never makes refund negative', () => {
    expect(computeCancellation({ policy: pol({ mode: 'fixed', fixedMinor: '50000' }), capturedMinor: 12000, previousRefundsMinor: 0, startAt: start, now })).toEqual({ feeMinor: 12000, refundMinor: 0 });
    expect(computeCancellation({ policy: pol({ mode: 'fixed', fixedMinor: '1000' }), capturedMinor: 5000, previousRefundsMinor: 6000, startAt: start, now }).refundMinor).toBe(0);
  });
  it('is free inside the free window', () => {
    const p = pol({ mode: 'fixed', fixedMinor: '1000', freeUntilMinutesBefore: 60 });
    expect(computeCancellation({ policy: p, capturedMinor: 5000, previousRefundsMinor: 0, startAt: start, now }).feeMinor).toBe(0);
    expect(computeCancellation({ policy: p, capturedMinor: 5000, previousRefundsMinor: 0, startAt: start, now: d('2030-01-01T11:30:00Z') }).feeMinor).toBe(1000);
  });
  it('rejects a policy with both fixed and percent', () => {
    expect(cancellation.safeParse({ kind: 'cancellation', mode: 'fixed', fixedMinor: '1', percent: 5 }).success).toBe(false);
    expect(cancellation.safeParse({ kind: 'cancellation', mode: 'percent' }).success).toBe(false);
  });
});

describe('policy defaults and payloads', () => {
  it('ships the confirmed defaults', () => {
    expect(DEFAULT_RULES.booking_rules.leadTimeMinutes).toBe(10);
    expect(DEFAULT_RULES.hold.holdMinutes).toBe(7);
    expect(DEFAULT_RULES.showup.graceMinutes).toBe(10); // Round 3: was 15
  });
  it('requires a game by default, and versions published before the setting existed parse as requiring one', () => {
    expect(DEFAULT_RULES.booking_rules.requireGame).toBe(true);
    expect(bookingRules.parse({ kind: 'booking_rules', slotIntervalMinutes: 30, leadTimeMinutes: 20, horizonDays: 30 }).requireGame).toBe(true);
    expect(bookingRules.parse({ kind: 'booking_rules', requireGame: false }).requireGame).toBe(false);
    expect(bookingRules.safeParse({ kind: 'booking_rules', requireGame: 'no' }).success).toBe(false);
  });
  it('rejects unknown keys and kinds', () => {
    expect(policyPayload.safeParse({ kind: 'showup', graceMinutes: 5, extra: 1 }).success).toBe(false);
    expect(policyPayload.safeParse({ kind: 'nope' }).success).toBe(false);
  });
  it('tariff payload requires string integer amounts', () => {
    expect(tariffPayload.safeParse({ lines: [{ targetKind: 'station', targetId: '11111111-1111-4111-8111-111111111111', durationMinutes: 60, amountMinor: '100.5' }] }).success).toBe(false);
  });
});

describe('booking helpers', () => {
  it('permitted actions follow the state machine and the single shift', () => {
    expect(permittedActions({ state: 'confirmed', shiftCount: 0 })).toContain('shift');
    expect(permittedActions({ state: 'confirmed', shiftCount: 1 })).not.toContain('shift');
    expect(permittedActions({ state: 'live', shiftCount: 0 })).toEqual(['complete_session', 'extend_session', 'change_game', 'add_bar_order']);
    const w = { state: 'live' as const, shiftCount: 0, scheduledEndAt: new Date(2_000_000) };
    expect(permittedActions(w, 1, 0, 1_000_000)).toEqual(['complete_session', 'end_early', 'extend_session', 'change_game', 'add_bar_order']); // time left in the booked window
    expect(permittedActions(w, 1, 0, 2_000_001)).toEqual(['complete_session', 'extend_session', 'change_game', 'add_bar_order']); // past the end: no early end, but extend
    expect(permittedActions({ state: 'live', shiftCount: 0 }, 1, 5000)).toEqual(['complete_session', 'extend_session', 'change_game', 'add_bar_order', 'collect_payment']);
    expect(permittedActions({ state: 'cancelled', shiftCount: 0 })).toEqual([]);
  });
  it('canonical JSON ignores key order and undefined', () => {
    expect(canonicalJson({ b: 1, a: { d: [1, { y: 1, x: 2 }], c: undefined } })).toBe(canonicalJson({ a: { d: [1, { x: 2, y: 1 }] }, b: 1 }));
    expect(canonicalJson({ a: 1 })).not.toBe(canonicalJson({ a: 2 }));
  });
});
