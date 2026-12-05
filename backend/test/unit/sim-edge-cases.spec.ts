import { describe, expect, it } from 'vitest';
import { AppException } from '../../src/common/errors/app-exception';
import { composeDuration, priceBooking, type PriceInput, type TariffLine, type TariffMode, type TariffTarget } from '../../src/modules/pricing/engine';
import { monthKey } from '../../src/modules/loyalty/loyalty-ledger.service';
import { selectReservation } from '../../src/modules/benefits/loyalty-engine';
import { isDurationAllowed, bookingRules } from '../../src/modules/config/policy-schemas';
import { peakUsage } from '../../src/modules/bookings/stock';
import { BookingContextService } from '../../src/modules/bookings/booking-context.service';

const S = 's1';
const T = 't1';
const G = 'g1';
const A = 'a1';
const A2 = 'a2';
const B = 'b1';
const line = (kind: TariffTarget, id: string, duration: number, amountMinor: number, mode: TariffMode = 'base', playerCount: number | null = null): TariffLine => ({ targetKind: kind, targetId: id, durationMinutes: duration, amountMinor, mode, playerCount });
const base: PriceInput = { stationId: S, stationTypeId: T, players: 2, durationMinutes: 60, tariff: [] };
const total = (o: Partial<PriceInput>) => priceBooking({ ...base, ...o }).totalMinor;
const code = (o: Partial<PriceInput>) => {
  try {
    priceBooking({ ...base, ...o });
  } catch (e) {
    return (e as AppException).code;
  }
  return 'ok';
};
const typeLines = [line('station_type', T, 60, 10000), line('station_type', T, 30, 6000)];

describe('simulator pricing: duration composition (hours x hourly + custom 30 minute price)', () => {
  it('prices whole hours as hours x hourly', () => {
    expect(total({ tariff: typeLines, durationMinutes: 60 })).toBe(10000);
    expect(total({ tariff: typeLines, durationMinutes: 120 })).toBe(20000);
    expect(total({ tariff: typeLines, durationMinutes: 180 })).toBe(30000);
  });
  it('prices 30 minutes with the custom half-hour price (not half the hourly)', () => {
    expect(total({ tariff: typeLines, durationMinutes: 30 })).toBe(6000);
  });
  it('1.5h = 1 x hourly + the 30 minute price; 2.5h = 2 x hourly + the 30 minute price', () => {
    expect(total({ tariff: typeLines, durationMinutes: 90 })).toBe(16000);
    expect(total({ tariff: typeLines, durationMinutes: 150 })).toBe(26000);
  });
  it('a blank 30 minute price blocks 30 minutes and every trailing half hour (90, 150) but not whole hours', () => {
    const t = [line('station_type', T, 60, 10000)];
    expect(code({ tariff: t, durationMinutes: 30 })).toBe('HALF_HOUR_NOT_BOOKABLE');
    expect(code({ tariff: t, durationMinutes: 90 })).toBe('HALF_HOUR_NOT_BOOKABLE');
    expect(code({ tariff: t, durationMinutes: 150 })).toBe('HALF_HOUR_NOT_BOOKABLE');
    expect(total({ tariff: t, durationMinutes: 60 })).toBe(10000);
    expect(total({ tariff: t, durationMinutes: 120 })).toBe(20000);
  });
  it('durations that are not whole hours or half hours are PRICE_MISSING (no prorating, no rounding)', () => {
    expect(code({ tariff: typeLines, durationMinutes: 45 })).toBe('PRICE_MISSING');
    expect(code({ tariff: typeLines, durationMinutes: 75 })).toBe('PRICE_MISSING');
    expect(code({ tariff: typeLines, durationMinutes: 15 })).toBe('PRICE_MISSING');
  });
  it('a configured exact duration line (for example a 3 hour package) wins over the composition', () => {
    expect(total({ tariff: [...typeLines, line('station_type', T, 180, 25000)], durationMinutes: 180 })).toBe(25000);
    expect(total({ tariff: [...typeLines, line('station_type', T, 90, 14000)], durationMinutes: 90 })).toBe(14000);
  });
  it('no hourly line and no exact line is PRICE_MISSING', () => {
    expect(code({ tariff: [line('station_type', T, 30, 6000)], durationMinutes: 60 })).toBe('PRICE_MISSING');
    expect(code({ tariff: [], durationMinutes: 60 })).toBe('PRICE_MISSING');
  });
  it('composeDuration reports the composition used', () => {
    expect(composeDuration(typeLines, 90)).toMatchObject({ amountMinor: 16000, composition: '1x60min+30min' });
    expect(composeDuration([line('station_type', T, 60, 10000)], 30)).toBe('half_hour_blocked');
  });
});

