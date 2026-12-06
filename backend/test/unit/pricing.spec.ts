import { describe, expect, it } from 'vitest';
import { priceBooking, validateTariff, validateTariffCapacity, type TariffLine } from '../../src/modules/pricing/engine';
import { AppException } from '../../src/common/errors/app-exception';

const S = '11111111-1111-4111-8111-111111111111';
const T = '22222222-2222-4222-8222-222222222222';
const G = '33333333-3333-4333-8333-333333333333';
const A = '44444444-4444-4444-8444-444444444444';
const line = (targetKind: TariffLine['targetKind'], targetId: string, durationMinutes: number, amountMinor: number, mode: TariffLine['mode'] = 'base', playerCount: number | null = null): TariffLine =>
  ({ targetKind, targetId, durationMinutes, amountMinor, mode, playerCount });
const base = { stationId: S, stationTypeId: T, players: 2, durationMinutes: 60 };

describe('pricing engine (integer paise)', () => {
  it('prices from the station type when the station has no own price', () => {
    const r = priceBooking({ ...base, tariff: [line('station_type', T, 60, 15000)] });
    expect(r.totalMinor).toBe(15000);
    expect(r.lines).toHaveLength(1);
  });

  it('prefers a station price over the station type price', () => {
    const r = priceBooking({ ...base, tariff: [line('station_type', T, 60, 15000), line('station', S, 60, 20000)] });
    expect(r.totalMinor).toBe(20000);
  });

  it('prefers a player-count specific price and falls back to the generic one', () => {
    const tariff = [line('station_type', T, 60, 10000), line('station_type', T, 60, 16000, 'base', 2)];
    expect(priceBooking({ ...base, tariff }).totalMinor).toBe(16000);
    expect(priceBooking({ ...base, players: 3, tariff }).totalMinor).toBe(10000);
  });

  it('game priced own replaces the station charge; accessory own is next; add-ons stack', () => {
    const tariff = [line('station_type', T, 60, 10000), line('game', G, 60, 30000, 'own'), line('accessory', A, 60, 5000, 'own')];
    const own = priceBooking({ ...base, gameId: G, gameMode: 'own', accessoryId: A, accessoryMode: 'own', tariff });
    expect(own.totalMinor).toBe(30000);
    expect(own.lines.map((l) => l.kind)).toEqual(['game']);
    const acc = priceBooking({ ...base, accessoryId: A, accessoryMode: 'own', tariff });
    expect(acc.totalMinor).toBe(5000);
    const addons = priceBooking({ ...base, gameId: G, gameMode: 'addon', accessoryId: A, accessoryMode: 'addon', tariff: [line('station_type', T, 60, 10000), line('game', G, 60, 2500, 'addon'), line('accessory', A, 60, 1500, 'addon')] });
    expect(addons.totalMinor).toBe(14000);
    expect(addons.lines).toHaveLength(3);
  });

  it('free resources add nothing', () => {
    const r = priceBooking({ ...base, gameId: G, gameMode: 'free', accessoryId: A, accessoryMode: 'free', tariff: [line('station_type', T, 60, 10000)] });
    expect(r.totalMinor).toBe(10000);
  });

  it('missing price raises PRICE_MISSING instead of defaulting to zero', () => {
    try {
      priceBooking({ ...base, durationMinutes: 45, tariff: [line('station_type', T, 60, 10000)] });
      expect.unreachable();
    } catch (e) {
      expect((e as AppException).code).toBe('PRICE_MISSING');
    }
    // A blank 30 minute price blocks the half hour (HALF_HOUR_NOT_BOOKABLE), also as the trailing half of 90 minutes.
    expect(() => priceBooking({ ...base, durationMinutes: 90, tariff: [line('station_type', T, 60, 10000)] })).toThrow(/half hour is not bookable/);
    expect(() => priceBooking({ ...base, gameId: G, gameMode: 'addon', tariff: [line('station_type', T, 60, 10000)] })).toThrow(/addon price/);
  });
});

describe('tariff validation', () => {
  it('accepts a non-decreasing duration ladder (equal prices allowed)', () => {
    expect(validateTariff([line('station_type', T, 30, 6000), line('station_type', T, 60, 10000), line('station_type', T, 90, 10000)])).toEqual([]);
  });
  it('rejects a longer duration that costs less', () => {
    const p = validateTariff([line('station_type', T, 60, 10000), line('station_type', T, 120, 9000)]);
    expect(p.map((x) => x.code)).toContain('non_monotonic');
  });
  it('checks monotonicity per target, mode and player count independently', () => {
    expect(validateTariff([line('station_type', T, 60, 10000, 'base', 2), line('station_type', T, 120, 9000, 'base', 3)])).toEqual([]);
  });
  it('rejects negative, fractional, duplicate and wrongly moded lines', () => {
    expect(validateTariff([line('station_type', T, 60, -1)]).length).toBeGreaterThan(0);
    expect(validateTariff([line('station_type', T, 60, 10.5)]).length).toBeGreaterThan(0);
    expect(validateTariff([line('station_type', T, 60, 1), line('station_type', T, 60, 2)]).map((p) => p.code)).toContain('duplicate');
    expect(validateTariff([line('station', S, 60, 1, 'addon')]).length).toBeGreaterThan(0);
    expect(validateTariff([line('game', G, 60, 1, 'base')]).length).toBeGreaterThan(0);
  });
});

describe('tariff seat capacity', () => {
  const cap = { station: new Map([[S, 1]]), stationType: new Map([[T, 4]]), venue: 4 };
  it('rejects a player price above what the station or type seats, and keeps generic lines', () => {
    const lines = [line('station', S, 60, 100), line('station', S, 60, 200, 'base', 4), line('station_type', T, 60, 300, 'base', 4), line('station_type', T, 60, 400, 'base', 5)];
    const p = validateTariffCapacity(lines, cap);
    expect(p.map((x) => x.path)).toEqual(['lines.1.playerCount', 'lines.3.playerCount']);
    expect(p[0]?.code).toBe('players_exceed_capacity');
  });
  it('does not guess for a type with no stations', () => {
    expect(validateTariffCapacity([line('station_type', G, 60, 1, 'base', 9)], cap)).toEqual([]);
  });
});
