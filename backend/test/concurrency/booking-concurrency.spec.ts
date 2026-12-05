import { mkdirSync, writeFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { ClockService } from '../../src/common/clock';
import { BookingChangesService } from '../../src/modules/bookings/booking-changes.service';
import { createFixture, idem, slot, type Fixture } from '../helpers/fixture';
import { startHarness, type TestHarness } from '../helpers/test-app';

const N = 20;
const plus = (d: Date, min: number) => new Date(d.getTime() + min * 60_000);
const results: Record<string, unknown> = {};
const record = (name: string, value: Record<string, unknown>) => {
  results[name] = value;
  console.log(`[concurrency] ${name} ${JSON.stringify(value)}`);
};
const tally = (rs: { status: number; json?: any }[]) => {
  const byStatus: Record<string, number> = {};
  for (const r of rs) {
    const k = r.json?.code ? `${r.status} ${r.json.code}` : String(r.status);
    byStatus[k] = (byStatus[k] ?? 0) + 1;
  }
  return byStatus;
};

async function prepareQuotes(f: Fixture, stationIds: string[], startAt: Date, extra: { accessoryId?: string } = {}) {
  const quotes = await Promise.all(stationIds.map((s) => f.quote({ stationId: s, startAt, ...extra })));
  for (const q of quotes) expect(q.status, JSON.stringify(q.json)).toBe(201);
  return quotes.map((q) => ({ id: q.json.quoteId as string, total: q.json.total.amountMinor as string }));
}

async function fire<T>(n: number, fn: (i: number) => Promise<T>): Promise<{ out: T[]; ms: number }> {
  const t = performance.now();
  const out = await Promise.all(Array.from({ length: n }, (_, i) => fn(i)));
  const ms = Math.round(performance.now() - t);
  const serverErrors = out.filter((r) => ((r as { status?: number }).status ?? 0) >= 500);
  expect(serverErrors, 'no concurrent request may fail with a 5xx (deadlocks must be avoided or retried)').toHaveLength(0);
  return { out, ms };
}

function suite(title: string, harnessOverrides: Record<string, string | undefined>) {
  describe(title, () => {
    let h: TestHarness;
    let f: Fixture;
    let pool: Pool;
    beforeAll(async () => {
      h = await startHarness(harnessOverrides);
      f = await createFixture(h, 'cc', { stations: 1 });
      pool = new Pool({ connectionString: h.databaseUrl, max: 2 });
    });
    afterAll(async () => {
      h.app.get(ClockService).freeze(null);
      await pool?.end();
      await h?.close();
    });
    const tag = harnessOverrides['REDIS_URL'] ? 'redis-down' : 'redis-up';

    it(`${N} concurrent bookings of the same station and slot: exactly one succeeds`, async () => {
      const s = f.stationIds[0]!;
      const startAt = slot(3);
      const qs = await prepareQuotes(f, Array(N).fill(s), startAt);
      const { out, ms } = await fire(N, (i) => f.book(qs[i]!.id, qs[i]!.total));
      const t = tally(out);
      record(`same-slot-${N}-${tag}`, { requests: N, outcomes: t, elapsedMs: ms });
      expect(out.filter((r) => r.status === 201)).toHaveLength(1);
      expect(out.filter((r) => r.status === 409 && r.json.code === 'STATION_CONFLICT')).toHaveLength(N - 1);
      const alloc = await pool.query(`select count(*)::int n from station_allocations where station_id = $1 and active and start_at = $2`, [s, startAt]);
      const bk = await pool.query(`select count(*)::int n from bookings where station_id = $1 and scheduled_start_at = $2`, [s, startAt]);
      expect(alloc.rows[0].n).toBe(1);
      expect(bk.rows[0].n).toBe(1); // the 19 losers rolled back completely, leaving no orphan booking rows
    });

    it(`${N} concurrent bookings of distinct stations all succeed`, async () => {
      const ids: string[] = [];
      for (let i = 0; i < N; i++) ids.push(await f.createStation(`D${i}`));
      const startAt = slot(5);
      const qs = await prepareQuotes(f, ids, startAt);
      const { out, ms } = await fire(N, (i) => f.book(qs[i]!.id, qs[i]!.total));
      record(`distinct-${N}-${tag}`, { requests: N, outcomes: tally(out), elapsedMs: ms });
      expect(out.every((r) => r.status === 201)).toBe(true);
    });

    it(`${N} concurrent overlapping-but-different starts on one station: never overlap, and an adjacent chain all succeeds`, async () => {
      const s = await f.createStation('OV');
      const t0 = slot(7);
      const starts = Array.from({ length: N }, (_, i) => plus(t0, i * 15)); // each overlaps its neighbours (60 min long)
      const qs = await Promise.all(starts.map((st) => f.quote({ stationId: s, startAt: st })));
      const { out, ms } = await fire(N, (i) => f.book(qs[i]!.json.quoteId, qs[i]!.json.total.amountMinor));
      const ok = out.filter((r) => r.status === 201).length;
      record(`overlapping-starts-${N}-${tag}`, { requests: N, successes: ok, outcomes: tally(out), elapsedMs: ms });
      const overlaps = await pool.query(`select count(*)::int n from station_allocations a join station_allocations b on a.station_id = b.station_id and a.id < b.id and a.active and b.active and tstzrange(a.start_at, a.end_at) && tstzrange(b.start_at, b.end_at) where a.station_id = $1`, [s]);
      expect(overlaps.rows[0].n).toBe(0); // invariant: no two active allocations overlap
      expect(ok).toBeGreaterThanOrEqual(1);
      expect(ok).toBeLessThanOrEqual(5); // at most 5 non-overlapping 60 minute starts fit in a 285 minute span
      // adjacent (non-overlapping) starts must all succeed
      const s2 = await f.createStation('ADJ');
      const chain = Array.from({ length: 10 }, (_, i) => plus(t0, i * 60));
      const cq = await Promise.all(chain.map((st) => f.quote({ stationId: s2, startAt: st })));
      const adj = await fire(10, (i) => f.book(cq[i]!.json.quoteId, cq[i]!.json.total.amountMinor));
      record(`adjacent-chain-10-${tag}`, { outcomes: tally(adj.out), elapsedMs: adj.ms });
      expect(adj.out.every((r) => r.status === 201)).toBe(true);
    });

    it(`shared accessory with stock 5 across ${N} stations at the same time: exactly 5 succeed`, async () => {
      const ids: string[] = [];
      for (let i = 0; i < N; i++) ids.push(await f.createStation(`A${i}`));
      const acc = await f.post('/accessories', { name: `Controller-${tag}`, totalQty: 5, compatibleStationIds: ids });
      expect(acc.status).toBe(201);
      const startAt = slot(9);
      const qs = await prepareQuotes(f, ids, startAt, { accessoryId: acc.json.id });
      const { out, ms } = await fire(N, (i) => f.book(qs[i]!.id, qs[i]!.total));
      record(`accessory-stock5-${N}-${tag}`, { requests: N, outcomes: tally(out), elapsedMs: ms });
      expect(out.filter((r) => r.status === 201)).toHaveLength(5);
      expect(out.filter((r) => r.status === 409 && r.json.code === 'ACCESSORY_STOCK_EXHAUSTED')).toHaveLength(N - 5);
      const used = await pool.query(`select count(*)::int n from accessory_allocations where accessory_id = $1 and active`, [acc.json.id]);
      expect(used.rows[0].n).toBe(5);
    });

    it(`${N} concurrent requests with the same Idempotency-Key produce one booking and one response`, async () => {
      const s = await f.createStation('IDEM');
      const q = (await prepareQuotes(f, [s], slot(11)))[0]!;
      const key = idem();
      const { out, ms } = await fire(N, () => f.book(q.id, q.total, 'cash', false, key));
      record(`same-idempotency-key-${N}-${tag}`, { outcomes: tally(out), elapsedMs: ms });
      expect(out.every((r) => r.status === 201)).toBe(true);
      expect(new Set(out.map((r) => r.json.booking.id)).size).toBe(1);
      const bk = await pool.query(`select count(*)::int n from bookings where quote_id = $1`, [q.id]);
      expect(bk.rows[0].n).toBe(1);
    });

    it('10 concurrent shift attempts (different keys): exactly one shift is recorded', async () => {
      const s = await f.createStation('SH');
      const t0 = slot(13);
      const b = (await f.bookAt({ stationId: s, startAt: t0 })).json.booking;
      const { out, ms } = await fire(10, (i) => f.post(`/bookings/${b.id}/shift`, { startAt: plus(t0, 120 + i * 60).toISOString(), expectedVersion: b.version, reason: `try ${i}` }, f.admin, idem()));
      const ok = out.filter((r) => r.status === 200);
      record(`shift-10-${tag}`, { outcomes: tally(out), elapsedMs: ms });
      expect(ok).toHaveLength(1);
      expect(out.filter((r) => r.status !== 200).every((r) => ['SHIFT_LIMIT', 'VERSION_CONFLICT'].includes(r.json.code))).toBe(true);
      const ev = await pool.query(`select count(*)::int n from booking_shifts where booking_id = $1`, [b.id]);
      const bk = await pool.query(`select shift_count, version from bookings where id = $1`, [b.id]);
      expect(ev.rows[0].n).toBe(1);
      expect(bk.rows[0].shift_count).toBe(1);
      const act = await pool.query(`select count(*)::int n from station_allocations where booking_id = $1 and active`, [b.id]);
      expect(act.rows[0].n).toBe(1);
    });

    it('booking and maintenance racing for the same station window: exactly one wins', async () => {
      const s = await f.createStation('MB');
      const t0 = slot(15);
      const q = (await prepareQuotes(f, [s], t0))[0]!;
      const { out } = await fire(2, (i) => i === 0
        ? f.book(q.id, q.total)
        : f.post('/maintenance', { stationId: s, startAt: plus(t0, 15).toISOString(), endAt: plus(t0, 75).toISOString(), reason: 'race' }));
      record(`booking-vs-maintenance-${tag}`, { outcomes: tally(out) });
      expect(out.filter((r) => r.status === 201)).toHaveLength(1);
      expect(out.filter((r) => r.status === 409 && r.json.code === 'STATION_CONFLICT')).toHaveLength(1);
    });

    it('check-in racing the show-up expiry sweep never produces both a session and a release', async () => {
      const clock = h.app.get(ClockService);
      const changes = h.app.get(BookingChangesService);
      // New venues are seeded with show-up grace 10 minutes (AMD initial value).
      // (a) inside the grace window: sweep must not expire, every check-in converges on one session
      const s1 = await f.createStation('RC1');
      const t1 = slot(17);
      const b1 = (await f.bookAt({ stationId: s1, startAt: t1 })).json.booking;
      clock.freeze(plus(t1, 9));
      const a = await fire<{ status: number; json: any }>(8, (i) => i === 0 ? changes.sweepShowups().then((n) => ({ status: 200, json: { swept: n } })) : f.post(`/bookings/${b1.id}/check-in`, { actualArrivalAt: plus(t1, 9).toISOString(), expectedVersion: b1.version }, f.admin, idem()));
      const ci = a.out.slice(1) as { status: number; json: any }[];
      const sess1 = await pool.query(`select count(*)::int n from sessions where booking_id = $1`, [b1.id]);
      const st1 = await pool.query(`select state from bookings where id = $1`, [b1.id]);
      record(`checkin-vs-sweep-inside-grace-${tag}`, { checkIns: tally(ci), sweepResult: (a.out[0] as any).json, sessions: sess1.rows[0].n, state: st1.rows[0].state });
      expect(st1.rows[0].state).toBe('live');
      expect(sess1.rows[0].n).toBe(1);
      expect(ci.every((r) => r.status === 200 || (r.status === 409 && r.json.code === 'VERSION_CONFLICT'))).toBe(true);
      expect(ci.some((r) => r.status === 200)).toBe(true);
      // (b) past the deadline: nobody may become live; one attention case
      const s2 = await f.createStation('RC2');
      const t2 = slot(19);
      const b2 = (await f.bookAt({ stationId: s2, startAt: t2 })).json.booking;
      clock.freeze(plus(t2, 11));
      const b = await fire<{ status: number; json: any }>(8, (i) => i === 0 ? changes.sweepShowups().then((n) => ({ status: 200, json: { swept: n } })) : f.post(`/bookings/${b2.id}/check-in`, { actualArrivalAt: plus(t2, 11).toISOString(), expectedVersion: b2.version }, f.admin, idem()));
      clock.freeze(null);
      const sess2 = await pool.query(`select count(*)::int n from sessions where booking_id = $1`, [b2.id]);
      const st2 = await pool.query(`select state from bookings where id = $1`, [b2.id]);
      const cases = await pool.query(`select count(*)::int n from attention_cases where booking_id = $1`, [b2.id]);
      const act2 = await pool.query(`select count(*)::int n from station_allocations where booking_id = $1 and active`, [b2.id]);
      record(`checkin-vs-sweep-after-deadline-${tag}`, { outcomes: tally(b.out.slice(1) as never), sessions: sess2.rows[0].n, state: st2.rows[0].state, attentionCases: cases.rows[0].n, activeAllocations: act2.rows[0].n });
      expect(sess2.rows[0].n).toBe(0);
      expect(st2.rows[0].state).toBe('released_attention');
      expect(cases.rows[0].n).toBe(1);
      expect(act2.rows[0].n).toBe(0);
    });
  });
}

suite('with real Redis available', {});
suite('Redis down (unreachable REDIS_URL): PostgreSQL alone guarantees correctness', { REDIS_URL: 'redis://127.0.0.1:1' });

afterAll(() => {
  mkdirSync('reports', { recursive: true });
  writeFileSync('reports/concurrency-results.json', JSON.stringify({ measuredAt: new Date().toISOString(), results }, null, 2));
});

describe('two admins confirm different UPI bookings with the same UTR at once', () => {
  let h: TestHarness;
  let f: Fixture;
  let pool: Pool;
  beforeAll(async () => {
    h = await startHarness({ RAZORPAY_ENABLED: 'false' });
    f = await createFixture(h, 'utr-race', { stations: 2 });
    pool = new Pool({ connectionString: h.databaseUrl, max: 2 });
  });
  afterAll(async () => { await pool?.end(); await h?.close(); });

  it('exactly one wins, the loser gets 409 DUPLICATE_UTR and stays pending_payment, and only one payment row exists', async () => {
    for (let round = 0; round < 5; round++) {
      const utr = `RACEUTR${round}0001`;
      const a = (await f.bookAt({ stationId: f.stationIds[0]!, startAt: slot(100 + round * 3), method: 'upi' })).json.booking;
      const b = (await f.bookAt({ stationId: f.stationIds[1]!, startAt: slot(100 + round * 3), method: 'upi' })).json.booking;
      const { out, ms } = await fire(2, (i) => f.post(`/bookings/${[a, b][i]!.id}/confirm-payment`, { expectedVersion: [a, b][i]!.version, utr }, f.admin, idem()));
      record(`utr-race-${round}`, { outcomes: tally(out), elapsedMs: ms });
      expect(out.filter((r) => r.status === 200)).toHaveLength(1);
      const lost = out.filter((r) => r.status === 409);
      expect(lost).toHaveLength(1);
      expect(lost[0]!.json.code).toBe('DUPLICATE_UTR');
      const pays = await pool.query(`select count(*)::int n from payments where utr = $1`, [utr]);
      expect(pays.rows[0].n).toBe(1);
      const states = await pool.query(`select state from bookings where id = any($1) order by state`, [[a.id, b.id]]);
      expect(states.rows.map((r) => r.state).sort()).toEqual(['confirmed', 'pending_payment']);
    }
  });
});