describe('simulator pricing: per station, per player count and station-type fallback', () => {
  const stationLines = [line('station', S, 60, 12000), line('station', S, 30, 7000)];
  it('a station line beats the station-type line', () => {
    expect(total({ tariff: [...typeLines, ...stationLines] })).toBe(12000);
    expect(total({ tariff: [...typeLines, ...stationLines], durationMinutes: 30 })).toBe(7000);
    expect(total({ tariff: [...typeLines, ...stationLines], durationMinutes: 90 })).toBe(19000);
  });
  it('a station without any line falls back to its station-type lines', () => {
    expect(total({ stationId: 'other', tariff: [...typeLines, ...stationLines] })).toBe(10000);
    expect(total({ stationId: 'other', tariff: [...typeLines, ...stationLines], durationMinutes: 90 })).toBe(16000);
  });
  it('a station with an hourly line but a blank 30 minute price blocks the half hour even when the station type has one', () => {
    expect(code({ tariff: [...typeLines, line('station', S, 60, 12000)], durationMinutes: 30 })).toBe('HALF_HOUR_NOT_BOOKABLE');
    expect(code({ tariff: [...typeLines, line('station', S, 60, 12000)], durationMinutes: 90 })).toBe('HALF_HOUR_NOT_BOOKABLE');
  });
  it('prices vary with the player count and the 30 minute price is per player count too', () => {
    const t = [line('station', S, 60, 10000, 'base', 2), line('station', S, 30, 6000, 'base', 2), line('station', S, 60, 16000, 'base', 4), line('station', S, 30, 9000, 'base', 4)];
    expect(total({ tariff: t, players: 2 })).toBe(10000);
    expect(total({ tariff: t, players: 4 })).toBe(16000);
    expect(total({ tariff: t, players: 4, durationMinutes: 90 })).toBe(25000);
    expect(total({ tariff: t, players: 2, durationMinutes: 90 })).toBe(16000);
  });
  it('a player count without a line is PRICE_MISSING, a line without a player count applies to every count', () => {
    const t = [line('station', S, 60, 10000, 'base', 2)];
    expect(code({ tariff: t, players: 3 })).toBe('PRICE_MISSING');
    expect(total({ tariff: [line('station', S, 60, 10000)], players: 3 })).toBe(10000);
  });
  it('an exact player-count line wins over the any-player line of the same duration', () => {
    const t = [line('station', S, 60, 10000), line('station', S, 60, 15000, 'base', 4)];
    expect(total({ tariff: t, players: 4 })).toBe(15000);
    expect(total({ tariff: t, players: 1 })).toBe(10000);
  });
});

