import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { ClockService } from '../../src/common/clock';
import { MockPaymentProvider, PAYMENT_PROVIDER } from '../../src/modules/payments/provider';
import { createFixture, idem, slot, type Fixture } from '../helpers/fixture';
import { startHarness, type TestHarness } from '../helpers/test-app';

const plus = (d: Date, min: number) => new Date(d.getTime() + min * 60_000);

describe('mark unpaid: reversing a manual payment keeps the ledger append-only (issue #18)', () => {
  let h: TestHarness;
  let f: Fixture;
  let pool: Pool;
  let clock: ClockService;
  let gw: MockPaymentProvider;
  let hours = 10;
  const nextSlot = () => slot(hours++);

  beforeAll(async () => {
    h = await startHarness();
    f = await createFixture(h, 'void', { stations: 4 });
    pool = new Pool({ connectionString: h.databaseUrl, max: 4 });
    clock = h.app.get(ClockService);
    gw = h.app.get(PAYMENT_PROVIDER) as MockPaymentProvider;
  });
  afterAll(async () => {
    clock.freeze(null);
    await pool?.end();
    await h?.close();
  });

  const q = async (text: string, params: unknown[] = []) => (await pool.query(text, params)).rows;
  /** A cash booking with `paid` collected at booking time; the rest is due once the session has run. */
  const partPaidBooking = async (paid: string) => {
    const quote = await f.quote({ stationId: f.stationIds[0]!, startAt: nextSlot(), customerId: await f.createCustomer('Voida') });
    expect(quote.status, JSON.stringify(quote.json)).toBe(201);
    const r = await f.post('/bookings', { quoteId: quote.json.quoteId, paymentMethod: 'cash', expectedQuoteTotal: quote.json.total, amountPaidMinor: paid }, f.admin, idem());
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    return r.json.booking;
  };
  const runSession = async (b: { id: string; version: number; current: { startAt: string } }) => {
    const t0 = new Date(b.current.startAt);
    try {
      clock.freeze(plus(t0, 1));
      const ci = await f.post(`/bookings/${b.id}/check-in`, { actualArrivalAt: plus(t0, 1).toISOString(), expectedVersion: b.version }, f.admin, idem());
      expect(ci.status, JSON.stringify(ci.json)).toBe(200);
      clock.freeze(plus(t0, 60));
      const done = await f.post(`/sessions/${ci.json.session.id}/complete`, { actualEndAt: plus(t0, 60).toISOString(), expectedVersion: ci.json.session.version }, f.admin, idem());
      expect(done.status, JSON.stringify(done.json)).toBe(200);
      return done.json.booking;
    } finally {
      clock.freeze(null);
    }
  };
  const openDuesCases = async (bookingId: string) => q(`select id, reason from attention_cases where booking_id = $1 and kind = 'outstanding_dues' and state = 'open'`, [bookingId]);
  const bundle = async (bookingId: string) => (await f.get(`/bookings/${bookingId}/invoice`)).json;

  it('voiding a cash payment brings the due and the collect-payment case back, keeps the row and the receipt, and is audited', async () => {
    const b = await partPaidBooking('5000');
    const total = Number(b.total.amountMinor);
    await runSession(b);
    const collected = await f.post(`/bookings/${b.id}/payments/cash`, {}, f.admin, idem());
    expect(collected.status, JSON.stringify(collected.json)).toBe(201);
    expect(collected.json.balance.due.amountMinor).toBe('0');
    expect(await openDuesCases(b.id)).toHaveLength(0);
    const receiptsBefore = (await bundle(b.id)).receipts;
    expect(receiptsBefore).toHaveLength(2);

    const mark = await f.post(`/payments/${collected.json.payment.id}/void`, { reason: 'Typed the wrong booking' }, f.admin, idem());
    expect(mark.status, JSON.stringify(mark.json)).toBe(200);
    expect(mark.json).toMatchObject({ replayed: false, payment: { id: collected.json.payment.id, state: 'voided', voidReason: 'Typed the wrong booking' }, balance: { due: { amountMinor: String(total - 5000) } } });

    // the due is back and so is the case staff use to collect it
    const after = await bundle(b.id);
    expect(after.balance).toMatchObject({ paid: { amountMinor: '5000' }, due: { amountMinor: String(total - 5000) } });
    expect(await openDuesCases(b.id)).toHaveLength(1);
    expect((await f.get('/dues')).json.items.map((x: any) => x.bookingId)).toContain(b.id);
    // append-only: the payment row and its receipt are still there, untouched
    const rows = await q(`select state, void_reason, voided_by, voided_at from payments where id = $1`, [collected.json.payment.id]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ state: 'voided', void_reason: 'Typed the wrong booking' });
    expect(rows[0].voided_by).toBeTruthy();
    expect(rows[0].voided_at).toBeTruthy();
    expect(after.receipts.map((r: any) => r.id)).toEqual(receiptsBefore.map((r: any) => r.id));
    expect(after.receipts[1]).toEqual(receiptsBefore[1]);
    const listed = after.payments.find((p: any) => p.id === collected.json.payment.id);
    expect(listed).toMatchObject({ state: 'voided', voidable: false, voidReason: 'Typed the wrong booking', receiptNumber: receiptsBefore[1].number });
    const audit = await q(`select action, reason, before_redacted, after_redacted from audit_events where entity_type = 'payment' and entity_id = $1 and action = 'payment.voided'`, [collected.json.payment.id]);
    expect(audit).toHaveLength(1);
    expect(audit[0].reason).toBe('Typed the wrong booking');
    expect(audit[0].before_redacted).toMatchObject({ state: 'captured', method: 'cash' });
    // the receipt can still be fetched, and the payment is shown as voided in the payments ledger
    expect((await f.get(`/payments/${collected.json.payment.id}/receipt`)).status).toBe(200);
    expect((await f.get('/payments?status=voided')).json.items.map((p: any) => p.id)).toContain(collected.json.payment.id);

    // collecting again works and settles the booking
    const again = await f.post(`/bookings/${b.id}/payments/cash`, {}, f.admin, idem());
    expect(again.status, JSON.stringify(again.json)).toBe(201);
    expect(again.json.balance.due.amountMinor).toBe('0');
    expect(await openDuesCases(b.id)).toHaveLength(0);
  });

  it('voiding a UPI payment restores the due; the UTR stays on the voided row and cannot be reused', async () => {
    const b = await partPaidBooking('1000');
    await runSession(b);
    const upi = await f.post(`/bookings/${b.id}/payments/cash`, { method: 'upi', utr: 'UTRVOID12345' }, f.admin, idem());
    expect(upi.status, JSON.stringify(upi.json)).toBe(201);
    const mark = await f.post(`/payments/${upi.json.payment.id}/void`, { reason: 'Transfer never arrived' }, f.admin, idem());
    expect(mark.status, JSON.stringify(mark.json)).toBe(200);
    expect(mark.json.balance.due.amountMinor).toBe(String(Number(b.total.amountMinor) - 1000));
    expect(await openDuesCases(b.id)).toHaveLength(1);
    const p = (await bundle(b.id)).payments.find((x: any) => x.id === upi.json.payment.id);
    expect(p).toMatchObject({ method: 'upi', state: 'voided', utr: 'UTRVOID12345' });
    const reuse = await f.post(`/bookings/${b.id}/payments/cash`, { method: 'upi', utr: 'utrvoid12345' }, f.admin, idem());
    expect(reuse.json.code).toBe('DUPLICATE_UTR');
  });

  it('rejects unknown fields and over-long reasons, and refuses unknown payments', async () => {
    const b = await partPaidBooking('2000');
    const pay = (await q(`select id from payments where booking_id = $1`, [b.id]))[0];
    for (const body of [{ reason: 'ok', extra: 1 }, { reason: 'x'.repeat(501) }]) {
      const r = await f.post(`/payments/${pay.id}/void`, body, f.admin, idem());
      expect(r.status, JSON.stringify(body)).toBe(400);
      expect(r.json.code).toBe('INVALID_INPUT');
    }
    expect((await q(`select state from payments where id = $1`, [pay.id]))[0].state).toBe('captured');
    expect((await f.post(`/payments/00000000-0000-4000-8000-000000000001/void`, { reason: 'x' }, f.admin, idem())).status).toBe(404);
  });

  it('refuses a payment that was already refunded, and a gateway payment', async () => {
    // cash payment, fully paid, then refunded at the desk
    const b = await partPaidBooking('1000');
    const pay = (await q(`select id, version from payments where booking_id = $1`, [b.id]))[0];
    const refund = await f.post(`/payments/${pay.id}/refunds`, { amountMinor: '500', reason: 'part back', expectedVersion: Number(pay.version) }, f.admin, idem());
    expect(refund.status, JSON.stringify(refund.json)).toBe(201);
    const refused = await f.post(`/payments/${pay.id}/void`, { reason: 'mistake' }, f.admin, idem());
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect(refused.json.code).toBe('PAYMENT_STATE_CONFLICT');
    expect((await q(`select state from payments where id = $1`, [pay.id]))[0].state).toBe('captured');
    expect((await bundle(b.id)).payments.find((p: any) => p.id === pay.id).voidable).toBe(false);

    // gateway payment
    const r = await f.bookAt({ stationId: f.stationIds[1]!, startAt: nextSlot(), method: 'razorpay' });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    const order = await f.post('/payments/orders', { bookingId: r.json.booking.id }, f.admin, idem());
    expect(order.status, JSON.stringify(order.json)).toBe(201);
    const paid = gw.simulatePayment(order.json.providerOrderId);
    const v = await f.post(`/payments/${order.json.id}/verify`, { providerOrderId: order.json.providerOrderId, providerPaymentId: paid.providerPaymentId, signature: paid.signature }, f.admin, idem());
    expect(v.status, JSON.stringify(v.json)).toBe(200);
    const gwVoid = await f.post(`/payments/${v.json.payment.id}/void`, { reason: 'mistake' }, f.admin, idem());
    expect(gwVoid.status).toBeGreaterThanOrEqual(400);
    expect(gwVoid.json.code).toBe('PAYMENT_STATE_CONFLICT');
    expect((await q(`select state from payments where id = $1`, [v.json.payment.id]))[0].state).toBe('captured');
    expect((await bundle(r.json.booking.id)).payments.find((p: any) => p.id === v.json.payment.id).voidable).toBe(false);
    expect(await q(`select 1 from audit_events where action = 'payment.voided' and entity_id = any($1::text[])`, [[pay.id, v.json.payment.id]])).toHaveLength(0);
  });

  it('is idempotent: the same key replays the first answer, a new key finds the payment already voided, and only one audit event exists', async () => {
    const b = await partPaidBooking('3000');
    const pay = (await q(`select id from payments where booking_id = $1`, [b.id]))[0];
    const key = idem();
    const first = await f.post(`/payments/${pay.id}/void`, { reason: 'wrong customer' }, f.admin, key);
    expect(first.status, JSON.stringify(first.json)).toBe(200);
    const replay = await f.post(`/payments/${pay.id}/void`, { reason: 'wrong customer' }, f.admin, key);
    expect(replay.status).toBe(200);
    expect(replay.json).toEqual(first.json);
    const second = await f.post(`/payments/${pay.id}/void`, { reason: 'wrong customer, again' }, f.admin, idem());
    expect(second.status, JSON.stringify(second.json)).toBe(200);
    expect(second.json).toMatchObject({ replayed: true, payment: { state: 'voided', voidReason: 'wrong customer' } });
    expect(await q(`select 1 from audit_events where action = 'payment.voided' and entity_id = $1`, [pay.id])).toHaveLength(1);
    expect((await q(`select version from payments where id = $1`, [pay.id]))[0].version).toBe('2');
  });
});

