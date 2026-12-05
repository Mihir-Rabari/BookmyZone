import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { eq } from 'drizzle-orm';
import { payments } from '../../src/db/schema';
import { TxService } from '../../src/common/db/tx';
import { PaymentIntentsService } from '../../src/modules/payments/payment-intents.service';
import { PaymentsCoreService } from '../../src/modules/payments/payments-core.service';
import { PaymentsService } from '../../src/modules/payments/payments.service';
import { MockPaymentProvider, PAYMENT_PROVIDER } from '../../src/modules/payments/provider';
import { idem, slot, createFixture, type Fixture } from '../helpers/fixture';
import { startHarness, type TestHarness } from '../helpers/test-app';

/** B-016: gateway side effects go through a committed payment intent, run outside any transaction, and are reconciled. */
describe('payment intents: gateway I/O outside transactions, idempotency, crash and race recovery (real PostgreSQL, mock gateway)', () => {
  let h: TestHarness;
  let f: Fixture;
  let pool: Pool;
  let gw: MockPaymentProvider;
  let hours = 10;

  beforeAll(async () => {
    h = await startHarness();
    f = await createFixture(h, 'intent', { stations: 4 });
    pool = new Pool({ connectionString: h.databaseUrl, max: 3 });
    gw = h.app.get(PAYMENT_PROVIDER) as MockPaymentProvider;
  });
  afterAll(async () => {
    await pool?.end();
    await h?.close();
  });

  const pendingBooking = async () => {
    const r = await f.bookAt({ stationId: f.stationIds[0]!, startAt: slot(hours++), method: 'razorpay' });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    return r.json.booking;
  };
  const orderFor = async (bookingId: string) => {
    const o = await f.post('/payments/orders', { bookingId }, f.admin, idem());
    expect(o.status, JSON.stringify(o.json)).toBe(201);
    return o.json;
  };
  /** A captured gateway payment (through the real verify endpoint). */
  const capturedPayment = async () => {
    const booking = await pendingBooking();
    const order = await orderFor(booking.id);
    const pay = gw.simulatePayment(order.providerOrderId);
    const v = await f.post(`/payments/${order.id}/verify`, { providerOrderId: order.providerOrderId, providerPaymentId: pay.providerPaymentId, signature: pay.signature }, f.admin, idem());
    expect(v.status, JSON.stringify(v.json)).toBe(200);
    const p = (await pool.query(`select * from payments where booking_id = $1`, [booking.id])).rows[0];
    return { booking, order, payment: p as { id: string; version: string; amount_minor: string; provider_payment_id: string } };
  };
  const refundBody = (p: { version: string }, amountMinor: string) => ({ amountMinor, reason: 'test', expectedVersion: Number(p.version) });
  const intentOf = async (refundId: string) => (await pool.query(`select * from payment_intents where refund_id = $1`, [refundId])).rows[0];
  const intents = () => h.app.get(PaymentIntentsService);

  /** Phase 1 only, exactly what a request does before it dies: the refund and its intent are committed, the gateway is never called. */
  const phase1Refund = async (paymentId: string, amountMinor: number) => {
    const core = h.app.get(PaymentsCoreService);
    const venue = { id: f.v, orgId: f.tenant.org.id, timezone: 'Asia/Kolkata', currency: 'INR' };
    return h.app.get(TxService).run(async (tx) => {
      const [p] = await tx.select().from(payments).where(eq(payments.id, paymentId)).limit(1).for('no key update');
      return core.refundLocked(tx, venue, f.tenant.users[0]!.userId, p!, amountMinor, 'crash test', `crash:${randomUUID()}`);
    });
  };

  describe('orders', () => {
    it('commits an order and its intent first; concurrent duplicate requests create exactly one gateway order', async () => {
      const booking = await pendingBooking();
      const before = gw.calls.createOrder;
      const same = idem();
      const res = await Promise.all([
        f.post('/payments/orders', { bookingId: booking.id }, f.admin, same),
        f.post('/payments/orders', { bookingId: booking.id }, f.admin, same),
        f.post('/payments/orders', { bookingId: booking.id }, f.admin, idem()),
        f.post('/payments/orders', { bookingId: booking.id }, f.admin, idem()),
      ]);
      for (const r of res) expect(r.status, JSON.stringify(r.json)).toBe(201);
      expect(new Set(res.map((r) => r.json.id)).size).toBe(1);
      expect(res[0]!.json.providerOrderId).toMatch(/^order_mock_/);
      expect(gw.calls.createOrder - before).toBe(1);
      const rows = (await pool.query(`select i.state, i.attempts, o.provider_order_id from payment_intents i join payment_orders o on o.id = i.payment_order_id where o.booking_id = $1`, [booking.id])).rows;
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ state: 'succeeded', attempts: 1, provider_order_id: res[0]!.json.providerOrderId });
    });

    it('a lost gateway response leaves an unknown intent; the retry finds the gateway order by receipt instead of creating a second one', async () => {
      const booking = await pendingBooking();
      const key = idem();
      const before = gw.calls.createOrder;
      gw.loseNextResponse = true;
      const lost = await f.post('/payments/orders', { bookingId: booking.id }, f.admin, key);
      expect(lost.status).toBe(503);
      expect(gw.calls.createOrder - before).toBe(1); // the gateway did create it
      const mid = (await pool.query(`select i.state, o.provider_order_id, o.state as order_state from payment_intents i join payment_orders o on o.id = i.payment_order_id where o.booking_id = $1`, [booking.id])).rows[0];
      expect(mid).toMatchObject({ state: 'unknown', provider_order_id: null, order_state: 'created' });
      const retry = await f.post('/payments/orders', { bookingId: booking.id }, f.admin, key);
      expect(retry.status, JSON.stringify(retry.json)).toBe(201);
      expect(retry.json.providerOrderId).toMatch(/^order_mock_/);
      expect(gw.calls.createOrder - before).toBe(1);
    });

    it('reconciliation settles an order whose request died after the commit (never sent) and one whose result was never recorded', async () => {
      const a = await pendingBooking();
      // phase 1 only: simulate the crash by committing through the service and not finishing
      const venue = { id: f.v, orgId: f.tenant.org.id, timezone: 'Asia/Kolkata', currency: 'INR' };
      const svc = h.app.get(PaymentsService);
      const p1 = await h.app.get(TxService).run((tx) => svc.createOrder(tx, venue, f.tenant.users[0]!.userId, { bookingId: a.id }));
      const before = gw.calls.createOrder;
      const r1 = await svc.reconcile({ intentStaleMs: 0 });
      expect(r1.intents.succeeded).toBeGreaterThanOrEqual(1);
      expect(gw.calls.createOrder - before).toBe(1);
      expect((await pool.query(`select provider_order_id from payment_orders where id = $1`, [p1.orderId])).rows[0].provider_order_id).toMatch(/^order_mock_/);

      // the gateway created the order, the result transaction never ran
      const b = await pendingBooking();
      const p2 = await h.app.get(TxService).run((tx) => svc.createOrder(tx, venue, f.tenant.users[0]!.userId, { bookingId: b.id }));
      const intent = (await pool.query(`select id, amount_minor from payment_intents where payment_order_id = $1`, [p2.orderId])).rows[0];
      await gw.createOrder({ amountMinor: Number(intent.amount_minor), currency: 'INR', receipt: intent.id });
      await pool.query(`update payment_intents set state = 'sent', attempts = 1, sent_at = now() - interval '10 minutes' where id = $1`, [intent.id]);
      const mark = gw.calls.createOrder;
      await svc.reconcile({ intentStaleMs: 0 });
      expect(gw.calls.createOrder).toBe(mark); // found by receipt, not re-created
      expect((await pool.query(`select o.state, o.provider_order_id, i.state istate from payment_orders o join payment_intents i on i.payment_order_id = o.id where o.id = $1`, [p2.orderId])).rows[0]).toMatchObject({ state: 'pending', istate: 'succeeded' });
    });
  });

  describe('refunds', () => {
    it('crash after the gateway refunded but before the result was recorded: reconciliation adopts the gateway refund, no second refund', async () => {
      const { payment } = await capturedPayment();
      const refund = await phase1Refund(payment.id, 1000);
      expect(refund.state).toBe('requested');
      const gwRefund = await gw.createRefund({ providerPaymentId: payment.provider_payment_id, amountMinor: 1000, idempotencyKey: `refund:${refund.id}` });
      await pool.query(`update payment_intents set state = 'sent', attempts = 1, sent_at = now() - interval '10 minutes' where refund_id = $1`, [refund.id]);
      const calls = gw.calls.createRefund;
      const r = await intents().reconcile({ staleMs: 0 });
      expect(r.succeeded).toBeGreaterThanOrEqual(1);
      expect(gw.calls.createRefund).toBe(calls);
      expect((await pool.query(`select state, provider_refund_id from refunds where id = $1`, [refund.id])).rows[0]).toMatchObject({ state: 'processed', provider_refund_id: gwRefund.providerRefundId });
      expect((await intentOf(refund.id)).state).toBe('succeeded');
      expect((await intents().reconcile({ staleMs: 0 })).checked).toBe(0); // settled intents are not revisited
    });

    it('[R2-review] an intent that exhausted its attempts is not polled every tick; it is retried only after the backoff', async () => {
      const { payment } = await capturedPayment();
      const refund = await phase1Refund(payment.id, 300);
      await pool.query(`update payment_intents set state = 'unknown', attempts = 6, updated_at = now() - interval '10 minutes' where refund_id = $1`, [refund.id]);
      await intents().reconcile({ staleMs: 0 });
      expect(Number((await intentOf(refund.id)).attempts)).toBe(6);
      await pool.query(`update payment_intents set updated_at = now() - interval '7 hours' where refund_id = $1`, [refund.id]);
      await intents().reconcile({ staleMs: 0 });
      expect(Number((await intentOf(refund.id)).attempts)).toBe(7);
    });

    it('crash before the gateway was called: reconciliation sends it once', async () => {
      const { payment } = await capturedPayment();
      const refund = await phase1Refund(payment.id, 500);
      const calls = gw.calls.createRefund;
      await intents().reconcile({ staleMs: 0 });
      await intents().reconcile({ staleMs: 0 });
      expect(gw.calls.createRefund - calls).toBe(1);
      expect((await pool.query(`select state from refunds where id = $1`, [refund.id])).rows[0].state).toBe('processed');
    });

    it('a lost response does not duplicate the refund: the retry finds it at the gateway by key', async () => {
      const { payment } = await capturedPayment();
      const key = idem();
      const calls = gw.calls.createRefund;
      gw.loseNextResponse = true;
      const first = await f.post(`/payments/${payment.id}/refunds`, refundBody(payment, '700'), f.admin, key);
      expect(first.status, JSON.stringify(first.json)).toBe(201);
      expect(first.json.state).toBe('requested');
      const second = await f.post(`/payments/${payment.id}/refunds`, refundBody(payment, '700'), f.admin, key);
      expect(second.json).toMatchObject({ id: first.json.id, state: 'processed' });
      expect(gw.calls.createRefund - calls).toBe(1);
    });

    it('a webhook racing the HTTP response settles the refund once; the late response never regresses it', async () => {
      const { payment } = await capturedPayment();
      let webhookStatus: number | undefined;
      gw.afterRefundCreated = async (r, key) => {
        gw.afterRefundCreated = undefined;
        const raw = JSON.stringify({ event: 'refund.processed', payload: { refund: { entity: { id: r.providerRefundId, payment_id: payment.provider_payment_id, status: 'processed', notes: { intent_key: key } } } } });
        const res = await fetch(`${h.url}/api/v1/webhooks/razorpay`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-razorpay-signature': gw.signWebhook(raw), 'x-razorpay-event-id': `evt_${randomUUID()}` }, body: raw });
        webhookStatus = res.status;
        expect(await res.json()).toMatchObject({ status: 'processed' });
      };
      gw.refundState = 'processing';
      try {
        const res = await f.post(`/payments/${payment.id}/refunds`, refundBody(payment, '900'), f.admin, idem());
        expect(res.status, JSON.stringify(res.json)).toBe(201);
        expect(webhookStatus).toBe(200);
        expect(res.json.state).toBe('processed'); // the webhook's final state wins over the response's `processing`
      } finally {
        gw.refundState = 'processed';
      }
      const rows = (await pool.query(`select r.state, r.provider_refund_id, i.state istate from refunds r join payment_intents i on i.refund_id = r.id where r.payment_id = $1`, [payment.id])).rows;
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ state: 'processed', istate: 'succeeded' });
      expect(rows[0].provider_refund_id).toMatch(/^rfnd_mock_/);
    });

    it('concurrent refunds of the same payment never exceed the capture and reach the gateway at most once per accepted refund', async () => {
      const { payment } = await capturedPayment();
      const total = Number(payment.amount_minor);
      const calls = gw.calls.createRefund;
      const res = await Promise.all(Array.from({ length: 8 }, () => f.post(`/payments/${payment.id}/refunds`, refundBody(payment, String(total)), f.admin, idem())));
      const ok = res.filter((r) => r.status === 201);
      expect(ok).toHaveLength(1);
      for (const r of res.filter((x) => x.status !== 201)) expect(['REFUND_LIMIT', 'VERSION_CONFLICT']).toContain(r.json.code);
      expect(gw.calls.createRefund - calls).toBe(1);
      const sum = (await pool.query(`select coalesce(sum(amount_minor),0)::bigint n from refunds where payment_id = $1 and state <> 'failed'`, [payment.id])).rows[0].n;
      expect(Number(sum)).toBe(total);
      // many small refunds racing (fresh versions): still capped
      const second = await capturedPayment();
      const half = Math.floor(Number(second.payment.amount_minor) / 4);
      const many = await Promise.all(Array.from({ length: 8 }, () => f.post(`/payments/${second.payment.id}/refunds`, refundBody(second.payment, String(half)), f.admin, idem())));
      expect(many.filter((r) => r.status === 201).length).toBeLessThanOrEqual(4);
      const sum2 = (await pool.query(`select coalesce(sum(amount_minor),0)::bigint n from refunds where payment_id = $1 and state <> 'failed'`, [second.payment.id])).rows[0].n;
      expect(Number(sum2)).toBeLessThanOrEqual(Number(second.payment.amount_minor));
    });
  });

  describe('no gateway I/O inside a transaction', () => {
    it('every gateway call observes zero open database transactions across orders, verify, refunds and reconciliation', async () => {
      const observer = new Pool({ connectionString: h.databaseUrl, max: 1 });
      const seen: { op: string; open: number }[] = [];
      const open = async () => Number((await observer.query(`select count(*)::int n from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid() and state like 'idle in transaction%'`)).rows[0].n);
      const originals = new Map<string, unknown>();
      for (const op of ['createOrder', 'findOrderByReceipt', 'fetchPayment', 'listOrderPayments', 'listPaymentRefunds', 'createRefund'] as const) {
        const orig = (gw[op] as (...a: unknown[]) => Promise<unknown>).bind(gw);
        originals.set(op, gw[op]);
        (gw as unknown as Record<string, unknown>)[op] = async (...a: unknown[]) => {
          seen.push({ op, open: await open() });
          return orig(...a);
        };
      }
      try {
        const { payment, order } = await capturedPayment();
        const res = await f.post(`/payments/${payment.id}/refunds`, refundBody(payment, '300'), f.admin, idem());
        expect(res.status).toBe(201);
        gw.loseNextResponse = true;
        await f.post(`/payments/${payment.id}/refunds`, { ...refundBody({ version: String(res.json.paymentVersion) }, '300') }, f.admin, idem());
        await h.app.get(PaymentsService).reconcile({ intentStaleMs: 0, olderThanMs: 0 });
        expect(order.providerOrderId).toBeTruthy();
      } finally {
        for (const [op, fn] of originals) (gw as unknown as Record<string, unknown>)[op] = fn;
        await observer.end();
      }
      const ops = new Set(seen.map((s) => s.op));
      for (const op of ['createOrder', 'fetchPayment', 'createRefund', 'listPaymentRefunds', 'listOrderPayments']) expect(ops, `${op} was exercised`).toContain(op);
      expect(seen.filter((s) => s.open > 0)).toEqual([]);
    });

    it('the adapter refuses gateway I/O inside a TxService transaction (runtime guard)', async () => {
      const txs = h.app.get(TxService);
      await expect(txs.run(async () => gw.createRefund({ providerPaymentId: 'pay_x', amountMinor: 1, idempotencyKey: 'k' }))).rejects.toThrow(/inside an open database transaction/);
      await expect(txs.run(async () => gw.fetchPayment('pay_x'))).rejects.toThrow(/inside an open database transaction/);
      expect(await gw.fetchPayment('pay_x')).toBeNull(); // fine outside
    });
  });
});