describe('simulator pricing: accessory and game modes', () => {
  const gameAddon = [line('game', G, 60, 3000, 'addon'), line('game', G, 30, 2000, 'addon')];
  const gameOwn = [line('game', G, 60, 20000, 'own'), line('game', G, 30, 12000, 'own')];
  const accAddon = [line('accessory', A, 60, 1500, 'addon'), line('accessory', A, 30, 1000, 'addon')];
  const accOwn = [line('accessory', A, 60, 8000, 'own'), line('accessory', A, 30, 5000, 'own')];

  it('an add-on game stacks on the station price', () => {
    expect(total({ tariff: [...typeLines, ...gameAddon], gameId: G, gameMode: 'addon' })).toBe(13000);
    expect(total({ tariff: [...typeLines, ...gameAddon], gameId: G, gameMode: 'addon', durationMinutes: 90 })).toBe(21000);
  });
  it('an add-on accessory stacks on the station price', () => {
    expect(total({ tariff: [...typeLines, ...accAddon], accessoryId: A, accessoryMode: 'addon' })).toBe(11500);
    expect(total({ tariff: [...typeLines, ...accAddon], accessoryId: A, accessoryMode: 'addon', durationMinutes: 30 })).toBe(7000);
  });
  it('an own-priced game replaces the station price', () => {
    expect(total({ tariff: [...typeLines, ...gameOwn], gameId: G, gameMode: 'own' })).toBe(20000);
    expect(priceBooking({ ...base, tariff: [...typeLines, ...gameOwn], gameId: G, gameMode: 'own' }).lines.map((l) => l.kind)).toEqual(['game']);
  });
  it('an own-priced accessory replaces the station price', () => {
    expect(total({ tariff: [...typeLines, ...accOwn], accessoryId: A, accessoryMode: 'own' })).toBe(8000);
  });
  it('an own game beats an own accessory', () => {
    const r = priceBooking({ ...base, tariff: [...typeLines, ...gameOwn, ...accOwn], gameId: G, gameMode: 'own', accessoryId: A, accessoryMode: 'own' });
    expect(r.totalMinor).toBe(20000);
    expect(r.lines.map((l) => l.kind)).toEqual(['game']);
  });
  it('an own accessory beats the station; an add-on game stacks on the accessory base', () => {
    expect(total({ tariff: [...typeLines, ...accOwn, ...gameAddon], accessoryId: A, accessoryMode: 'own', gameId: G, gameMode: 'addon' })).toBe(11000);
  });
  it('an add-on accessory stacks on an own game base', () => {
    expect(total({ tariff: [...typeLines, ...gameOwn, ...accAddon], gameId: G, gameMode: 'own', accessoryId: A, accessoryMode: 'addon' })).toBe(21500);
  });
  it('add-on game and add-on accessory both stack on the station', () => {
    expect(total({ tariff: [...typeLines, ...gameAddon, ...accAddon], gameId: G, gameMode: 'addon', accessoryId: A, accessoryMode: 'addon' })).toBe(14500);
  });
  it('free games and accessories add nothing', () => {
    expect(total({ tariff: typeLines, gameId: G, gameMode: 'free', accessoryId: A, accessoryMode: 'free' })).toBe(10000);
  });
  it('a blank 30 minute price on an add-on game blocks 30 and 90 minutes but not 60', () => {
    const t = [...typeLines, line('game', G, 60, 3000, 'addon')];
    expect(code({ tariff: t, gameId: G, gameMode: 'addon', durationMinutes: 30 })).toBe('HALF_HOUR_NOT_BOOKABLE');
    expect(code({ tariff: t, gameId: G, gameMode: 'addon', durationMinutes: 90 })).toBe('HALF_HOUR_NOT_BOOKABLE');
    expect(total({ tariff: t, gameId: G, gameMode: 'addon' })).toBe(13000);
  });
  it('a blank 30 minute price on an add-on accessory blocks the half hour', () => {
    const t = [...typeLines, line('accessory', A, 60, 1500, 'addon')];
    expect(code({ tariff: t, accessoryId: A, accessoryMode: 'addon', durationMinutes: 30 })).toBe('HALF_HOUR_NOT_BOOKABLE');
  });
  it('a blank 30 minute price on an own accessory blocks the half hour even though the station has one', () => {
    const t = [...typeLines, line('accessory', A, 60, 8000, 'own')];
    expect(code({ tariff: t, accessoryId: A, accessoryMode: 'own', durationMinutes: 30 })).toBe('HALF_HOUR_NOT_BOOKABLE');
    expect(total({ tariff: t, accessoryId: A, accessoryMode: 'own', durationMinutes: 60 })).toBe(8000);
  });
  it('a blank 30 minute price on the add-on item blocks the half hour even when an own game wins the base', () => {
    const t = [...typeLines, ...gameOwn, line('accessory', A, 60, 1500, 'addon')];
    expect(code({ tariff: t, gameId: G, gameMode: 'own', accessoryId: A, accessoryMode: 'addon', durationMinutes: 30 })).toBe('HALF_HOUR_NOT_BOOKABLE');
  });
  it('a missing add-on price is PRICE_MISSING', () => {
    expect(() => priceBooking({ ...base, tariff: typeLines, gameId: G, gameMode: 'addon' })).toThrow(/addon price/);
  });
  it('several accessories each add their own charge', () => {
    const t = [...typeLines, ...accAddon, line('accessory', A2, 60, 500, 'addon'), line('accessory', A2, 30, 300, 'addon')];
    expect(total({ tariff: t, accessories: [{ id: A, mode: 'addon' }, { id: A2, mode: 'addon' }] })).toBe(12000);
    expect(total({ tariff: t, accessories: [{ id: A, mode: 'addon' }, { id: A2, mode: 'addon' }], durationMinutes: 30 })).toBe(7300);
  });
  it('with several accessories an own one wins the base and the add-ons stack on it', () => {
    const t = [...typeLines, ...accOwn, line('accessory', A2, 60, 500, 'addon'), line('accessory', A2, 30, 300, 'addon')];
    expect(total({ tariff: t, accessories: [{ id: A2, mode: 'addon' }, { id: A, mode: 'own' }] })).toBe(8500);
  });
  it('the legacy single accessoryId input still works', () => {
    expect(total({ tariff: [...typeLines, ...accAddon], accessoryId: A, accessoryMode: 'addon' })).toBe(11500);
  });
});

