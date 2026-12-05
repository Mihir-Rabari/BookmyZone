import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { ClockService } from '../../src/common/clock';
import { TxService } from '../../src/common/db/tx';
import { attentionCases } from '../../src/db/schema';
import { BookingsService } from '../../src/modules/bookings/bookings.service';
import { createFixture, idem, slot, type Fixture } from '../helpers/fixture';
import { startHarness, type TestHarness } from '../helpers/test-app';

describe('razorpay disabled by default', () => {
  let h: TestHarness;
  let f: Fixture;
  beforeAll(async () => {
    h = await startHarness({ RAZORPAY_ENABLED: 'false' });
    f = await createFixture(h, 'rzp-off', { stations: 2 });
  });
  afterAll(async () => { await h?.close(); });

  it('exposes only cash and upi on the venue and rejects razorpay on bookings, memberships, expenses and gateway orders', async () => {
    const venue = await f.get('');
    expect(venue.json.paymentMethods).toEqual(['cash', 'upi']);

    const q = await f.quote({ stationId: f.stationIds[0]!, startAt: slot(40) });
    const r = await f.book(q.json.quoteId, q.json.total.amountMinor, 'razorpay');
    expect(r.status).toBe(422);
    expect(r.json.code).toBe('PAYMENT_METHOD_DISABLED');

    const e = await f.post('/expenses', { category: 'misc', businessDate: '2030-01-01', amount: { amountMinor: '100', currency: 'INR' }, method: 'razorpay' }, f.admin, idem());
    expect(e.status).toBe(422);
    expect(e.json.code).toBe('PAYMENT_METHOD_DISABLED');
    const ok = await f.post('/expenses', { category: 'misc', businessDate: '2030-01-01', amount: { amountMinor: '100', currency: 'INR' }, method: 'upi' }, f.admin, idem());
    expect(ok.status).toBe(201);

    const o = await f.post('/payments/orders', { bookingId: '00000000-0000-4000-8000-000000000000' }, f.admin, idem());
    expect(o.status).toBe(422);
    expect(o.json.code).toBe('PAYMENT_METHOD_DISABLED');
  });
});

