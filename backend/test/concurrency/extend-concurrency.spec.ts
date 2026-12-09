import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { ClockService } from '../../src/common/clock';
import { createFixture, idem, slot, type Fixture } from '../helpers/fixture';
import { startHarness, type TestHarness } from '../helpers/test-app';

const plus = (d: Date, min: number) => new Date(d.getTime() + min * 60_000);
const ROUNDS = 8;

/**
 * Extending a running session races other writers for the same minutes. The station row lock plus the exclusion constraint decide: exactly one
 * of "extend" and "book the slot right after" wins, nobody is double allocated, and the loser changes nothing (no charge, no allocation).
 */
describe('extend a session racing a booking for the slot after it', () => {
  let h: TestHarness;
  let f: Fixture;
  let pool: Pool;
  let clock: ClockService;
  beforeAll(async () => {
    h = await startHarness();
    f = await createFixture(h, 'xc', { stations: ROUNDS });
    pool = new Pool({ connectionString: h.databaseUrl, max: 4 });
    clock = h.app.get(ClockService);
  });
  afterAll(async () => {
    clock.freeze(null);
    await pool?.end();
    await h?.close();
  });

  it(`${ROUNDS} rounds: one extend (twice, different keys) against one booking of the next hour; exactly one side wins, no overlap, no 5xx`, async () => {
    const wins = { extend: 0, booking: 0 };
    try {
      for (let round = 0; round < ROUNDS; round++) {
        const stationId = f.stationIds[round]!;
        const t0 = slot(20 + round * 3);
        clock.freeze(null);
        const quote = await f.quote({ stationId, startAt: t0 });
        const booked = await f.book(quote.json.quoteId, quote.json.total.amountMinor);
        expect(booked.status, JSON.stringify(booked.json)).toBe(201);
        clock.freeze(plus(t0, 1));
        const ci = await f.post(`/bookings/${booked.json.booking.id}/check-in`, { actualArrivalAt: plus(t0, 1).toISOString(), expectedVersion: booked.json.booking.version }, f.admin, idem());
        expect(ci.status, JSON.stringify(ci.json)).toBe(200);
        // the competing booking asks for the hour right after the session (priced while the clock is frozen so the quote is fresh)
        const rivals = await Promise.all([0, 1].map(async (k) => f.quote({ stationId, startAt: plus(t0, 60), customerId: await f.createCustomer(`Rival${round}-${k}`), walkIn: true })));
        for (const rival of rivals) expect(rival.status, JSON.stringify(rival.json)).toBe(201);
        const sid = ci.json.session.id as string;
        const version = ci.json.session.version as number;
        const lag = round % 2 === 1 ? 40 : 0; // odd rounds: the bookings get a head start, so both outcomes are exercised
        const late = async <T>(fn: () => Promise<T>) => { if (lag) await new Promise((r) => setTimeout(r, lag)); return fn(); };
        const racers = await Promise.all([
          late(() => f.post(`/sessions/${sid}/extend`, { minutes: 30, expectedVersion: version }, f.admin, idem())),
          late(() => f.post(`/sessions/${sid}/extend`, { minutes: 30, expectedVersion: version }, f.admin, idem())),
          ...rivals.map((rival) => f.book(rival.json.quoteId, rival.json.total.amountMinor, 'cash', true)),
        ]);
        expect(racers.filter((r) => r.status >= 500), JSON.stringify(racers.map((r) => [r.status, r.json?.code]))).toHaveLength(0);
        const extendOk = racers.slice(0, 2).filter((r) => r.status === 200);
        const bookOks = racers.slice(2).filter((r) => r.status === 201);
        const bookOk = bookOks.length > 0;
        expect(bookOks.length <= 1).toBe(true); // two bookings of the same slot: at most one
        expect(extendOk.length <= 1).toBe(true); // two extends with the same version: at most one commits
        expect(extendOk.length === 1 || bookOk, 'someone must win').toBe(true);
        expect(extendOk.length === 1 && bookOk, 'never both').toBe(false);
        if (extendOk.length === 1) {
          wins.extend++;
          for (const r of racers.slice(2)) expect(r.json.code).toBe('STATION_CONFLICT');
          const loser = racers.slice(0, 2).find((r) => r.status !== 200)!;
          expect(['VERSION_CONFLICT', 'STATION_CONFLICT']).toContain(loser.json.code);
        } else {
          wins.booking++;
          for (const r of racers.slice(0, 2)) expect(r.json.code).toBe('STATION_CONFLICT');
        }
        const charges = await pool.query(`select count(*)::int n from booking_charges where booking_id = $1`, [booked.json.booking.id]);
        expect(charges.rows[0].n).toBe(extendOk.length);
        const overlaps = await pool.query(`select count(*)::int n from station_allocations a join station_allocations b on a.station_id = b.station_id and a.id < b.id and a.active and b.active and tstzrange(a.start_at, a.end_at) && tstzrange(b.start_at, b.end_at) where a.station_id = $1`, [stationId]);
        expect(overlaps.rows[0].n).toBe(0);
        const own = await pool.query(`select count(*)::int n, max(end_at) as e from station_allocations where booking_id = $1 and active`, [booked.json.booking.id]);
        expect(own.rows[0].n).toBe(1); // the session never ends up with zero or two allocations
        expect(new Date(own.rows[0].e).toISOString()).toBe(plus(t0, extendOk.length === 1 ? 90 : 60).toISOString());
        const bk = await pool.query(`select reserved_minutes from bookings where id = $1`, [booked.json.booking.id]);
        expect(bk.rows[0].reserved_minutes).toBe(extendOk.length === 1 ? 90 : 60);
      }
    } finally {
      clock.freeze(null);
    }
    console.log(`[concurrency] extend-vs-booking ${JSON.stringify({ rounds: ROUNDS, ...wins })}`);
  });
});