describe('simulator pricing: bundles', () => {
  const bundle = { id: B, ratePerHourMinor: 30000, halfHourPriceMinor: 17000 as number | null };
  it('prices a bundle with its own hourly and 30 minute price', () => {
    expect(total({ bundle, tariff: typeLines })).toBe(30000);
    expect(total({ bundle, tariff: typeLines, durationMinutes: 30 })).toBe(17000);
    expect(total({ bundle, tariff: typeLines, durationMinutes: 90 })).toBe(47000);
    expect(total({ bundle, tariff: typeLines, durationMinutes: 120 })).toBe(60000);
    expect(priceBooking({ ...base, bundle, tariff: typeLines }).lines.map((l) => l.kind)).toEqual(['bundle']);
  });
  it('a bundle without a 30 minute price is not bookable for half hours', () => {
    const b = { ...bundle, halfHourPriceMinor: null };
    expect(code({ bundle: b, tariff: typeLines, durationMinutes: 30 })).toBe('HALF_HOUR_NOT_BOOKABLE');
    expect(code({ bundle: b, tariff: typeLines, durationMinutes: 90 })).toBe('HALF_HOUR_NOT_BOOKABLE');
    expect(total({ bundle: b, tariff: typeLines, durationMinutes: 60 })).toBe(30000);
  });
  it('the bundle price ignores the member station and station-type lines', () => {
    expect(total({ bundle, tariff: [line('station', S, 60, 99999)] })).toBe(30000);
  });
  it('an add-on accessory stacks on the bundle; an own game replaces the bundle price', () => {
    expect(total({ bundle, tariff: [line('accessory', A, 60, 1500, 'addon')], accessoryId: A, accessoryMode: 'addon' })).toBe(31500);
    expect(total({ bundle, tariff: [line('game', G, 60, 20000, 'own')], gameId: G, gameMode: 'own' })).toBe(20000);
  });
  it('a blank 30 minute price on the add-on accessory also blocks the half hour of a bundle', () => {
    expect(code({ bundle, tariff: [line('accessory', A, 60, 1500, 'addon')], accessoryId: A, accessoryMode: 'addon', durationMinutes: 30 })).toBe('HALF_HOUR_NOT_BOOKABLE');
  });
});

