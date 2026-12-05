import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { createFixture, slot, type Fixture } from '../helpers/fixture';
import { startHarness, type TestHarness } from '../helpers/test-app';

const ROUNDS = 6;

describe('bundle versus station races (real PostgreSQL)', () => {
  let h: TestHarness;
  let f: Fixture;
  let pool: Pool;
  let s1: string;
  let s2: string;
  let s3: string;
  let bundleA: string;
  let bundleB: string;
  beforeAll(async () => {
    h = await startHarness();
    f = await createFixture(h, 'sbc', { stations: 3 });
    pool = new Pool({ connectionString: h.databaseUrl, max: 2 });
    [s1, s2, s3] = f.stationIds as [string, string, string];
    const mk = async (name: string, ids: string[]) => {
      const r = await f.post('/bundles', { name, stationIds: ids, playerCount: 2, ratePerHourMinor: '30000', halfHourPriceMinor: '17000' });
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      return r.json.id as string;
    };
    bundleA = await mk('A', [s1, s2]);
    bundleB = await mk('B', [s2, s3]);
  });
  afterAll(async () => {
    await pool?.end();
    await h?.close();
  });

  const prepare = async (startAt: Date, targets: { stationId?: string; bundleId?: string }[]) => {
    const quotes = await Promise.all(targets.map((t) => f.post('/quotes', { customerId: f.customerId, players: 2, startAt: startAt.toISOString(), durationMinutes: 60, ...t })));
    for (const q of quotes) expect(q.status, JSON.stringify(q.json)).toBe(201);
    return quotes.map((q) => f.book(q.json.quoteId, q.json.total.amountMinor));
  };
  /** No two active allocations of one station may overlap, whatever the interleaving was. */
  const assertNoOverlap = async () => {
    const r = await pool.query(`select count(*)::int n from station_allocations a join station_allocations b on a.station_id = b.station_id and a.id < b.id and a.active and b.active and a.start_at < b.end_at and b.start_at < a.end_at`);
    expect(r.rows[0].n).toBe(0);
  };

  it('a bundle and a booking on each of its member stations: never both, never a 5xx', async () => {
    let bundleWins = 0;
    for (let i = 0; i < ROUNDS; i++) {
      const at = slot(60 + 4 * i);
      const [bundle, one, two] = await Promise.all(await prepare(at, [{ bundleId: bundleA }, { stationId: s1 }, { stationId: s2 }]).then((p) => p));
      for (const r of [bundle, one, two]) expect(r!.status, JSON.stringify(r!.json)).toBeLessThan(500);
      if (bundle!.status === 201) {
        bundleWins++;
        expect(one!.status).toBe(409);
        expect(two!.status).toBe(409);
      } else {
        expect(bundle!.status).toBe(409);
        expect(bundle!.json.code).toBe('STATION_CONFLICT');
        expect(one!.status).toBe(201);
        expect(two!.status).toBe(201);
      }
    }
    await assertNoOverlap();
    console.log(`[concurrency] bundle-vs-station ${JSON.stringify({ rounds: ROUNDS, bundleWins })}`);
  });

  it('two bundles that share a station: exactly one wins, the other gets 409, and both are consistent', async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const at = slot(120 + 4 * i);
      const results = await Promise.all(await prepare(at, [{ bundleId: bundleA }, { bundleId: bundleB }]));
      const ok = results.filter((r) => r.status === 201);
      expect(ok, JSON.stringify(results.map((r) => [r.status, r.json.code]))).toHaveLength(1);
      expect(results.find((r) => r.status !== 201)!.json.code).toBe('STATION_CONFLICT');
      const allocs = await pool.query('select count(*)::int n from station_allocations where booking_id = $1 and active', [ok[0]!.json.booking.id]);
      expect(allocs.rows[0].n).toBe(2);
    }
    await assertNoOverlap();
  });

  it('many parallel bookings of the same bundle slot: one winner', async () => {
    const at = slot(200);
    const bookings = await Promise.all(await prepare(at, Array.from({ length: 10 }, () => ({ bundleId: bundleA }))));
    expect(bookings.filter((r) => r.status === 201)).toHaveLength(1);
    expect(bookings.filter((r) => r.status === 409)).toHaveLength(9);
    await assertNoOverlap();
  });
});
