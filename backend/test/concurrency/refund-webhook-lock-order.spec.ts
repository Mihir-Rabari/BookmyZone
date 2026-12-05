import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { TxService } from '../../src/common/db/tx';
import { payments } from '../../src/db/schema';
import { PaymentIntentsService } from '../../src/modules/payments/payment-intents.service';
import { PaymentsCoreService } from '../../src/modules/payments/payments-core.service';
import { MockPaymentProvider, PAYMENT_PROVIDER } from '../../src/modules/payments/provider';
import { createFixture, idem, slot, type Fixture } from '../helpers/fixture';
import { startHarness, type TestHarness } from '../helpers/test-app';

/** ADR-014 and PaymentIntentsService.record: the refund webhook takes the intent row first, then the refund row. */
describe('refund webhook lock order against intent settlement (real PostgreSQL, mock gateway)', () => {
  let h: TestHarness;
  let f: Fixture;
  let pool: Pool;
  let gw: MockPaymentProvider;
  let hours = 50;

  beforeAll(async () => {
    h = await startHarness();
    f = await createFixture(h, 'rwlock', { stations: 12 });
    pool = new Pool({ connectionString: h.databaseUrl, max: 6 });
    gw = h.app.get(PAYMENT_PROVIDER) as MockPaymentProvider;
  });
  afterAll(async () => {
    await pool?.end();
    await h?.close();
  });

  const venue = () => ({ id: f.v, orgId: f.tenant.org.id, timezone: 'Asia/Kolkata', currency: 'INR' });

  /** A captured gateway payment plus a refund that is committed as `requested` with its intent, the gateway not yet called. */
  const requestedRefund = async (station: number) => {
    const b = await f.bookAt({ stationId: f.stationIds[station]!, startAt: slot(hours++), method: 'razorpay' });
    expect(b.status, JSON.stringify(b.json)).toBe(201);
    const o = await f.post('/payments/orders', { bookingId: b.json.booking.id }, f.admin, idem());
    expect(o.status, JSON.stringify(o.json)).toBe(201);
    const pay = gw.simulatePayment(o.json.providerOrderId);
    const v = await f.post(`/payments/${o.json.id}/verify`, { providerOrderId: o.json.providerOrderId, providerPaymentId: pay.providerPaymentId, signature: pay.signature }, f.admin, idem());
    expect(v.status, JSON.stringify(v.json)).toBe(200);
    const p = (await pool.query(`select id, provider_payment_id from payments where booking_id = $1`, [b.json.booking.id])).rows[0] as { id: string; provider_payment_id: string };
    const core = h.app.get(PaymentsCoreService);
    const refund = await h.app.get(TxService).run(async (tx) => {
      const [row] = await tx.select().from(payments).where(eq(payments.id, p.id)).limit(1).for('no key update');
      return core.refundLocked(tx, venue(), f.tenant.users[0]!.userId, row!, 1000, 'lock order', `lock:${randomUUID()}`);
    });
    const intent = (await pool.query(`select id, idempotency_key from payment_intents where refund_id = $1`, [refund.id])).rows[0] as { id: string; idempotency_key: string };
    const providerRefundId = `rfnd_lock_${randomUUID().slice(0, 12)}`;
    await pool.query(`update refunds set provider_refund_id = $2, state = 'processing' where id = $1`, [refund.id, providerRefundId]);
    return { refund, intent, providerRefundId, providerPaymentId: p.provider_payment_id };
  };

  const refundWebhook = async (x: { providerRefundId: string; providerPaymentId: string; intentKey: string }) => {
    const raw = JSON.stringify({ event: 'refund.processed', payload: { refund: { entity: { id: x.providerRefundId, payment_id: x.providerPaymentId, status: 'processed', notes: { intent_key: x.intentKey } } } } });
    const res = await fetch(`${h.url}/api/v1/webhooks/razorpay`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-razorpay-signature': gw.signWebhook(raw), 'x-razorpay-event-id': `evt_${randomUUID()}` }, body: raw });
    return { status: res.status, json: JSON.parse(await res.text()) as { status: string } };
  };

  it('the webhook waits on the intent without holding the refund row, so a writer that holds the intent can still update the refund', async () => {
    const r = await requestedRefund(0);
    const client = await pool.connect();
    try {
      await client.query('begin');
      await client.query(`set local lock_timeout = '200ms'`); // well under deadlock_timeout (1s from the webhook's wait), so a wrong order fails here instead of being resolved as a retried deadlock
      await client.query(`select 1 from payment_intents where id = $1 for update`, [r.intent.id]); // what PaymentIntentsService.record holds first
      const hook = refundWebhook({ providerRefundId: r.providerRefundId, providerPaymentId: r.providerPaymentId, intentKey: r.intent.idempotency_key });
      await new Promise((res) => setTimeout(res, 600)); // the webhook is now waiting on the intent
      // record() locks the refund next. This waits and times out if the webhook already held the refund row (refund -> intent order).
      await client.query(`update refunds set updated_at = updated_at where id = $1`, [r.refund.id]);
      await client.query('commit');
      const res = await hook;
      expect(res.status, JSON.stringify(res.json)).toBe(200);
      expect(res.json.status).toBe('processed');
    } finally {
      await client.query('rollback').catch(() => undefined);
      client.release();
    }
    expect((await pool.query(`select state from refunds where id = $1`, [r.refund.id])).rows[0].state).toBe('processed');
    expect((await pool.query(`select state from payment_intents where id = $1`, [r.intent.id])).rows[0].state).toBe('succeeded');
  });

  it('refund webhooks racing intent settlement for the same refunds settle each once, with one credit note each and no 5xx', async () => {
    const items = [];
    for (let i = 1; i <= 8; i++) items.push(await requestedRefund(i));
    const intents = h.app.get(PaymentIntentsService);
    const work = items.flatMap((x) => [
      refundWebhook({ providerRefundId: x.providerRefundId, providerPaymentId: x.providerPaymentId, intentKey: x.intent.idempotency_key }).then((r) => r.status),
      intents.settleRefunds([x.refund.id]).then(() => 200, () => 500),
    ]);
    const out = await Promise.all(work);
    expect(out.filter((s) => s >= 500)).toHaveLength(0);
    for (const x of items) {
      expect((await pool.query(`select state from refunds where id = $1`, [x.refund.id])).rows[0].state).toBe('processed');
      expect((await pool.query(`select count(*)::int n from invoices where refund_id = $1 and kind = 'credit_note'`, [x.refund.id])).rows[0].n).toBe(1);
    }
  });
});
