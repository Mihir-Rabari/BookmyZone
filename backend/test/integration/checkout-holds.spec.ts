import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { ClockService } from '../../src/common/clock';
import { createFixture, slot, type Fixture } from '../helpers/fixture';
import { startHarness, type TestHarness } from '../helpers/test-app';

const plus = (d: Date, min: number) => new Date(d.getTime() + min * 60_000);

/** Issue 29: a quote only prices; the checkout hold is a separate record, one per customer, that exists only while the person is on the checkout screen. */
describe('checkout holds are separate from quotes (real PostgreSQL)', () => {
  let h: TestHarness;
  let f: Fixture;
  let pool: Pool;
  let other: string;
  let token = '';
  const api = (path: string) => `${h.url}/api/v1/customer${path}`;
  const call = async (method: string, path: string, body?: unknown, tok?: string) => {
    const r = await fetch(api(path), { method, headers: { 'content-type': 'application/json', ...(tok ? { authorization: `Bearer ${tok}` } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: r.status, json: (await r.json().catch(() => null)) as any };
  };

  beforeAll(async () => {
    h = await startHarness();
    f = await createFixture(h, 'hold', { stations: 4 });
    other = await f.createCustomer('Other');
    pool = new Pool({ connectionString: h.databaseUrl, max: 2 });
    // A customer-app account on the same number as the fixture customer, so its quotes belong to f.customerId.
    const req = await call('POST', '/auth/otp/request', { phone: '9876543210', mode: 'signup' });
    expect(req.status, JSON.stringify(req.json)).toBe(200);
    const ok = await call('POST', '/auth/otp/verify', { phone: '9876543210', code: req.json.devCode, name: 'Asha K' });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    token = ok.json.token;
  });
  afterAll(async () => {
    h?.app.get(ClockService).freeze(null);
    await pool?.end();
    await h?.close();
  });

  const hold = (quoteId: string) => f.post(`/quotes/${quoteId}/hold`);
  const release = (quoteId: string) => f.post(`/quotes/${quoteId}/release-hold`);
  const unreleased = async (customerId = f.customerId) => (await pool.query(`select quote_id from checkout_holds where customer_id = $1 and released_at is null`, [customerId])).rows.map((r) => r.quote_id as string);
  const freeIds = async (t: Date, minutes = 60) => ((await f.post('/stations/free-search', { startAt: t.toISOString(), durationMinutes: minutes })).json.stations as { stationId: string }[]).map((s) => s.stationId);

  it('a price-only quote holds nothing: other customers can quote, hold and book the same slot', async () => {
    const s = f.stationIds[0]!;
    const t = slot(40);
    const mine = await f.quote({ stationId: s, startAt: t });
    expect(mine.status, JSON.stringify(mine.json)).toBe(201);
    expect(await unreleased()).toEqual([]);
    expect(await freeIds(t)).toContain(s);
    const theirs = await f.quote({ stationId: s, startAt: t, customerId: other });
    expect(theirs.status, JSON.stringify(theirs.json)).toBe(201);
    // another person books it outright: the first quote is simply refused later because the slot is really taken
    const booked = await f.book(theirs.json.quoteId, theirs.json.total.amountMinor);
    expect(booked.status, JSON.stringify(booked.json)).toBe(201);
    const late = await f.quote({ stationId: s, startAt: t });
    expect(late.status).toBe(409);
    expect(late.json.code).toBe('STATION_CONFLICT');
    expect((await hold(mine.json.quoteId)).status).toBe(409);
  });

  it('a hold blocks other customers (quote, hold, booking and availability) until its timer ends, but not its owner', async () => {
    const clock = h.app.get(ClockService);
    const s = f.stationIds[1]!;
    const t = slot(41);
    const mine = await f.quote({ stationId: s, startAt: t });
    const theirsBefore = await f.quote({ stationId: s, startAt: t, customerId: other }); // priced before the hold: allowed
    expect(theirsBefore.status).toBe(201);
    const held = await hold(mine.json.quoteId);
    expect(held.status, JSON.stringify(held.json)).toBe(200);
    expect(held.json.quoteId).toBe(mine.json.quoteId);
    const ms = new Date(held.json.expiresAt).getTime() - Date.now();
    expect(ms).toBeGreaterThan(6 * 60_000);
    expect(ms).toBeLessThanOrEqual(7 * 60_000 + 5_000);

    const blocked = await f.quote({ stationId: s, startAt: t, customerId: other });
    expect(blocked.status).toBe(409);
    expect(blocked.json.details.reason).toBe('checkout_hold');
    expect((await hold(theirsBefore.json.quoteId)).status).toBe(409);
    const bookBlocked = await f.book(theirsBefore.json.quoteId, theirsBefore.json.total.amountMinor);
    expect(bookBlocked.status).toBe(409);
    expect(bookBlocked.json.code).toBe('STATION_CONFLICT');
    // availability for others (admin view has no viewer) shows the station busy; the owner sees it free
    expect(await freeIds(t)).not.toContain(s);
    const map = await call('POST', `/venues/${f.v}/map`, { startAt: t.toISOString(), durationMinutes: 60 }, token);
    const status = map.json.zones.flatMap((z: { stations: { id: string; status: string }[] }) => z.stations).find((x: { id: string }) => x.id === s).status;
    expect(map.json.closed ? 'closed' : status).toBe(map.json.closed ? 'closed' : 'free');
    // the owner can re-hold the same quote without resetting the timer, and re-price without blocking themselves
    const again = await hold(mine.json.quoteId);
    expect(again.json.holdId).toBe(held.json.holdId);
    expect((await f.quote({ stationId: s, startAt: t })).status).toBe(201);

    // after the 7 minute timer, the slot is free for others
    try {
      clock.freeze(plus(new Date(), 8));
      const freed = await f.quote({ stationId: s, startAt: t, customerId: other });
      expect(freed.status, JSON.stringify(freed.json)).toBe(201);
    } finally {
      clock.freeze(null);
    }
    await release(mine.json.quoteId);
  });

  it('a new hold by the same customer replaces the previous one and frees its slot', async () => {
    const [a, b] = [f.stationIds[2]!, f.stationIds[3]!];
    const t1 = slot(42);
    const t2 = slot(43);
    const q1 = await f.quote({ stationId: a, startAt: t1 });
    const q2 = await f.quote({ stationId: b, startAt: t2 });
    expect((await hold(q1.json.quoteId)).status).toBe(200);
    expect(await unreleased()).toEqual([q1.json.quoteId]);
    expect((await f.quote({ stationId: a, startAt: t1, customerId: other })).status).toBe(409);

    expect((await hold(q2.json.quoteId)).status).toBe(200);
    expect(await unreleased()).toEqual([q2.json.quoteId]); // one active hold per customer
    const freed = await f.quote({ stationId: a, startAt: t1, customerId: other });
    expect(freed.status, JSON.stringify(freed.json)).toBe(201);
    expect((await f.quote({ stationId: b, startAt: t2, customerId: other })).status).toBe(409);

    // the database refuses a second unreleased hold for one customer
    await expect(pool.query(`insert into checkout_holds (org_id, venue_id, quote_id, customer_id, expires_at) select org_id, venue_id, $1, customer_id, expires_at from checkout_holds where quote_id = $2 and released_at is null`, [q1.json.quoteId, q2.json.quoteId])).rejects.toMatchObject({ code: '23505' });

    // releasing frees the slot at once; releasing again is harmless
    const rel = await release(q2.json.quoteId);
    expect(rel.status).toBe(200);
    expect(rel.json).toMatchObject({ quoteId: q2.json.quoteId, released: true });
    expect((await release(q2.json.quoteId)).json.released).toBe(false);
    expect(await unreleased()).toEqual([]);
    expect((await f.quote({ stationId: b, startAt: t2, customerId: other })).status).toBe(201);
  });

  it('booking consumes the hold; the booking\'s own allocation takes its place', async () => {
    const s = f.stationIds[0]!;
    const t = slot(44);
    const q = await f.quote({ stationId: s, startAt: t });
    expect((await hold(q.json.quoteId)).status).toBe(200);
    const b = await f.book(q.json.quoteId, q.json.total.amountMinor);
    expect(b.status, JSON.stringify(b.json)).toBe(201);
    expect(await unreleased()).toEqual([]);
    const clash = await f.quote({ stationId: s, startAt: t, customerId: other });
    expect(clash.status).toBe(409);
    expect(clash.json.details?.reason).not.toBe('checkout_hold'); // a real booking now, not a hold
    expect((await hold(q.json.quoteId)).status).toBe(422); // INVALID_TRANSITION: the quote already became a booking
  });

  it('a hold keeps its quote bookable past the quote\'s own 7 minutes; an expired hold needs a free slot and a live quote', async () => {
    const clock = h.app.get(ClockService);
    const s = f.stationIds[1]!;
    const t = slot(45);
    const q = await f.quote({ stationId: s, startAt: t });
    try {
      clock.freeze(plus(new Date(), 6));
      expect((await hold(q.json.quoteId)).status).toBe(200); // the hold runs to minute 13
      clock.freeze(plus(new Date(), 10));
      const b = await f.book(q.json.quoteId, q.json.total.amountMinor);
      expect(b.status, JSON.stringify(b.json)).toBe(201);
    } finally {
      clock.freeze(null);
    }
    const q2 = await f.quote({ stationId: f.stationIds[2]!, startAt: slot(46) });
    try {
      clock.freeze(plus(new Date(), 6));
      expect((await hold(q2.json.quoteId)).status).toBe(200);
      clock.freeze(plus(new Date(), 15)); // hold and quote both over
      const late = await f.book(q2.json.quoteId, q2.json.total.amountMinor);
      expect(late.status).toBe(400);
      expect(late.json.fieldErrors[0].code).toBe('quote_expired');
    } finally {
      clock.freeze(null);
    }
  });

  it('a customer can only hold and release their own quotes (customer API), and the hold shows busy to others', async () => {
    const s = f.stationIds[3]!;
    const t = slot(47);
    const q = await call('POST', `/venues/${f.v}/quotes`, { stationId: s, players: 2, startAt: t.toISOString(), durationMinutes: 60 }, token);
    expect(q.status, JSON.stringify(q.json)).toBe(201);
    expect(await freeIds(t)).toContain(s); // quoting alone holds nothing
    const foreign = await f.quote({ stationId: f.stationIds[2]!, startAt: slot(48), customerId: other });
    expect((await call('POST', `/venues/${f.v}/quotes/${foreign.json.quoteId}/hold`, undefined, token)).status).toBe(404);
    expect((await call('POST', `/venues/${f.v}/quotes/${foreign.json.quoteId}/hold`)).status).toBe(401);
    const held = await call('POST', `/venues/${f.v}/quotes/${q.json.quoteId}/hold`, undefined, token);
    expect(held.status, JSON.stringify(held.json)).toBe(200);
    expect(await freeIds(t)).not.toContain(s);
    const rel = await call('POST', `/venues/${f.v}/quotes/${q.json.quoteId}/release-hold`, undefined, token);
    expect(rel.json.released).toBe(true);
    expect(await freeIds(t)).toContain(s);
    expect((await call('POST', `/venues/${f.v}/quotes/${foreign.json.quoteId}/release-hold`, undefined, token)).json.released).toBe(false);
    expect(await unreleased(other)).toEqual([]);
  });
});