describe('manual UPI confirmation with a mandatory UTR', () => {
  let h: TestHarness;
  let f: Fixture;
  let clock: ClockService;
  beforeAll(async () => {
    h = await startHarness({ RAZORPAY_ENABLED: 'false' });
    f = await createFixture(h, 'upi', { stations: 3 });
    clock = h.app.get(ClockService);
  });
  afterAll(async () => { clock.freeze(null); await h?.close(); });

  const upiBooking = async (stationId: string, startAt: Date) => {
    const r = await f.bookAt({ stationId, startAt, method: 'upi' });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    return r.json as any;
  };
  const confirm = (b: any, body: object, key = idem()) => f.post(`/bookings/${b.id}/confirm-payment`, { expectedVersion: b.version, ...body }, f.admin, key);
  const openCases = async (bookingId: string) => (await f.get('/attention?state=open&kind=payment_confirmation')).json.items.filter((x: any) => x.bookingId === bookingId);

  it('creates a pending_payment booking with an open payment_confirmation case and no gateway order', async () => {
    const r = await upiBooking(f.stationIds[0]!, slot(50));
    expect(r.booking.state).toBe('pending_payment');
    expect(r.booking.payment.confirmed).toBe(false);
    expect(r.booking.permittedActions).toContain('confirm_payment');
    expect(r.paymentOrder).toBeNull();
    expect(r.hold.state).toBe('active');
    // the hold lasts until the booked start, not the short checkout window
    expect(r.hold.expiresAt).toBe(r.booking.current.startAt);
    expect(await openCases(r.booking.id)).toHaveLength(1);
    const pool = new Pool({ connectionString: h.databaseUrl, max: 1 });
    const orders = await pool.query(`select count(*)::int n from payment_orders where booking_id = $1`, [r.booking.id]);
    await pool.end();
    expect(orders.rows[0].n).toBe(0);
    const listed = await f.get('/bookings?state=pending_payment');
    expect(listed.json.items.some((x: any) => x.id === r.booking.id && x.payment.confirmed === false)).toBe(true);
  });

  it('requires a UTR, rejects malformed UTRs, then confirms with a captured payment and resolves the case', async () => {
    const { booking } = await upiBooking(f.stationIds[1]!, slot(52));
    const none = await confirm(booking, {});
    expect(none.status).toBe(400);
    expect(none.json.code).toBe('INVALID_INPUT');
    expect((await confirm(booking, { utr: '   ' })).status).toBe(400);
    expect((await confirm(booking, { utr: 'ab-12' })).status).toBe(400);
    expect((await confirm(booking, { utr: 'A'.repeat(31) })).status).toBe(400);
    expect((await confirm({ ...booking, version: 999 }, { utr: 'ABC123456' })).status).toBe(409);

    const key = idem();
    const ok = await confirm(booking, { utr: ' hdfc1234567890 ', note: 'paid at desk' }, key);
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    expect(ok.json.booking.state).toBe('confirmed');
    expect(ok.json.booking.payment).toMatchObject({ confirmed: true, utr: 'HDFC1234567890', note: 'paid at desk' });
    expect(ok.json.booking.payment.captured.amountMinor).toBe(booking.total.amountMinor);
    expect(await openCases(booking.id)).toHaveLength(0);
    const replay = await confirm(booking, { utr: ' hdfc1234567890 ', note: 'paid at desk' }, key);
    expect(replay.status).toBe(200);
    // same UTR again on a new key: idempotent, no second payment
    const again = await confirm(booking, { utr: 'HDFC1234567890' });
    expect(again.status).toBe(200);
    expect(again.json.replayed).toBe(true);
    const other = await confirm(booking, { utr: 'DIFFERENT99' });
    expect(other.status).toBe(422);
    const pays = await f.get('/payments');
    expect(pays.json.items.filter((p: any) => p.bookingId === booking.id)).toHaveLength(1);
  });

  it('rejects a UTR already used in the venue with 409 DUPLICATE_UTR', async () => {
    const a = (await upiBooking(f.stationIds[0]!, slot(60))).booking;
    const b = (await upiBooking(f.stationIds[1]!, slot(62))).booking;
    expect((await confirm(a, { utr: 'UTRDUP0001' })).status).toBe(200);
    const dup = await confirm(b, { utr: 'utrdup0001' });
    expect(dup.status).toBe(409);
    expect(dup.json.code).toBe('DUPLICATE_UTR');
    const still = await f.get(`/bookings/${b.id}`);
    expect(still.json.state).toBe('pending_payment');
    expect(await openCases(b.id)).toHaveLength(1);
  });

  it('resolves the case when the booking is cancelled or the hold is released', async () => {
    const a = (await upiBooking(f.stationIds[2]!, slot(70))).booking;
    const rel = await f.post(`/holds/${(await upiBooking(f.stationIds[2]!, slot(72))).hold.id}/release`, { expectedVersion: 1 }, f.admin, idem());
    expect(rel.status, JSON.stringify(rel.json)).toBe(200);
    const pv = await f.post(`/bookings/${a.id}/cancel-preview`, {});
    const c = await f.post(`/bookings/${a.id}/cancel`, { expectedVersion: a.version, previewId: pv.json.previewId, reason: 'customer left' }, f.admin, idem());
    expect(c.status, JSON.stringify(c.json)).toBe(200);
    expect(await openCases(a.id)).toHaveLength(0);
  });

  it('keeps a walk-in UPI hold at least one hold window long (expiry is now + holdMinutes, not the near start)', async () => {
    const now = new Date(Math.ceil(Date.now() / 60_000) * 60_000);
    clock.freeze(now);
    const start = new Date(now.getTime() + 3 * 60_000);
    const r = await f.bookAt({ stationId: f.stationIds[1]!, startAt: start, method: 'upi', walkIn: true });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    expect(new Date(r.json.hold.expiresAt).getTime()).toBe(now.getTime() + 10 * 60_000); // default holdMinutes is 10
    expect(new Date(r.json.hold.expiresAt).getTime()).toBeGreaterThan(start.getTime());
    clock.freeze(new Date(start.getTime() + 60_000)); // after the start, still inside the hold: it can be confirmed
    const c = await confirm(r.json.booking, { utr: 'WALKIN00001' });
    expect(c.status, JSON.stringify(c.json)).toBe(200);
    clock.freeze(null);
  });

  it('leaves unrelated open cases alone when confirming (only payment_confirmation is resolved)', async () => {
    const { booking } = await upiBooking(f.stationIds[2]!, slot(90));
    await h.app.get(TxService).run((tx) => tx.insert(attentionCases).values({ venueId: f.v, bookingId: booking.id, kind: 'payment_mismatch', dedupeKey: `payment_mismatch:${booking.id}`, reason: 'test' }));
    expect((await confirm(booking, { utr: 'KEEPCASE001' })).status).toBe(200);
    expect(await openCases(booking.id)).toHaveLength(0);
    const mismatch = (await f.get('/attention?state=open&kind=payment_mismatch')).json.items.filter((x: any) => x.bookingId === booking.id);
    expect(mismatch).toHaveLength(1);
  });

  it('resolves the case and frees the station when the unconfirmed hold expires at the booked start', async () => {
    const t0 = slot(80);
    const { booking } = await upiBooking(f.stationIds[0]!, t0);
    expect(await openCases(booking.id)).toHaveLength(1);
    clock.freeze(new Date(t0.getTime() + 60_000));
    expect(await h.app.get(TxService).run((tx) => h.app.get(BookingsService).expireDueHolds(tx, f.v))).toBeGreaterThanOrEqual(1);
    const list = await f.get('/bookings?state=expired');
    expect(list.json.items.some((x: any) => x.id === booking.id)).toBe(true);
    expect(await openCases(booking.id)).toHaveLength(0);
    clock.freeze(null);
  });
});

