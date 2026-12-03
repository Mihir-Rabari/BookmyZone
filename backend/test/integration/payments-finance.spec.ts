import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { ClockService } from '../../src/common/clock';
import { localParts } from '../../src/common/time';
import { PaymentsService } from '../../src/modules/payments/payments.service';
import { MockPaymentProvider, PAYMENT_PROVIDER } from '../../src/modules/payments/provider';
import { ADMIN, createFixture, idem, login, slot, type Fixture } from '../helpers/fixture';
import { seedTenant, startHarness, type TestHarness } from '../helpers/test-app';

describe('payments, webhooks, reconciliation, refunds and finance over HTTP (real PostgreSQL, mock gateway)', () => {
  let h: TestHarness;
  let f: Fixture;
  let pool: Pool;
  let clock: ClockService;
  let gw: MockPaymentProvider;
  let hours = 10;
  const nextSlot = () => slot(hours++);

  beforeAll(async () => {
    h = await startHarness();
    f = await createFixture(h, 'pay', { stations: 4 });
    pool = new Pool({ connectionString: h.databaseUrl, max: 3 });
    clock = h.app.get(ClockService);
    gw = h.app.get(PAYMENT_PROVIDER) as MockPaymentProvider;
  });
  afterAll(async () => {
    clock.freeze(null);
    await pool?.end();
    await h?.close();
  });

  /** A pending-payment (gateway) booking plus its payment order. */
  const pendingBooking = async (stationId = f.stationIds[0]!, startAt = nextSlot(), method: 'razorpay' | 'upi' = 'razorpay') => {
    const r = await f.bookAt({ stationId, startAt, method });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    expect(r.json.booking.state).toBe('pending_payment');
    const order = await f.post('/payments/orders', { bookingId: r.json.booking.id }, f.admin, idem());
    expect(order.status, JSON.stringify(order.json)).toBe(201);
    return { booking: r.json.booking, order: order.json };
  };
  const stateOf = async (id: string) => (await f.get(`/bookings/${id}`)).json.state as string;
  const paymentRows = async (bookingId: string) => (await pool.query(`select * from payments where booking_id = $1`, [bookingId])).rows;

  const webhook = async (payload: unknown, o: { eventId?: string | null; signature?: string | null; raw?: string } = {}) => {
    const raw = o.raw ?? JSON.stringify(payload);
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (o.signature !== null) headers['x-razorpay-signature'] = o.signature ?? gw.signWebhook(raw);
    if (o.eventId !== null) headers['x-razorpay-event-id'] = o.eventId ?? `evt_${randomUUID()}`;
    const res = await fetch(`${h.url}/api/v1/webhooks/razorpay`, { method: 'POST', headers, body: raw });
    const text = await res.text();
    return { status: res.status, json: text ? JSON.parse(text) : undefined };
  };
  const capturedEvent = (p: { providerPaymentId: string; providerOrderId: string; amountMinor: number; currency?: string; status?: string }) => ({
    event: 'payment.captured', payload: { payment: { entity: { id: p.providerPaymentId, order_id: p.providerOrderId, amount: p.amountMinor, currency: p.currency ?? 'INR', status: p.status ?? 'captured', method: 'upi' } } },
  });

  describe('orders and signature verification', () => {
    it('builds the order from the authoritative quote and reuses an open order', async () => {
      const { booking, order } = await pendingBooking();
      expect(order).toMatchObject({ bookingId: booking.id, amount: { amountMinor: booking.total.amountMinor, currency: 'INR' }, state: 'pending', provider: 'mock' });
      expect(order.providerOrderId).toMatch(/^order_mock_/);
      const again = await f.post('/payments/orders', { bookingId: booking.id }, f.admin, idem());
      expect(again.json.id).toBe(order.id); // no second gateway order
      expect((await f.post('/payments/orders', { bookingId: booking.id, amountMinor: '1' }, f.admin, idem())).status).toBe(400); // clients cannot choose the amount
      expect((await f.post('/payments/orders', { bookingId: booking.id, membershipId: randomUUID() }, f.admin, idem())).status).toBe(400);
      expect((await f.post('/payments/orders', {}, f.admin, idem())).status).toBe(400);
      const cash = await f.bookAt({ stationId: f.stationIds[1]!, startAt: nextSlot() });
      const paid = await f.post('/payments/orders', { bookingId: cash.json.booking.id }, f.admin, idem());
      expect(paid.status).toBe(409);
      expect(paid.json.code).toBe('PAYMENT_STATE_CONFLICT');
      // another venue of the same organization cannot see or pay this booking
      const foreign = await f.admin.post(`${ADMIN}/venues/${f.tenant.venue2.id}/payments/orders`, { bookingId: booking.id }, idem());
      expect(foreign.status).toBe(404);
    });

    it('verifies the signature, ownership and amount before capturing; replays and duplicates change nothing', async () => {
      const { booking, order } = await pendingBooking();
      const pay = gw.simulatePayment(order.providerOrderId);
      const body = { providerOrderId: order.providerOrderId, providerPaymentId: pay.providerPaymentId, signature: pay.signature };
      const badSig = await f.post(`/payments/${order.id}/verify`, { ...body, signature: '0'.repeat(64) }, f.admin, idem());
      expect(badSig.status).toBe(400);
      expect(badSig.json.fieldErrors[0]).toMatchObject({ path: 'signature', code: 'invalid_signature' });
      const wrongOrder = await f.post(`/payments/${order.id}/verify`, { ...body, providerOrderId: 'order_mock_other' }, f.admin, idem());
      expect(wrongOrder.status).toBe(400);
      expect(wrongOrder.json.fieldErrors[0].code).toBe('ownership');
      expect(await stateOf(booking.id)).toBe('pending_payment');
      const key = idem();
      const ok = await f.post(`/payments/${order.id}/verify`, body, f.venueAdmin, key); // a venue admin may record payments
      expect(ok.status, JSON.stringify(ok.json)).toBe(200);
      expect(ok.json).toMatchObject({ applied: true, payment: { state: 'captured', bookingId: booking.id, method: 'upi', amount: { amountMinor: booking.total.amountMinor } }, order: { state: 'captured' } });
      expect(await stateOf(booking.id)).toBe('confirmed');
      expect((await pool.query(`select state from booking_holds where booking_id = $1`, [booking.id])).rows[0].state).toBe('converted');
      const replay = await f.post(`/payments/${order.id}/verify`, body, f.venueAdmin, key);
      expect(replay.headers.get('idempotency-replayed')).toBe('true');
      const another = await f.post(`/payments/${order.id}/verify`, body, f.admin, idem());
      expect(another.status).toBe(200);
      expect(another.json.applied).toBe(false);
      expect(await paymentRows(booking.id)).toHaveLength(1);
    });

    it('rejects a gateway payment whose amount differs from the order (under and over payment) without capturing', async () => {
      const { booking, order } = await pendingBooking();
      const total = Number(booking.total.amountMinor);
      for (const amountMinor of [total - 1, total + 1]) {
        const pay = gw.simulatePayment(order.providerOrderId, { amountMinor });
        const r = await f.post(`/payments/${order.id}/verify`, { providerOrderId: order.providerOrderId, providerPaymentId: pay.providerPaymentId, signature: pay.signature }, f.admin, idem());
        expect(r.status).toBe(409);
        expect(r.json.code).toBe('PAYMENT_STATE_CONFLICT');
      }
      const failed = gw.simulatePayment(order.providerOrderId, { status: 'failed' });
      expect((await f.post(`/payments/${order.id}/verify`, { providerOrderId: order.providerOrderId, providerPaymentId: failed.providerPaymentId, signature: failed.signature }, f.admin, idem())).status).toBe(409);
      expect(await paymentRows(booking.id)).toHaveLength(0);
      expect(await stateOf(booking.id)).toBe('pending_payment');
    });
  });

  describe('capture lock order', () => {
    it('[R2-review] verify takes the booking lock before the order row, so a writer holding the booking can still update the order', async () => {
      const { booking, order } = await pendingBooking();
      const pay = gw.simulatePayment(order.providerOrderId);
      const client = await pool.connect();
      try {
        await client.query('begin');
        await client.query(`set local lock_timeout = '3s'`);
        await client.query(`select 1 from bookings where id = $1 for no key update`, [booking.id]);
        const verify = f.post(`/payments/${order.id}/verify`, { providerOrderId: order.providerOrderId, providerPaymentId: pay.providerPaymentId, signature: pay.signature }, f.admin, idem());
        await new Promise((r) => setTimeout(r, 500)); // verify is now waiting on the booking lock
        await client.query(`update payment_orders set updated_at = updated_at where id = $1`, [order.id]); // would block (and time out) if verify held the order row
        await client.query('commit');
        const r = await verify;
        expect(r.status, JSON.stringify(r.json)).toBe(200);
      } finally {
        await client.query('rollback').catch(() => undefined);
        client.release();
      }
    });
  });

  describe('signed webhook', () => {
    it('refuses unsigned, wrongly signed and tampered bodies and requires an event id', async () => {
      const { order } = await pendingBooking();
      const pay = gw.simulatePayment(order.providerOrderId);
      const ev = capturedEvent({ providerPaymentId: pay.providerPaymentId, providerOrderId: order.providerOrderId, amountMinor: pay.amountMinor });
      expect((await webhook(ev, { signature: null })).status).toBe(403);
      expect((await webhook(ev, { signature: 'f'.repeat(64) })).status).toBe(403);
      const raw = JSON.stringify(ev);
      expect((await webhook(ev, { raw: raw.replace('captured', 'captureD'), signature: gw.signWebhook(raw) })).status).toBe(403);
      const noId = await webhook(ev, { eventId: null });
      expect(noId.status).toBe(400);
      expect((await pool.query(`select count(*)::int n from webhook_events`)).rows[0].n).toBe(0); // unauthenticated input leaves no trace
    });

    it('captures once; duplicate and re-sent deliveries have no second effect', async () => {
      const { booking, order } = await pendingBooking();
      const pay = gw.simulatePayment(order.providerOrderId);
      const ev = capturedEvent({ providerPaymentId: pay.providerPaymentId, providerOrderId: order.providerOrderId, amountMinor: pay.amountMinor });
      const eventId = `evt_${randomUUID()}`;
      const first = await webhook(ev, { eventId });
      expect(first).toMatchObject({ status: 200, json: { status: 'processed' } });
      expect(await stateOf(booking.id)).toBe('confirmed');
      expect((await webhook(ev, { eventId })).json).toEqual({ status: 'duplicate' });
      expect((await webhook(ev)).json).toEqual({ status: 'processed' }); // gateway re-sent under a new event id: still one payment
      expect(await paymentRows(booking.id)).toHaveLength(1);
      const events = await pool.query(`select processing_status from webhook_events where event_id = $1`, [eventId]);
      expect(events.rows).toEqual([{ processing_status: 'processed' }]);
      const audit = await pool.query(`select count(*)::int n from audit_events where action = 'payment.captured' and entity_id = $1`, [(await paymentRows(booking.id))[0].id]);
      expect(audit.rows[0].n).toBe(1);
    });

    it('rejects mismatched amount, currency or order, records attention, and ignores unknown orders and event types', async () => {
      const { booking, order } = await pendingBooking();
      const total = Number(booking.total.amountMinor);
      const pay = gw.simulatePayment(order.providerOrderId, { amountMinor: total + 100 });
      const wrongAmount = await webhook(capturedEvent({ providerPaymentId: pay.providerPaymentId, providerOrderId: order.providerOrderId, amountMinor: total + 100 }));
      expect(wrongAmount.json).toEqual({ status: 'rejected_mismatch' });
      const wrongCurrency = await webhook(capturedEvent({ providerPaymentId: 'pay_x1', providerOrderId: order.providerOrderId, amountMinor: total, currency: 'USD' }));
      expect(wrongCurrency.json).toEqual({ status: 'rejected_mismatch' });
      const notCaptured = await webhook(capturedEvent({ providerPaymentId: 'pay_x2', providerOrderId: order.providerOrderId, amountMinor: total, status: 'authorized' }));
      expect(notCaptured.json).toEqual({ status: 'rejected_mismatch' });
      expect(await paymentRows(booking.id)).toHaveLength(0);
      expect(await stateOf(booking.id)).toBe('pending_payment');
      const cases = await f.get('/attention?kind=payment_mismatch');
      expect(cases.json.items.filter((c: any) => c.bookingId === booking.id).length).toBeGreaterThanOrEqual(1);
      expect((await webhook(capturedEvent({ providerPaymentId: 'pay_ghost', providerOrderId: 'order_ghost', amountMinor: 1 }))).json).toEqual({ status: 'unknown_order' });
      expect((await webhook({ event: 'payment.failed', payload: {} })).json).toEqual({ status: 'ignored' });
    });

    it('a provider payment id already owned by another order is rejected with 200 and one attention case', async () => {
      const a = await pendingBooking();
      const payA = gw.simulatePayment(a.order.providerOrderId);
      expect((await webhook(capturedEvent({ providerPaymentId: payA.providerPaymentId, providerOrderId: a.order.providerOrderId, amountMinor: payA.amountMinor }))).json).toEqual({ status: 'processed' });
      const b = await pendingBooking();
      const replay = capturedEvent({ providerPaymentId: payA.providerPaymentId, providerOrderId: b.order.providerOrderId, amountMinor: Number(b.booking.total.amountMinor) });
      expect(await webhook(replay)).toMatchObject({ status: 200, json: { status: 'rejected_mismatch' } });
      expect((await webhook(replay)).status).toBe(200);
      expect(await paymentRows(b.booking.id)).toHaveLength(0);
      expect(await stateOf(b.booking.id)).toBe('pending_payment');
      const cases = await pool.query(`select reason from attention_cases where booking_id = $1 and dedupe_key = $2`, [b.booking.id, `payment_mismatch:${payA.providerPaymentId}`]);
      expect(cases.rows).toHaveLength(1);
      expect(cases.rows[0].reason).toMatch(/another order/);
    });

    it('a capture that arrives after the hold expired is recorded for reconciliation, never silently confirmed', async () => {
      const { booking, order } = await pendingBooking();
      const pay = gw.simulatePayment(order.providerOrderId);
      clock.freeze(new Date(Date.now() + 11 * 60_000)); // hold is 10 minutes
      const r = await webhook(capturedEvent({ providerPaymentId: pay.providerPaymentId, providerOrderId: order.providerOrderId, amountMinor: pay.amountMinor }));
      clock.freeze(null);
      expect(r.json).toEqual({ status: 'processed' });
      const rows = await paymentRows(booking.id);
      expect(rows).toHaveLength(1);
      expect(rows[0].state).toBe('captured');
      expect(await stateOf(booking.id)).not.toBe('confirmed');
      const cases = (await f.get('/attention?kind=payment_mismatch')).json.items.filter((c: any) => c.bookingId === booking.id);
      expect(cases).toHaveLength(1);
      expect(cases[0].reason).toMatch(/HOLD_EXPIRED/);
      // the money can be refunded explicitly
      const refund = await f.post(`/payments/${rows[0].id}/refunds`, { amountMinor: String(rows[0].amount_minor), reason: 'late capture', expectedVersion: Number(rows[0].version) }, f.admin, idem());
      expect(refund.status, JSON.stringify(refund.json)).toBe(201);
    });

    it('refund callbacks move a processing refund to its final state exactly once', async () => {
      const cash = await f.bookAt({ stationId: f.stationIds[2]!, startAt: nextSlot() });
      const p = (await paymentRows(cash.json.booking.id))[0];
      const refund = await f.post(`/payments/${p.id}/refunds`, { amountMinor: '1000', reason: 'x', expectedVersion: Number(p.version) }, f.admin, idem());
      await pool.query(`update refunds set state = 'processing', provider_refund_id = 'rfnd_cb_1' where id = $1`, [refund.json.id]);
      const ev = { event: 'refund.processed', payload: { refund: { entity: { id: 'rfnd_cb_1', payment_id: 'pay_x', status: 'processed' } } } };
      expect((await webhook(ev)).json).toEqual({ status: 'processed' });
      expect((await pool.query(`select state from refunds where id = $1`, [refund.json.id])).rows[0].state).toBe('processed');
      const failedLate = { event: 'refund.failed', payload: { refund: { entity: { id: 'rfnd_cb_1', payment_id: 'pay_x', status: 'failed' } } } };
      await webhook(failedLate);
      expect((await pool.query(`select state from refunds where id = $1`, [refund.json.id])).rows[0].state).toBe('processed'); // a final state is never regressed
    });
  });

  describe('failed refunds are surfaced to staff', () => {
    const refundFailedCases = async (paymentId: string) => (await pool.query(`select * from attention_cases where payment_id = $1 and dedupe_key like 'refund_failed:%' and state = 'open'`, [paymentId])).rows;

    it('a refund the gateway reports as failed during cancellation is reported as failed and opens an attention case', async () => {
      const { booking, order } = await pendingBooking();
      const pay = gw.simulatePayment(order.providerOrderId);
      expect((await f.post(`/payments/${order.id}/verify`, { providerOrderId: order.providerOrderId, providerPaymentId: pay.providerPaymentId, signature: pay.signature }, f.admin, idem())).status).toBe(200);
      const fresh = (await f.get(`/bookings/${booking.id}`)).json;
      const prev = await f.post(`/bookings/${booking.id}/cancel-preview`, { reason: 'plans' });
      gw.refundState = 'failed';
      const c = await f.post(`/bookings/${booking.id}/cancel`, { expectedVersion: fresh.version, previewId: prev.json.previewId, reason: 'plans' }, f.admin, idem());
      gw.refundState = 'processed';
      expect(c.status, JSON.stringify(c.json)).toBe(200);
      expect(c.json.refund.state).toBe('failed');
      expect(c.json.refund.refundedMinor).toBe('0'); // a failed refund is not money returned
      const p = (await paymentRows(booking.id))[0];
      expect(await refundFailedCases(p.id)).toHaveLength(1);
      // the money is refundable again through the normal refund endpoint
      const retry = await f.post(`/payments/${p.id}/refunds`, { amountMinor: String(c.json.refund.requiredMinor), reason: 'retry', expectedVersion: Number((await paymentRows(booking.id))[0].version) }, f.admin, idem());
      expect(retry.status, JSON.stringify(retry.json)).toBe(201);
    });

    it('a refund.failed callback opens an attention case once', async () => {
      const cash = await f.bookAt({ stationId: f.stationIds[2]!, startAt: nextSlot() });
      const p = (await paymentRows(cash.json.booking.id))[0];
      const refund = await f.post(`/payments/${p.id}/refunds`, { amountMinor: '1000', reason: 'x', expectedVersion: Number(p.version) }, f.admin, idem());
      await pool.query(`update refunds set state = 'processing', provider_refund_id = 'rfnd_cb_fail' where id = $1`, [refund.json.id]);
      const ev = { event: 'refund.failed', payload: { refund: { entity: { id: 'rfnd_cb_fail', payment_id: 'pay_x', status: 'failed' } } } };
      expect((await webhook(ev)).json).toEqual({ status: 'processed' });
      expect((await webhook(ev)).json).toEqual({ status: 'processed' });
      expect((await pool.query(`select state from refunds where id = $1`, [refund.json.id])).rows[0].state).toBe('failed');
      expect(await refundFailedCases(p.id)).toHaveLength(1);
    });
  });

  describe('reconciliation', () => {
    it('settles an order whose callback never arrived, and running it again changes nothing', async () => {
      const { booking, order } = await pendingBooking();
      const pay = gw.simulatePayment(order.providerOrderId);
      const svc = h.app.get(PaymentsService);
      const r1 = await svc.reconcile({ olderThanMs: 0 });
      expect(r1.captured).toBeGreaterThanOrEqual(1);
      expect(await stateOf(booking.id)).toBe('confirmed');
      const rows = await paymentRows(booking.id);
      expect(rows).toHaveLength(1);
      expect(rows[0].provider_payment_id).toBe(pay.providerPaymentId);
      const r2 = await svc.reconcile({ olderThanMs: 0 });
      expect(r2.captured).toBe(0);
      expect(await paymentRows(booking.id)).toHaveLength(1);
    });

    it('reports a mismatching gateway payment instead of capturing it', async () => {
      const { booking, order } = await pendingBooking();
      gw.simulatePayment(order.providerOrderId, { amountMinor: 1 });
      const r = await h.app.get(PaymentsService).reconcile({ olderThanMs: 0 });
      expect(r.mismatched).toBeGreaterThanOrEqual(1);
      expect(await paymentRows(booking.id)).toHaveLength(0);
    });
  });

  describe('refunds', () => {
    it('caps refunds at the captured amount, needs permission, reason and the current version, and is idempotent', async () => {
      const cash = await f.bookAt({ stationId: f.stationIds[3]!, startAt: nextSlot() });
      const p = (await paymentRows(cash.json.booking.id))[0];
      expect(Number(p.amount_minor)).toBe(15000);
      const url = `/payments/${p.id}/refunds`;
      expect((await f.post(url, { amountMinor: '100', expectedVersion: 1 }, f.admin, idem())).status).toBe(400); // reason is mandatory
      expect((await f.post(url, { amountMinor: '0', reason: 'x', expectedVersion: 1 }, f.admin, idem())).status).toBe(400);
      const key = idem();
      const a = await f.post(url, { amountMinor: '5000', reason: 'goodwill', expectedVersion: 1 }, f.admin, key);
      expect(a.status, JSON.stringify(a.json)).toBe(201);
      expect(a.json).toMatchObject({ state: 'processed', amount: { amountMinor: '5000' }, paymentVersion: 2 });
      expect((await f.post(url, { amountMinor: '5000', reason: 'goodwill', expectedVersion: 1 }, f.admin, key)).json.id).toBe(a.json.id); // replay
      const stale = await f.post(url, { amountMinor: '100', reason: 'x', expectedVersion: 1 }, f.admin, idem());
      expect(stale.status).toBe(409);
      expect(stale.json.code).toBe('VERSION_CONFLICT');
      const over = await f.post(url, { amountMinor: '10001', reason: 'x', expectedVersion: 2 }, f.admin, idem());
      expect(over.status).toBe(422);
      expect(over.json).toMatchObject({ code: 'REFUND_LIMIT', details: { refundableMinor: '10000' } });
      expect((await f.post(url, { amountMinor: '10000', reason: 'rest', expectedVersion: 2 }, f.admin, idem())).status).toBe(201);
      expect((await f.post(url, { amountMinor: '1', reason: 'x', expectedVersion: 3 }, f.admin, idem())).json.code).toBe('REFUND_LIMIT');
      expect((await f.get('/refunds')).json.items.filter((r: any) => r.paymentId === p.id)).toHaveLength(2);
      const audit = await pool.query(`select count(*)::int n from audit_events where action = 'refund.created' and reason is not null`);
      expect(audit.rows[0].n).toBeGreaterThanOrEqual(2);
    });

    it('[U-11] a refund override is an admin-only, reasoned and audited action; an admin of another venue cannot reach the payment', async () => {
      const cash = await f.bookAt({ stationId: f.stationIds[3]!, startAt: nextSlot() });
      const p = (await paymentRows(cash.json.booking.id))[0];
      const url = `/payments/${p.id}/refunds`;
      expect((await f.post(url, { amountMinor: '100', reason: '   ', expectedVersion: 1 }, f.admin, idem())).status).toBe(400); // a blank reason is no reason
      const outsider = await seedTenant(h, 'refund-out', [{ role: 'org_admin', scope: 'org' }, { role: 'venue_admin', scope: 'venue2' }]);
      const oc = await login(h, outsider.users[1]!.email);
      expect((await oc.post(`/api/v1/admin/venues/${f.v}${url}`, { amountMinor: '100', reason: 'x', expectedVersion: 1 }, idem())).status).toBe(404);
      expect((await pool.query(`select count(*)::int n from refunds where payment_id = $1`, [p.id])).rows[0].n).toBe(0);
      const ok = await f.post(url, { amountMinor: '100', reason: 'Customer overcharged at the desk', expectedVersion: 1 }, f.venueAdmin, idem());
      expect(ok.status, JSON.stringify(ok.json)).toBe(201);
      const [a] = (await pool.query(`select actor_user_id, reason, after_redacted from audit_events where action = 'refund.created' and entity_id = $1`, [ok.json.id])).rows;
      expect(a).toMatchObject({ actor_user_id: f.tenant.users[1]!.userId, reason: 'Customer overcharged at the desk' });
      expect(a.after_redacted).toMatchObject({ paymentId: p.id, amountMinor: 100, source: 'admin_override' });
    });

    it('a gateway outage leaves a requested refund backed by an intent; a retry or reconciliation completes it exactly once', async () => {
      const { booking, order } = await pendingBooking();
      const pay = gw.simulatePayment(order.providerOrderId);
      await f.post(`/payments/${order.id}/verify`, { providerOrderId: order.providerOrderId, providerPaymentId: pay.providerPaymentId, signature: pay.signature }, f.admin, idem());
      const p = (await paymentRows(booking.id))[0];
      const key = idem();
      gw.failRefunds = true;
      const down = await f.post(`/payments/${p.id}/refunds`, { amountMinor: '1000', reason: 'x', expectedVersion: Number(p.version) }, f.admin, key);
      gw.failRefunds = false;
      expect(down.status, JSON.stringify(down.json)).toBe(201);
      expect(down.json).toMatchObject({ state: 'requested', providerRefundId: null });
      expect((await pool.query(`select state from payment_intents where refund_id = $1`, [down.json.id])).rows[0].state).toBe('unknown');
      const retry = await f.post(`/payments/${p.id}/refunds`, { amountMinor: '1000', reason: 'x', expectedVersion: Number(p.version) }, f.admin, key);
      expect(retry.status, JSON.stringify(retry.json)).toBe(201);
      expect(retry.json).toMatchObject({ id: down.json.id, state: 'processed' });
      expect(retry.json.providerRefundId).toMatch(/^rfnd_mock_/);
      expect((await pool.query(`select count(*)::int n from refunds where payment_id = $1`, [p.id])).rows[0].n).toBe(1);
    });

    it('cancellation applies the fixed fee policy and refunds the rest through the gateway', async () => {
      const pol = await f.post('/policies/versions', { expectedVersion: 0, payload: { kind: 'cancellation', mode: 'fixed', fixedMinor: '1000' } }, f.admin, idem());
      expect(pol.status, JSON.stringify(pol.json)).toBe(201);
      const { booking, order } = await pendingBooking();
      const pay = gw.simulatePayment(order.providerOrderId);
      expect((await f.post(`/payments/${order.id}/verify`, { providerOrderId: order.providerOrderId, providerPaymentId: pay.providerPaymentId, signature: pay.signature }, f.admin, idem())).status).toBe(200);
      const fresh = (await f.get(`/bookings/${booking.id}`)).json;
      const prev = await f.post(`/bookings/${booking.id}/cancel-preview`, { reason: 'plans' });
      expect(prev.json).toMatchObject({ captured: { amountMinor: '15000' }, fee: { amountMinor: '1000' }, refund: { amountMinor: '14000' } });
      const c = await f.post(`/bookings/${booking.id}/cancel`, { expectedVersion: fresh.version, previewId: prev.json.previewId, reason: 'plans' }, f.admin, idem());
      expect(c.status, JSON.stringify(c.json)).toBe(200);
      expect(c.json.refund).toMatchObject({ requiredMinor: '14000', feeMinor: '1000', state: 'processed' });
      expect(c.json.refund.refunds[0]).toMatchObject({ amount: { amountMinor: '14000' }, feeSnapshot: { feeMinor: 1000, capturedMinor: 15000 } });
      expect(c.json.refund.refunds[0].providerRefundId).toMatch(/^rfnd_mock_/);
      // reserved allocation is free again
      expect((await f.bookAt({ stationId: f.stationIds[0]!, startAt: new Date(booking.current.startAt) })).status).toBe(201);
    });
  });

  describe('paid memberships through the gateway', () => {
    it('stays pending (no benefits) until the gateway capture activates it', async () => {
      const plan = await f.post('/membership-plans', { name: 'Gold', priceMinor: '30000', validityDays: 30, rules: [{ ruleKind: 'discount', effect: { type: 'percent', basisPoints: 2000 } }] });
      expect(plan.status, JSON.stringify(plan.json)).toBe(201);
      const c = await f.createCustomer('Goldie');
      const m = await f.post(`/customers/${c}/memberships`, { planVersionId: plan.json.planVersionId, startAt: new Date().toISOString(), paymentMethod: 'razorpay' }, f.admin, idem());
      expect(m.status, JSON.stringify(m.json)).toBe(201);
      expect(m.json.state).toBe('pending_payment');
      const t = nextSlot();
      expect((await f.quote({ stationId: f.stationIds[0]!, startAt: t, customerId: c })).json.total.amountMinor).toBe('15000'); // no benefit before payment
      const order = await f.post('/payments/orders', { membershipId: m.json.id }, f.admin, idem());
      expect(order.status, JSON.stringify(order.json)).toBe(201);
      expect(order.json.amount.amountMinor).toBe('30000');
      const pay = gw.simulatePayment(order.json.providerOrderId);
      const ev = await webhook(capturedEvent({ providerPaymentId: pay.providerPaymentId, providerOrderId: order.json.providerOrderId, amountMinor: 30000 }));
      expect(ev.json).toEqual({ status: 'processed' });
      expect((await f.get(`/customers/${c}/memberships`)).json.items.find((x: any) => x.id === m.json.id).state).toBe('active');
      expect((await f.quote({ stationId: f.stationIds[0]!, startAt: t, customerId: c })).json.total.amountMinor).toBe('12000'); // 20% off
      const payRow = (await f.get('/payments')).json.items.find((x: any) => x.membershipId === m.json.id);
      expect(payRow).toMatchObject({ state: 'captured', amount: { amountMinor: '30000' } });
    });
  });

  describe('expenses and daily closing', () => {
    const today = () => localParts(new Date(), 'Asia/Kolkata').date;
    const money = (n: string) => ({ amountMinor: n, currency: 'INR' });

    it('records expenses with optimistic concurrency, validation and role checks', async () => {
      const e = await f.post('/expenses', { category: 'Snacks', businessDate: today(), amount: money('2000'), method: 'cash', receiptRef: 'R-1' });
      expect(e.status, JSON.stringify(e.json)).toBe(201);
      expect(e.json).toMatchObject({ category: 'Snacks', amount: { amountMinor: '2000', currency: 'INR' }, method: 'cash', version: 1 });
      expect((await f.post('/expenses', { category: 'x', businessDate: today(), amount: { amountMinor: '5', currency: 'USD' }, method: 'cash' })).status).toBe(400);
      expect((await f.post('/expenses', { category: 'x', businessDate: '2030-02-30', amount: money('5'), method: 'cash' })).status).toBe(400);
      expect((await f.post('/expenses', { category: 'x', businessDate: today(), amount: money('-5'), method: 'cash' })).status).toBe(400);
      const upd = await f.patch(`/expenses/${e.json.id}`, { expectedVersion: 1, amount: money('2500') });
      expect(upd.status).toBe(200);
      expect(upd.json).toMatchObject({ amount: { amountMinor: '2500' }, version: 2 });
      expect((await f.patch(`/expenses/${e.json.id}`, { expectedVersion: 1, category: 'x' })).status).toBe(409);
      expect((await f.get(`/expenses/${e.json.id}`)).json.version).toBe(2);
      expect((await f.get('/expenses?q=snack')).json.items).toHaveLength(1);
    });

    it('computes expected cash from captured cash, cash refunds and cash expenses, and closes append-only revisions', async () => {
      const date = today();
      const sql = async (q: string) => Number((await pool.query(q, [date])).rows[0].n);
      const cashIn = await sql(`select coalesce(sum(amount_minor),0)::bigint n from payments where method='cash' and state='captured' and (captured_at at time zone 'Asia/Kolkata')::date = $1::date`);
      const cashRefunds = await sql(`select coalesce(sum(r.amount_minor),0)::bigint n from refunds r join payments p on p.id = r.payment_id where p.method='cash' and r.state <> 'failed' and (r.created_at at time zone 'Asia/Kolkata')::date = $1::date`);
      const cashExp = await sql(`select coalesce(sum(amount_minor),0)::bigint n from expenses where method='cash' and business_date = $1::date`);
      expect(cashIn).toBeGreaterThan(0);
      expect(cashRefunds).toBeGreaterThan(0);
      const expected = cashIn - cashRefunds - cashExp;

      const prev = await f.get(`/daily-closing/${date}/preview`);
      expect(prev.status, JSON.stringify(prev.json)).toBe(200);
      expect(prev.json.expectedCashSignedMinor).toBe(String(expected));
      expect(prev.json).toMatchObject({ businessDate: date, nextRevision: 1, latestRevision: 0 });
      expect(prev.json.components.cashCaptured.amountMinor).toBe(String(cashIn));
      expect((await f.get('/daily-closing/2999-01-01/preview')).status).toBe(400);
      expect((await f.get('/daily-closing/not-a-date/preview')).status).toBe(400);

      const actual = expected - 300; // 3.00 short
      const close = await f.post(`/daily-closing/${date}`, { actualCash: money(String(actual)), expectedVersion: 1 }, f.admin, idem());
      expect(close.status, JSON.stringify(close.json)).toBe(201);
      expect(close.json).toMatchObject({ revision: 1, expectedCashSignedMinor: String(expected), differenceSignedMinor: '-300' });
      const racer = await f.post(`/daily-closing/${date}`, { actualCash: money(String(actual)), expectedVersion: 1 }, f.admin, idem());
      expect(racer.status).toBe(409);
      expect(racer.json.code).toBe('VERSION_CONFLICT');
      const noReason = await f.post(`/daily-closing/${date}`, { actualCash: money(String(expected)), expectedVersion: 2 }, f.admin, idem());
      expect(noReason.status).toBe(400);
      const rev = await f.post(`/daily-closing/${date}`, { actualCash: money(String(expected)), expectedVersion: 2, reason: 'recount' }, f.admin, idem());
      expect(rev.status, JSON.stringify(rev.json)).toBe(201);
      expect(rev.json).toMatchObject({ revision: 2, differenceSignedMinor: '0' });
      expect((await f.get(`/daily-closing/${date}/preview`)).json).toMatchObject({ latestRevision: 2, nextRevision: 3 });
      expect((await pool.query(`select count(*)::int n from daily_closings where business_date = $1`, [date])).rows[0].n).toBe(2);
      await expect(pool.query(`update daily_closings set actual_cash_minor = 0`)).rejects.toThrow(/append-only/);
      await expect(pool.query(`delete from daily_closings`)).rejects.toThrow(/append-only/);
    });
  });
});