describe('simulator rules: slots, stock and loyalty building blocks', () => {
  const rb = bookingRules.parse({ kind: 'booking_rules', slotIntervalMinutes: 30 });
  it('maxAccessoriesPerBooking defaults to 1', () => {
    expect(rb.maxAccessoriesPerBooking).toBe(1);
    expect(bookingRules.parse({ kind: 'booking_rules', maxAccessoriesPerBooking: 3 }).maxAccessoriesPerBooking).toBe(3);
    expect(bookingRules.safeParse({ kind: 'booking_rules', maxAccessoriesPerBooking: -1 }).success).toBe(false);
  });
  it('slot boundaries: durations must be a multiple of the slot step', () => {
    expect(isDurationAllowed(rb, 30)).toBe(true);
    expect(isDurationAllowed(rb, 90)).toBe(true);
    expect(isDurationAllowed(rb, 45)).toBe(false);
    expect(isDurationAllowed(rb, 0)).toBe(false);
  });
  it('back-to-back intervals do not overlap (half-open) for stock and station free minutes', () => {
    const t0 = new Date('2030-01-01T10:00:00Z');
    const at = (m: number) => new Date(t0.getTime() + m * 60_000);
    expect(peakUsage([{ startAt: at(0), endAt: at(60), qty: 1 }, { startAt: at(60), endAt: at(120), qty: 1 }], at(0), at(120))).toBe(1);
    expect(peakUsage([{ startAt: at(0), endAt: at(60), qty: 1 }, { startAt: at(30), endAt: at(90), qty: 1 }], at(0), at(120))).toBe(2);
    expect(BookingContextService.freeMinutesFrom([{ startAt: at(60), endAt: at(120) }], at(0), 60)).toBe(60);
    expect(BookingContextService.freeMinutesFrom([{ startAt: at(60), endAt: at(120) }], at(0), 90)).toBe(60);
    expect(BookingContextService.freeMinutesFrom([{ startAt: at(0), endAt: at(60) }], at(60), 60)).toBe(60);
    expect(BookingContextService.freeMinutesFrom([{ startAt: at(0), endAt: at(60) }], at(30), 60)).toBe(0);
  });
  it('stock: peak usage is checked over the whole interval, not just the start', () => {
    const t0 = new Date('2030-01-01T10:00:00Z');
    const at = (m: number) => new Date(t0.getTime() + m * 60_000);
    expect(peakUsage([{ startAt: at(45), endAt: at(75), qty: 1 }, { startAt: at(0), endAt: at(60), qty: 1 }], at(0), at(120))).toBe(2);
  });
  it('monthKey follows the venue time zone (monthly reset boundary)', () => {
    const t = new Date('2030-03-31T19:00:00Z'); // 00:30 on 1 April in India
    expect(monthKey(t, 'Asia/Kolkata')).toBe('2030-04');
    expect(monthKey(t, 'UTC')).toBe('2030-03');
    expect(monthKey(new Date('2030-12-31T18:29:59Z'), 'Asia/Kolkata')).toBe('2030-12');
    expect(monthKey(new Date('2030-12-31T18:30:00Z'), 'Asia/Kolkata')).toBe('2031-01');
  });
  it('rewards are reserved earliest-expiring first', () => {
    const end = new Date('2030-01-01T00:00:00Z');
    const a = { id: 'a', expiresAt: new Date('2030-03-01T00:00:00Z'), available: 30 };
    const b = { id: 'b', expiresAt: new Date('2030-02-01T00:00:00Z'), available: 30 };
    expect(selectReservation([a, b], 45, end)).toEqual([{ grantId: 'b', minutes: 30 }, { grantId: 'a', minutes: 15 }]);
    expect(selectReservation([a, b], 61, end)).toBeNull();
  });
});