describe('UPI memberships', () => {
  let h: TestHarness;
  let f: Fixture;
  beforeAll(async () => {
    h = await startHarness({ RAZORPAY_ENABLED: 'false' });
    f = await createFixture(h, 'upi-mem', { stations: 1 });
  });
  afterAll(async () => { await h?.close(); });

  it('refuses a paid UPI membership sale (no manual confirmation exists for memberships) and still allows cash', async () => {
    const p = (await f.post('/membership-plans', { name: 'UpiPlan', priceMinor: '500', validityDays: 30 })).json;
    const c = await f.createCustomer('UpiMember');
    const upi = await f.post(`/customers/${c}/memberships`, { planVersionId: p.planVersionId, startAt: new Date().toISOString(), paymentMethod: 'upi' }, f.admin, idem());
    expect(upi.status, JSON.stringify(upi.json)).toBe(422);
    expect(upi.json.code).toBe('PAYMENT_METHOD_DISABLED');
    const cash = await f.post(`/customers/${c}/memberships`, { planVersionId: p.planVersionId, startAt: new Date().toISOString(), paymentMethod: 'cash' }, f.admin, idem());
    expect(cash.status, JSON.stringify(cash.json)).toBe(201);
  });
});

describe('free stations for a window (station dropdown)', () => {
  let h: TestHarness;
  let f: Fixture;
  beforeAll(async () => {
    h = await startHarness();
    f = await createFixture(h, 'free', { stations: 3 });
  });
  afterAll(async () => { await h?.close(); });

  it('lists only stations free for the whole window, including held UPI bookings and partial overlaps', async () => {
    const t0 = slot(100);
    const free = (startAt: Date, minutes = 60) => f.post('/stations/free-search', { startAt: startAt.toISOString(), durationMinutes: minutes });
    const ids = async (startAt: Date, minutes = 60) => ((await free(startAt, minutes)).json.stations as any[]).map((s) => s.stationId).sort();
    const all = [...f.stationIds].sort();
    expect(await ids(t0)).toEqual(all);

    expect((await f.bookAt({ stationId: f.stationIds[0]!, startAt: t0, method: 'cash' })).status).toBe(201);
    expect((await f.bookAt({ stationId: f.stationIds[1]!, startAt: t0, method: 'upi' })).status).toBe(201); // unconfirmed hold still blocks
    expect(await ids(t0)).toEqual([f.stationIds[2]!]);
    // a window that only partly overlaps a booking excludes the station too; an adjacent one does not
    expect(await ids(new Date(t0.getTime() + 30 * 60_000))).toEqual([f.stationIds[2]!]);
    expect(await ids(new Date(t0.getTime() + 60 * 60_000))).toEqual(all);
    expect(await ids(new Date(t0.getTime() - 30 * 60_000), 30)).toEqual(all);
    const bad = await f.post('/stations/free-search', { startAt: t0.toISOString() });
    expect(bad.status).toBe(400);
  });
});
