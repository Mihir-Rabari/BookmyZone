import { describe, expect, it } from 'vitest';
import { priceBooking, type TariffLine } from '../../src/modules/pricing/engine';
import { computeCancellation } from '../../src/modules/bookings/cancellation';
import { cancellation, DEFAULT_RULES, showup } from '../../src/modules/config/policy-schemas';

const S = '11111111-1111-4111-8111-111111111111';
const T = '22222222-2222-4222-8222-222222222222';
const line = (durationMinutes: number, amountMinor: number, playerCount: number | null = null): TariffLine => ({ targetKind: 'station_type', targetId: T, durationMinutes, amountMinor, mode: 'base', playerCount });
const base = { stationId: S, stationTypeId: T, players: 2 };

describe('Round 3 policies (unit)', () => {
  it('U-1: reserved duration is priced from the exact configured line or hours x hourly + 30 minute price; there is no rounding or prorating', () => {
    const tariff = [line(30, 10000), line(60, 15000)];
    expect(priceBooking({ ...base, durationMinutes: 30, tariff }).totalMinor).toBe(10000);
    expect(priceBooking({ ...base, durationMinutes: 60, tariff }).totalMinor).toBe(15000);
    // 45 minutes would be 12500 if prorated or 15000 if rounded up; neither happens
    expect(() => priceBooking({ ...base, durationMinutes: 45, tariff })).toThrow();
    // Simulator semantics (task sim-pricing-round): whole hours x hourly + the custom 30 minute price for a trailing half hour.
    expect(priceBooking({ ...base, durationMinutes: 90, tariff }).totalMinor).toBe(25000);
  });

  it('U-14: player count is a tariff line key, with no separate hourly surcharge', () => {
    const tariff = [line(60, 15000), line(60, 22000, 4)];
    expect(priceBooking({ ...base, players: 2, durationMinutes: 60, tariff }).totalMinor).toBe(15000);
    expect(priceBooking({ ...base, players: 4, durationMinutes: 60, tariff }).totalMinor).toBe(22000);
    expect(priceBooking({ ...base, players: 4, durationMinutes: 60, tariff }).lines).toHaveLength(1);
  });

  it('U-2: the default cancellation policy charges no fee; a configured fee uses the captured amount and the deadline', () => {
    const startAt = new Date('2030-01-01T10:00:00Z');
    const at = (minutesBefore: number) => new Date(startAt.getTime() - minutesBefore * 60_000);
    const none = computeCancellation({ policy: DEFAULT_RULES.cancellation, capturedMinor: 15000, previousRefundsMinor: 0, startAt, now: at(1) });
    expect(none).toEqual({ feeMinor: 0, refundMinor: 15000 });
    expect(DEFAULT_RULES.cancellation.mode).toBe('none');
    const pct = cancellation.parse({ kind: 'cancellation', mode: 'percent', percent: 10, freeUntilMinutesBefore: 120 });
    expect(computeCancellation({ policy: pct, capturedMinor: 15000, previousRefundsMinor: 0, startAt, now: at(121) })).toEqual({ feeMinor: 0, refundMinor: 15000 }); // before the deadline
    expect(computeCancellation({ policy: pct, capturedMinor: 15000, previousRefundsMinor: 0, startAt, now: at(119) })).toEqual({ feeMinor: 1500, refundMinor: 13500 });
    // partly paid: the fee basis is what was captured, never the booking price, and never exceeds it
    expect(computeCancellation({ policy: pct, capturedMinor: 5000, previousRefundsMinor: 0, startAt, now: at(10) })).toEqual({ feeMinor: 500, refundMinor: 4500 });
    const fixed = cancellation.parse({ kind: 'cancellation', mode: 'fixed', fixedMinor: '9000' });
    expect(computeCancellation({ policy: fixed, capturedMinor: 5000, previousRefundsMinor: 0, startAt, now: at(10) })).toEqual({ feeMinor: 5000, refundMinor: 0 });
  });

  it('grace: default is 10 minutes and can be configured to 0', () => {
    expect(DEFAULT_RULES.showup.graceMinutes).toBe(10);
    expect(showup.parse({ kind: 'showup' }).graceMinutes).toBe(10);
    expect(showup.parse({ kind: 'showup', graceMinutes: 0 }).graceMinutes).toBe(0);
  });
});
