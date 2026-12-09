import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { ClockService } from '../../src/common/clock';
import { BookingsService } from '../../src/modules/bookings/bookings.service';
import { TxService } from '../../src/common/db/tx';
import { createFixture, idem, slot, type Fixture } from '../helpers/fixture';
import { startHarness, type TestHarness } from '../helpers/test-app';

const iso = (d: Date) => d.toISOString();
const plus = (d: Date, min: number) => new Date(d.getTime() + min * 60_000);

describe('availability, allocation, holds and idempotency (real PostgreSQL)', () => {
  let h: TestHarness;
  let f: Fixture;
  let pool: Pool;
  beforeAll(async () => {
    h = await startHarness();
    f = await createFixture(h, 'bk', { stations: 3 });
    pool = new Pool({ connectionString: h.databaseUrl, max: 2 });
  });
  afterAll(async () => {
    h.app.get(ClockService).freeze(null);
    await pool?.end();
    await h?.close();
  });

  it('books a cash slot (confirmed), rejects the same and overlapping slots, allows adjacent ones', async () => {
    const s = f.stationIds[0]!;
    const t0 = slot(2);
    const a = await f.bookAt({ stationId: s, startAt: t0 });
    expect(a.status, JSON.stringify(a.json)).toBe(201);
    expect(a.json.booking).toMatchObject({ state: 'confirmed', shiftCount: 0, walkIn: false, reservedMinutes: 60 });
    expect(a.json.booking.reference).toMatch(/^BMZ-[0-9A-Z]{8}$/);
    expect(a.json.booking.total).toEqual({ amountMinor: '15000', currency: 'INR' });
    expect(a.json.booking.permittedActions).toEqual(expect.arrayContaining(['check_in', 'shift', 'cancel']));

    const same = await f.bookAt({ stationId: s, startAt: t0 });
    expect(same.status).toBe(409);
    expect(same.json.code).toBe('STATION_CONFLICT');
    for (const off of [-30, 30, 15, -45]) {
      const r = await f.bookAt({ stationId: s, startAt: plus(t0, off) });
      expect(r.status, `offset ${off}`).toBe(409);
      expect(r.json.code).toBe('STATION_CONFLICT');
    }
    const before = await f.bookAt({ stationId: s, startAt: plus(t0, -60) });
    expect(before.status, JSON.stringify(before.json)).toBe(201);
    const after = await f.bookAt({ stationId: s, startAt: plus(t0, 60) });
    expect(after.status).toBe(201);
    const other = await f.bookAt({ stationId: f.stationIds[1]!, startAt: t0 });
    expect(other.status).toBe(201);
  });

  it('availability search reports full, partial and unavailable slots without allocating', async () => {
    const s = f.stationIds[2]!;
    const t0 = slot(10);
    expect((await f.bookAt({ stationId: s, startAt: plus(t0, 60) })).status).toBe(201);
    const r = await f.post('/availability/search', { stationId: s, from: iso(t0), to: iso(plus(t0, 120)), durationMinutes: 60 });
    expect(r.status).toBe(200);
    const by = new Map<string, any>(r.json.slots.map((x: any) => [x.startAt, x]));
    expect(by.get(iso(t0))).toMatchObject({ status: 'full', availableMinutes: 60 });
    expect(by.get(iso(plus(t0, 30)))).toMatchObject({ status: 'partial', availableMinutes: 30 });
    expect(by.get(iso(plus(t0, 60)))).toMatchObject({ status: 'unavailable', availableMinutes: 0 });
    expect(by.get(iso(plus(t0, 120)))).toMatchObject({ status: 'full' });
    expect((await f.post('/availability/search', { stationId: s, from: iso(t0), to: iso(plus(t0, 60)), durationMinutes: 60 })).status).toBe(200);
    const none = await pool.query(`select count(*)::int n from station_allocations where station_id = $1`, [s]);
    expect(none.rows[0].n).toBe(1); // search never allocated anything
  });

  it('maintenance blocks bookings, and bookings block maintenance (station and accessory)', async () => {
    const s = await f.createStation('M1');
    const t0 = slot(12);
    const m = await f.post('/maintenance', { stationId: s, startAt: iso(t0), endAt: iso(plus(t0, 120)), reason: 'cleaning' });
    expect(m.status, JSON.stringify(m.json)).toBe(201);
    const blocked = await f.bookAt({ stationId: s, startAt: plus(t0, 60) });
    expect(blocked.status).toBe(409);
    expect(blocked.json.code).toBe('STATION_CONFLICT');
    expect((await f.bookAt({ stationId: s, startAt: plus(t0, 120) })).status).toBe(201); // adjacent to maintenance end
    const clash = await f.post('/maintenance', { stationId: s, startAt: iso(plus(t0, 150)), endAt: iso(plus(t0, 200)), reason: 'x' });
    expect(clash.status).toBe(409);
    expect(clash.json.code).toBe('STATION_CONFLICT');
    // cancel maintenance frees the slot
    const cancelled = await f.patch(`/maintenance/${m.json.id}`, { expectedVersion: m.json.version, status: 'cancelled' });
    expect(cancelled.status).toBe(200);
    expect((await f.bookAt({ stationId: s, startAt: t0 })).status).toBe(201);
  });

  it('shared accessory stock is checked across the whole interval and depleted across stations', async () => {
    const acc = await f.post('/accessories', { name: 'Racing wheel', totalQty: 2, compatibleStationIds: f.stationIds });
    expect(acc.status).toBe(201);
    const t0 = slot(14);
    const [s1, s2, s3] = f.stationIds as [string, string, string];
    expect((await f.bookAt({ stationId: s1, startAt: t0, accessoryId: acc.json.id })).status).toBe(201);
    expect((await f.bookAt({ stationId: s2, startAt: plus(t0, 30), accessoryId: acc.json.id })).status).toBe(201);
    // third unit does not exist anywhere in the overlap window even though the START instant of s3's booking overlaps only one booking
    const third = await f.bookAt({ stationId: s3, startAt: plus(t0, 45), accessoryId: acc.json.id });
    expect(third.status).toBe(409);
    expect(third.json.code).toBe('ACCESSORY_STOCK_EXHAUSTED');
    // after both end, the stock is free again
    expect((await f.bookAt({ stationId: s3, startAt: plus(t0, 90), accessoryId: acc.json.id })).status).toBe(201);
    // accessory maintenance consumes stock too
    const acc2 = await f.post('/accessories', { name: 'Headset', totalQty: 1, compatibleStationIds: f.stationIds });
    const t1 = slot(20);
    expect((await f.post('/maintenance', { accessoryId: acc2.json.id, qty: 1, startAt: iso(t1), endAt: iso(plus(t1, 60)), reason: 'repair' })).status).toBe(201);
    const noStock = await f.bookAt({ stationId: s1, startAt: plus(t1, 15), accessoryId: acc2.json.id });
    expect(noStock.json.code).toBe('ACCESSORY_STOCK_EXHAUSTED');
    // total quantity cannot be lowered under future reservations
    const lower = await f.patch(`/accessories/${acc.json.id}`, { expectedVersion: 1, totalQty: 1 });
    expect(lower.status).toBe(409);
    expect(lower.json.code).toBe('CONFIG_BOOKING_CONFLICT');
  });

  it('validates players, duration grid, lead time and inactive resources; staff walk-in overrides lead time', async () => {
    const s = f.stationIds[0]!;
    expect((await f.quote({ stationId: s, startAt: slot(30), players: 9 })).json.code).toBe('INVALID_PLAYER_COUNT');
    expect((await f.quote({ stationId: s, startAt: slot(30), minutes: 50 })).json.code).toBe('INVALID_DURATION');
    const soon = plus(new Date(Math.ceil(Date.now() / 60_000) * 60_000), 3);
    const online = await f.quote({ stationId: s, startAt: soon });
    expect(online.status).toBe(400);
    expect(online.json.code).toBe('INVALID_INTERVAL');
    expect(online.json.details.reason).toMatch(/lead_time|slot_alignment/);
    // a walk-in whose form carries an old start is stamped with the server time instead of being refused
    const past = await f.quote({ stationId: s, startAt: plus(new Date(), -120), walkIn: true });
    expect(past.status, JSON.stringify(past.json)).toBe(201);
    const stamped = await f.book(past.json.quoteId, past.json.total.amountMinor, 'cash', true);
    expect(stamped.status, JSON.stringify(stamped.json)).toBe(201);
    expect(Math.abs(new Date(stamped.json.booking.current.startAt).getTime() - Date.now())).toBeLessThan(60_000);
    const free = await f.createStation('Walk');
    const walk = await f.bookAt({ stationId: free, startAt: soon, walkIn: true });
    expect(walk.status, JSON.stringify(walk.json)).toBe(201);
    expect(walk.json.booking.walkIn).toBe(true);
    const st = (await f.get(`/stations/${free}`)).json;
    await f.patch(`/stations/${free}`, { expectedVersion: st.version, active: false });
    expect((await f.quote({ stationId: free, startAt: slot(31) })).json.code).toBe('RESOURCE_INACTIVE');
  });

  it('pending-payment hold: blocks the slot, expires at min(created+7min, start), and a late capture never silently confirms', async () => {
    const clock = h.app.get(ClockService);
    const s = await f.createStation('H1');
    const t0 = slot(24);
    const b = await f.bookAt({ stationId: s, startAt: t0, method: 'razorpay' });
    expect(b.status, JSON.stringify(b.json)).toBe(201);
    expect(b.json.booking.state).toBe('pending_payment');
    const created = Date.now();
    const exp = new Date(b.json.hold.expiresAt).getTime();
    expect(exp - created).toBeGreaterThan(6 * 60_000 - 5000);
    expect(exp - created).toBeLessThanOrEqual(7 * 60_000 + 5000);
    expect((await f.get('/holds')).json.items.map((x: any) => x.id)).toContain(b.json.hold.id);
    expect((await f.bookAt({ stationId: s, startAt: t0 })).json.code).toBe('STATION_CONFLICT'); // hold blocks others

    // walk-in booking starting in 3 minutes: hold expiry is capped by the start
    const w = await f.createStation('H2');
    const soon = plus(new Date(Math.ceil(Date.now() / 60_000) * 60_000), 3);
    const wb = await f.bookAt({ stationId: w, startAt: soon, method: 'razorpay', walkIn: true });
    expect(wb.status, JSON.stringify(wb.json)).toBe(201);
    expect(new Date(wb.json.hold.expiresAt).getTime()).toBe(soon.getTime());

    // time passes: the next booking attempt expires due holds lazily and the slot is free again
    clock.freeze(plus(new Date(), 11));
    const again = await f.bookAt({ stationId: s, startAt: t0 });
    expect(again.status, JSON.stringify(again.json)).toBe(201);
    const old = await f.get(`/bookings/${b.json.booking.id}`);
    expect(old.json.state).toBe('expired');
    expect(old.json.hold.state).toBe('expired');
    const svc = h.app.get(BookingsService);
    const txs = h.app.get(TxService);
    const venue = { id: f.v, orgId: f.tenant.org.id, timezone: 'Asia/Kolkata', currency: 'INR' };
    await expect(txs.run((tx) => svc.confirmPendingPayment(tx, venue, b.json.booking.id))).rejects.toMatchObject({ code: 'PAYMENT_STATE_CONFLICT' });
    clock.freeze(null);
  });

  it('payment capture confirms a pending booking and converts the hold exactly once', async () => {
    const s = await f.createStation('H3');
    const b = await f.bookAt({ stationId: s, startAt: slot(26), method: 'razorpay' });
    expect(b.status).toBe(201);
    const svc = h.app.get(BookingsService);
    const txs = h.app.get(TxService);
    const venue = { id: f.v, orgId: f.tenant.org.id, timezone: 'Asia/Kolkata', currency: 'INR' };
    const confirmed = await txs.run((tx) => svc.confirmPendingPayment(tx, venue, b.json.booking.id));
    expect(confirmed.state).toBe('confirmed');
    const again = await txs.run((tx) => svc.confirmPendingPayment(tx, venue, b.json.booking.id));
    expect(again.state).toBe('confirmed');
    const g = await f.get(`/bookings/${b.json.booking.id}`);
    expect(g.json.hold.state).toBe('converted');
    expect(g.json.permittedActions).toContain('check_in');
  });

  it('releasing a hold frees the slot; terminal holds cannot be released again', async () => {
    const s = await f.createStation('H4');
    const t0 = slot(28);
    const b = await f.bookAt({ stationId: s, startAt: t0, method: 'upi' });
    const rel = await f.post(`/holds/${b.json.hold.id}/release`, { expectedVersion: b.json.hold.version }, f.admin, idem());
    expect(rel.status).toBe(200);
    expect(rel.json.state).toBe('released');
    expect((await f.get(`/bookings/${b.json.booking.id}`)).json.state).toBe('cancelled');
    expect((await f.bookAt({ stationId: s, startAt: t0 })).status).toBe(201);
    const stale = await f.post(`/holds/${b.json.hold.id}/release`, { expectedVersion: 1 }, f.admin, idem());
    expect(stale.status).toBe(200); // already released: idempotent outcome
  });

  it('Idempotency-Key: replay returns the original response, a changed payload is IDEMPOTENCY_MISMATCH, and the key is required', async () => {
    const s = await f.createStation('I1');
    const q = await f.quote({ stationId: s, startAt: slot(32) });
    const key = idem();
    const first = await f.book(q.json.quoteId, q.json.total.amountMinor, 'cash', false, key);
    expect(first.status).toBe(201);
    const replay = await f.book(q.json.quoteId, q.json.total.amountMinor, 'cash', false, key);
    expect(replay.status).toBe(201);
    expect(replay.json.booking.id).toBe(first.json.booking.id);
    expect(replay.headers.get('idempotency-replayed')).toBe('true');
    const mismatch = await f.book(q.json.quoteId, q.json.total.amountMinor, 'upi', false, key);
    expect(mismatch.status).toBe(409);
    expect(mismatch.json.code).toBe('IDEMPOTENCY_MISMATCH');
    const differentKey = await f.book(q.json.quoteId, q.json.total.amountMinor);
    expect(differentKey.status).toBe(422);
    expect(differentKey.json.code).toBe('INVALID_TRANSITION'); // quote already consumed
    const missing = await f.post('/bookings', { quoteId: q.json.quoteId, paymentMethod: 'cash', expectedQuoteTotal: q.json.total });
    expect(missing.status).toBe(400);
    const rows = await pool.query(`select count(*)::int n from bookings where quote_id = $1`, [q.json.quoteId]);
    expect(rows.rows[0].n).toBe(1);
    // failed attempts leave no key behind: the same key may be retried after a rollback
    const badKey = idem();
    const wrongTotal = await f.book(q.json.quoteId, '1', 'cash', false, badKey);
    expect(wrongTotal.status).toBe(400);
    const q2 = await f.quote({ stationId: s, startAt: slot(33) });
    const retry = await f.book(q2.json.quoteId, q2.json.total.amountMinor, 'cash', false, badKey);
    expect(retry.status).toBe(201); // the rolled-back attempt stored nothing, so the key is still unused
  });

  it('reaching checkout (the hold, not the quote) holds the slot for its owner until the 7 minute timer ends', async () => {
    const clock = h.app.get(ClockService);
    const s = await f.createStation('HOLD1');
    const other = await f.createCustomer('Other');
    const t = slot(40);
    const mine = await f.quote({ stationId: s, startAt: t });
    expect(mine.status).toBe(201);
    expect(new Date(mine.json.expiresAt).getTime() - Date.now()).toBeLessThanOrEqual(7 * 60_000 + 5_000);
    // a quote alone holds nothing
    expect((await f.quote({ stationId: s, startAt: t, customerId: other })).status).toBe(201);
    const held = await f.post(`/quotes/${mine.json.quoteId}/hold`);
    expect(held.status, JSON.stringify(held.json)).toBe(200);
    expect(new Date(held.json.expiresAt).getTime() - Date.now()).toBeLessThanOrEqual(7 * 60_000 + 5_000);
    const blocked = await f.quote({ stationId: s, startAt: t, customerId: other });
    expect(blocked.status).toBe(409);
    expect(blocked.json.details.reason).toBe('checkout_hold');
    // the owner can re-quote (e.g. toggle rewards) without blocking themselves
    expect((await f.quote({ stationId: s, startAt: t })).status).toBe(201);
    try {
      clock.freeze(plus(new Date(), 8));
      const freed = await f.quote({ stationId: s, startAt: plus(t, 0), customerId: other });
      expect(freed.status).toBe(201);
    } finally {
      clock.freeze(null);
    }
  });

  it('quote expiry and total mismatch are rejected', async () => {
    const clock = h.app.get(ClockService);
    const s = await f.createStation('Q1');
    const q = await f.quote({ stationId: s, startAt: slot(34) });
    const wrong = await f.book(q.json.quoteId, '999');
    expect(wrong.status).toBe(400);
    expect(wrong.json.fieldErrors[0].code).toBe('quote_total_mismatch');
    clock.freeze(plus(new Date(), 20));
    const expired = await f.book(q.json.quoteId, q.json.total.amountMinor);
    clock.freeze(null);
    expect(expired.status).toBe(400);
    expect(expired.json.fieldErrors[0].code).toBe('quote_expired');
  });

  it('tenant isolation: another venue cannot read or book against this venue\'s resources', async () => {
    const other = await createFixture(h, 'bk-other', { stations: 1 });
    const foreign = await other.post('/quotes', { customerId: other.customerId, stationId: f.stationIds[0], players: 2, startAt: iso(slot(36)), durationMinutes: 60 });
    expect(foreign.status).toBe(404);
    const stolen = await other.get(`/bookings/${(await f.get('/bookings?limit=1')).json.items[0].id}`);
    expect(stolen.status).toBe(404);
    expect((await other.get('/bookings')).json.items).toHaveLength(0);
  });
});