describe('admin view of checkout holds (issue #19)', () => {
  let h: TestHarness;
  let f: Fixture;
  let clock: ClockService;
  beforeAll(async () => {
    h = await startHarness();
    f = await createFixture(h, 'holds', { stations: 2 });
    clock = h.app.get(ClockService);
  });
  afterAll(async () => {
    clock.freeze(null);
    await h?.close();
  });

  const checkoutItems = async () => (await f.get('/holds?kind=checkout')).json.items as any[];

  it('lists a customer who reached checkout with name, station, slot and expiry until they book or the hold lapses', async () => {
    const s = await f.createStation('CHK1');
    const t = slot(60);
    const who = await f.createCustomer('Checkout Chitra');
    const quote = await f.quote({ stationId: s, startAt: t, customerId: who });
    expect(quote.status, JSON.stringify(quote.json)).toBe(201);
    expect((await checkoutItems()).some((i) => i.quoteId === quote.json.quoteId)).toBe(false); // a price check is not a hold
    const held = await f.post(`/quotes/${quote.json.quoteId}/hold`);
    expect(held.status, JSON.stringify(held.json)).toBe(200);

    const items = await checkoutItems();
    const mine = items.find((i) => i.quoteId === quote.json.quoteId);
    expect(mine, JSON.stringify(items)).toBeTruthy();
    expect(mine).toMatchObject({ kind: 'checkout', bookingId: null, bookingReference: null, state: 'active', customerId: who, customerName: 'Checkout Chitra', stationId: s, stationLabel: 'CHK1', startAt: t.toISOString(), endAt: plus(t, 60).toISOString(), expiresAt: held.json.expiresAt, total: quote.json.total });
    const read = (await f.get('/holds?kind=checkout')).json;
    expect(Math.abs(new Date(read.serverNow).getTime() - Date.now())).toBeLessThan(10_000); // the UI counts down against this instant
    const remaining = new Date(mine.expiresAt).getTime() - Date.now();
    expect(remaining).toBeGreaterThan(6 * 60_000);
    expect(remaining).toBeLessThanOrEqual(7 * 60_000 + 5_000);
    // the default list shows it first, the booking-only list does not show it
    const all = (await f.get('/holds')).json;
    expect(all.items[0]).toMatchObject({ kind: 'checkout' });
    expect(all.items.map((i: any) => i.id)).toContain(quote.json.quoteId);
    expect((await f.get('/holds?kind=booking')).json.items.every((i: any) => i.kind === 'booking')).toBe(true);
    expect((await f.get('/holds?kind=nonsense')).status).toBe(400);

    // booking it turns the checkout hold into a booking: it leaves the checkout list
    const booked = await f.book(quote.json.quoteId, quote.json.total.amountMinor, 'upi');
    expect(booked.status, JSON.stringify(booked.json)).toBe(201);
    expect((await checkoutItems()).some((i) => i.quoteId === quote.json.quoteId)).toBe(false);
    const holds = (await f.get('/holds')).json.items as any[];
    expect(holds.find((i) => i.bookingId === booked.json.booking.id)).toMatchObject({ kind: 'booking', bookingReference: booked.json.booking.reference });
  });

  it('a lapsed checkout hold disappears after the 7 minute window and the slot can be quoted and booked by someone else', async () => {
    const s = await f.createStation('CHK2');
    const t = slot(61);
    const mine = await f.quote({ stationId: s, startAt: t });
    expect(mine.status).toBe(201);
    expect((await f.post(`/quotes/${mine.json.quoteId}/hold`)).status).toBe(200);
    const other = await f.createCustomer('Other Omar');
    const blocked = await f.quote({ stationId: s, startAt: t, customerId: other });
    expect(blocked.status).toBe(409);
    expect(blocked.json.details.reason).toBe('checkout_hold');
    expect((await checkoutItems()).some((i) => i.quoteId === mine.json.quoteId)).toBe(true);
    try {
      clock.freeze(plus(new Date(), 6));
      expect((await checkoutItems()).some((i) => i.quoteId === mine.json.quoteId)).toBe(true); // still held after 6 minutes
      clock.freeze(plus(new Date(), 8));
      expect((await checkoutItems()).some((i) => i.quoteId === mine.json.quoteId)).toBe(false);
      const freed = await f.quote({ stationId: s, startAt: t, customerId: other });
      expect(freed.status, JSON.stringify(freed.json)).toBe(201);
      const booked = await f.book(freed.json.quoteId, freed.json.total.amountMinor, 'cash');
      expect(booked.status, JSON.stringify(booked.json)).toBe(201);
      // the first customer's quote has expired for good
      const late = await f.book(mine.json.quoteId, mine.json.total.amountMinor, 'cash');
      expect(late.status).toBe(400);
      expect(late.json.fieldErrors[0].code).toBe('quote_expired');
    } finally {
      clock.freeze(null);
    }
  });

  it('an admin from another venue cannot see this venue\'s checkout holds', async () => {
    const s = await f.createStation('CHK3');
    const quote = await f.quote({ stationId: s, startAt: slot(62) });
    expect(quote.status).toBe(201);
    const other = await createFixture(h, 'holds-other', { stations: 1 });
    expect((await other.get('/holds?kind=checkout')).json.items).toEqual([]);
  });
});
