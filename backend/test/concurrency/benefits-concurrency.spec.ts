import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { ClockService } from '../../src/common/clock';
import { TxService } from '../../src/common/db/tx';
import { AppException } from '../../src/common/errors/app-exception';
import { payments } from '../../src/db/schema';
import { PaymentsCoreService } from '../../src/modules/payments/payments-core.service';
import { MockPaymentProvider, PAYMENT_PROVIDER } from '../../src/modules/payments/provider';
import { createFixture, idem, slot, type Fixture } from '../helpers/fixture';
import { startHarness, type TestHarness } from '../helpers/test-app';
import { days, grantBalance, seedGrant } from '../helpers/benefits';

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
    const k = r.json?.code ? `${r.status} ${r.json.code}` : r.json?.status && typeof r.json.status === 'string' ? `${r.status} ${r.json.status}` : String(r.status);
    byStatus[k] = (byStatus[k] ?? 0) + 1;
  }
  return byStatus;
};
async function fire<T>(n: number, fn: (i: number) => Promise<T>): Promise<{ out: T[]; ms: number }> {
  const t = performance.now();
  const out = await Promise.all(Array.from({ length: n }, (_, i) => fn(i)));
  const ms = Math.round(performance.now() - t);
  expect(out.filter((r) => ((r as { status?: number }).status ?? 0) >= 500), 'no concurrent request may fail with a 5xx').toHaveLength(0);
  return { out, ms };
}

function suite(title: string, harnessOverrides: Record<string, string | undefined>) {
  describe(title, () => {
    let h: TestHarness;
    let f: Fixture;
    let pool: Pool;
    let gw: MockPaymentProvider;
    let clock: ClockService;
    const tag = harnessOverrides['REDIS_URL'] ? 'redis-down' : 'redis-up';
    let hours = 30;

    beforeAll(async () => {
      h = await startHarness(harnessOverrides);
      f = await createFixture(h, 'bc', { stations: N });
      pool = new Pool({ connectionString: h.databaseUrl, max: 3 });
      gw = h.app.get(PAYMENT_PROVIDER) as MockPaymentProvider;
      clock = h.app.get(ClockService);
    });
    afterAll(async () => {
      clock.freeze(null);
      await pool?.end();
      await h?.close();
    });

    const webhookRaw = async (raw: string, eventId: string) => {
      const res = await fetch(`${h.url}/api/v1/webhooks/razorpay`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-razorpay-signature': gw.signWebhook(raw), 'x-razorpay-event-id': eventId }, body: raw });
      return { status: res.status, json: (await res.json()) as { status: string } };
    };
    const pendingOrder = async (stationId: string) => {
      const b = await f.bookAt({ stationId, startAt: slot(hours++), method: 'razorpay' });
      expect(b.status, JSON.stringify(b.json)).toBe(201);
      const o = await f.post('/payments/orders', { bookingId: b.json.booking.id }, f.admin, idem());
      expect(o.status).toBe(201);
      return { booking: b.json.booking, order: o.json };
    };
    const captured = (pay: { providerPaymentId: string; providerOrderId: string; amountMinor: number }) =>
      JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: pay.providerPaymentId, order_id: pay.providerOrderId, amount: pay.amountMinor, currency: 'INR', status: 'captured', method: 'upi' } } } });

    it(`${N} concurrent deliveries of the SAME webhook event: exactly one effect`, async () => {
      const { booking, order } = await pendingOrder(f.stationIds[0]!);
      const raw = captured(gw.simulatePayment(order.providerOrderId) as never);
      const eventId = `evt_${randomUUID()}`;
      const { out, ms } = await fire(N, () => webhookRaw(raw, eventId));
      const t = tally(out);
      const pay = await pool.query(`select count(*)::int n from payments where booking_id = $1`, [booking.id]);
      const ev = await pool.query(`select count(*)::int n from webhook_events where event_id = $1`, [eventId]);
      const audit = await pool.query(`select count(*)::int n from audit_events where action = 'payment.captured' and (after_redacted->>'orderId') = $1`, [order.id]);
      record(`duplicate-webhook-${N}-${tag}`, { requests: N, outcomes: t, elapsedMs: ms, paymentRows: pay.rows[0].n, webhookEventRows: ev.rows[0].n, captureAuditRows: audit.rows[0].n });
      expect(out.filter((r) => r.json.status === 'processed')).toHaveLength(1);
      expect(out.filter((r) => r.json.status === 'duplicate')).toHaveLength(N - 1);
      expect(pay.rows[0].n).toBe(1);
      expect(ev.rows[0].n).toBe(1);
      expect(audit.rows[0].n).toBe(1);
      expect((await f.get(`/bookings/${booking.id}`)).json.state).toBe('confirmed');
    });

    it(`${N} concurrent deliveries of ONE payment under different event ids, plus a verify call: still exactly one payment`, async () => {
      const { booking, order } = await pendingOrder(f.stationIds[1]!);
      const pay = gw.simulatePayment(order.providerOrderId);
      const raw = captured(pay);
      const { out, ms } = await fire<{ status: number; json?: any }>(N + 1, (i) => i === N
        ? f.post(`/payments/${order.id}/verify`, { providerOrderId: order.providerOrderId, providerPaymentId: pay.providerPaymentId, signature: pay.signature }, f.admin, idem())
        : webhookRaw(raw, `evt_${randomUUID()}`));
      const rows = await pool.query(`select count(*)::int n from payments where booking_id = $1`, [booking.id]);
      const attention = await pool.query(`select count(*)::int n from attention_cases where booking_id = $1`, [booking.id]);
      record(`one-payment-many-events-${tag}`, { requests: N + 1, outcomes: tally(out as never), elapsedMs: ms, paymentRows: rows.rows[0].n, attentionCases: attention.rows[0].n });
      expect(rows.rows[0].n).toBe(1);
      expect(attention.rows[0].n).toBe(0); // no spurious duplicate-payment case
      expect((await f.get(`/bookings/${booking.id}`)).json.state).toBe('confirmed');
    });

    it(`${N} concurrent bookings each redeeming 30 minutes from a 60 minute balance: exactly 2 succeed, balance never negative`, async () => {
      const c = await f.createCustomer('Redeemer');
      const grant = await seedGrant(pool, f.v, c, 60, days(30));
      const startAt = slot(hours++);
      const qs = await Promise.all(f.stationIds.map((s) => f.post('/quotes', { customerId: c, stationId: s, players: 2, startAt: startAt.toISOString(), durationMinutes: 60, rewardSelection: { minutes: 30 } })));
      for (const q of qs) expect(q.status, JSON.stringify(q.json)).toBe(201); // quoting reserves nothing, so every request passes
      const { out, ms } = await fire(N, (i) => f.book(qs[i]!.json.quoteId, qs[i]!.json.total.amountMinor));
      const reserved = await pool.query(`select coalesce(sum(minutes),0)::int n, count(*)::int c from reward_reservations where grant_id = $1 and state = 'reserved'`, [grant]);
      const bookings = await pool.query(`select count(*)::int n from bookings where customer_id = $1`, [c]);
      const payRows = await pool.query(`select count(*)::int n from payments p join bookings b on b.id = p.booking_id where b.customer_id = $1`, [c]);
      const balance = await grantBalance(pool, grant);
      record(`concurrent-redemption-${N}-${tag}`, { requests: N, outcomes: tally(out), elapsedMs: ms, reservedMinutes: reserved.rows[0].n, reservations: reserved.rows[0].c, bookingRows: bookings.rows[0].n, balance });
      expect(out.filter((r) => r.status === 201)).toHaveLength(2);
      expect(out.filter((r) => r.status === 409 && r.json.code === 'REWARD_BALANCE_CONFLICT')).toHaveLength(N - 2);
      expect(reserved.rows[0].n).toBe(60);
      expect(balance).toBe(0);
      expect(bookings.rows[0].n).toBe(2); // losers rolled back completely
      expect(payRows.rows[0].n).toBe(2);
    });

    it(`${N} concurrent single redemptions of the last 30 minutes, then a release: no overspend, no lost minutes`, async () => {
      const c = await f.createCustomer('LastMinutes');
      const grant = await seedGrant(pool, f.v, c, 30, days(30));
      const startAt = slot(hours++);
      const qs = await Promise.all(f.stationIds.map((s) => f.post('/quotes', { customerId: c, stationId: s, players: 2, startAt: startAt.toISOString(), durationMinutes: 60, rewardSelection: { minutes: 30 } })));
      const { out, ms } = await fire(N, (i) => f.book(qs[i]!.json.quoteId, qs[i]!.json.total.amountMinor));
      const winners = out.filter((r) => r.status === 201);
      expect(winners).toHaveLength(1);
      // release it while 19 new attempts race for the freed minutes
      const w = winners[0]!.json.booking;
      const prev = await f.post(`/bookings/${w.id}/cancel-preview`, {});
      const qs2 = await Promise.all(f.stationIds.slice(0, 10).map((s) => f.post('/quotes', { customerId: c, stationId: s, players: 2, startAt: plus(startAt, 180).toISOString(), durationMinutes: 60, rewardSelection: { minutes: 30 } }).catch(() => ({ status: 0, json: {} }))));
      expect(qs2.every((q) => q.status === 409)).toBe(true); // nothing is redeemable while the 30 minutes are reserved
      const cancel = await f.post(`/bookings/${w.id}/cancel`, { expectedVersion: w.version, previewId: prev.json.previewId, reason: 'release' }, f.admin, idem());
      expect(cancel.status).toBe(200);
      const balance = await grantBalance(pool, grant);
      const reserved = await pool.query(`select coalesce(sum(minutes),0)::int n from reward_reservations where grant_id = $1 and state = 'reserved'`, [grant]);
      record(`last-minutes-race-${N}-${tag}`, { requests: N, outcomes: tally(out), elapsedMs: ms, balanceAfterCancel: balance, stillReserved: reserved.rows[0].n });
      expect(balance).toBe(30);
      expect(reserved.rows[0].n).toBe(0);
    });

    it(`${N} concurrent completions of one session: reward earned exactly once`, async () => {
      const prog = await f.post('/loyalty-programs', { name: `earn-${tag}`, thresholdMinutes: 60, rewardMinutes: 30, periodDays: 30, expiryDays: 30 });
      expect(prog.status, JSON.stringify(prog.json)).toBe(201);
      const c = await f.createCustomer('CompleteRace');
      const t0 = slot(hours++);
      const b = (await f.bookAt({ stationId: f.stationIds[2]!, startAt: t0, customerId: c })).json.booking;
      clock.freeze(plus(t0, 1));
      const ci = await f.post(`/bookings/${b.id}/check-in`, { actualArrivalAt: plus(t0, 1).toISOString(), expectedVersion: b.version }, f.admin, idem());
      expect(ci.status, JSON.stringify(ci.json)).toBe(200);
      clock.freeze(plus(t0, 61));
      const { out, ms } = await fire(N, () => f.post(`/sessions/${ci.json.session.id}/complete`, { actualEndAt: plus(t0, 61).toISOString(), expectedVersion: ci.json.session.version }, f.admin, idem()));
      clock.freeze(null);
      const grants = await pool.query(`select count(*)::int n, coalesce(sum(earned_minutes),0)::int m from reward_grants where customer_id = $1`, [c]);
      const prog2 = await pool.query(`select paid_minutes from benefit_progress where customer_id = $1`, [c]);
      const markers = await pool.query(`select count(*)::int n from benefit_ledger where customer_id = $1 and kind = 'earn' and minutes_delta = 0`, [c]);
      record(`concurrent-completion-${N}-${tag}`, { requests: N, outcomes: tally(out), elapsedMs: ms, grants: grants.rows[0].n, earnedMinutes: grants.rows[0].m, progressRows: prog2.rows.length, progressPaidMinutes: prog2.rows[0]?.paid_minutes, creditMarkers: markers.rows[0].n });
      expect(out.filter((r) => r.status === 200)).toHaveLength(N);
      expect(grants.rows[0]).toMatchObject({ n: 1, m: 30 });
      expect(prog2.rows).toEqual([{ paid_minutes: 60 }]); // credited once, not 20 times
      expect(markers.rows[0].n).toBe(1);
    });

    it(`${N} concurrent refunds of 1000 against a 15000 payment (service level, distinct keys): exactly 15 succeed, never over-refunded`, async () => {
      const cash = await f.bookAt({ stationId: f.stationIds[3]!, startAt: slot(hours++) });
      const pid = (await pool.query(`select id from payments where booking_id = $1`, [cash.json.booking.id])).rows[0].id as string;
      const txs = h.app.get(TxService);
      const core = h.app.get(PaymentsCoreService);
      const venue = { id: f.v, orgId: f.tenant.org.id, timezone: 'Asia/Kolkata', currency: 'INR' };
      const actor = f.tenant.users[0]!.userId;
      const t = performance.now();
      const out = await Promise.all(Array.from({ length: N }, (_, i) => txs.run(async (tx) => {
        const [p] = await tx.select().from(payments).where(eq(payments.id, pid)).limit(1).for('no key update');
        return core.refundLocked(tx, venue, actor, p!, 1000, 'concurrency probe', `probe:${i}:${randomUUID()}`);
      }).then(() => 'ok', (e: unknown) => (e instanceof AppException ? e.code : `error:${String(e)}`))));
      const ms = Math.round(performance.now() - t);
      const sum = await pool.query(`select coalesce(sum(amount_minor),0)::int n, count(*)::int c from refunds where payment_id = $1`, [pid]);
      const byOutcome = out.reduce<Record<string, number>>((m, k) => ({ ...m, [k]: (m[k] ?? 0) + 1 }), {});
      record(`concurrent-refunds-service-${N}-${tag}`, { requests: N, outcomes: byOutcome, elapsedMs: ms, refundedMinor: sum.rows[0].n, refundRows: sum.rows[0].c });
      expect(out.filter((x) => x === 'ok')).toHaveLength(15);
      expect(out.filter((x) => x === 'REFUND_LIMIT')).toHaveLength(5);
      expect(sum.rows[0].n).toBe(15000);
    });

    it(`HTTP: a cancellation refund races ${N - 1} admin refunds of the full amount: total refunded never exceeds the capture`, async () => {
      const cash = await f.bookAt({ stationId: f.stationIds[4]!, startAt: slot(hours++) });
      const b = cash.json.booking;
      const p = (await pool.query(`select id, version from payments where booking_id = $1`, [b.id])).rows[0];
      const prev = await f.post(`/bookings/${b.id}/cancel-preview`, {});
      const { out, ms } = await fire(N, (i) => i === 0
        ? f.post(`/bookings/${b.id}/cancel`, { expectedVersion: b.version, previewId: prev.json.previewId, reason: 'race' }, f.admin, idem())
        : f.post(`/payments/${p.id}/refunds`, { amountMinor: '15000', reason: 'race', expectedVersion: Number(p.version) }, f.admin, idem()));
      const sum = await pool.query(`select coalesce(sum(amount_minor),0)::int n, count(*)::int c from refunds where payment_id = $1`, [p.id]);
      record(`cancel-vs-admin-refunds-${N}-${tag}`, { requests: N, outcomes: tally(out), elapsedMs: ms, refundedMinor: sum.rows[0].n, refundRows: sum.rows[0].c });
      expect(sum.rows[0].n).toBe(15000);
      expect(sum.rows[0].c).toBe(1);
      // exactly one party moved the money: either an admin refund (201) or the cancellation's own refund (reported as refundedMinor)
      const adminWins = out.slice(1).filter((r) => r.status === 201).length;
      const cancelRefunded = out[0]!.status === 200 ? Number((out[0]!.json as any).refund.refundedMinor) : 0;
      expect(adminWins * 15000 + cancelRefunded).toBe(15000);
    });

    it(`${N} concurrent daily closes and membership sales: one winner each`, async () => {
      const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
      const closes = await fire(N, () => f.post(`/daily-closing/${date}`, { actualCash: { amountMinor: '0', currency: 'INR' }, expectedVersion: 1 }, f.admin, idem()));
      expect(closes.out.filter((r) => r.status === 201)).toHaveLength(1);
      expect(closes.out.filter((r) => r.status === 409 && r.json.code === 'VERSION_CONFLICT')).toHaveLength(N - 1);
      const plan = await f.post('/membership-plans', { name: `Race-${tag}`, priceMinor: '100', validityDays: 30 });
      const c = await f.createCustomer('SellRace');
      const startAt = new Date().toISOString();
      const sales = await fire(N, () => f.post(`/customers/${c}/memberships`, { planVersionId: plan.json.planVersionId, startAt, paymentMethod: 'cash' }, f.admin, idem()));
      const owned = await pool.query(`select count(*)::int n from customer_memberships where customer_id = $1 and not is_default_plan`, [c]);
      const paid = await pool.query(`select count(*)::int n from payments where membership_id in (select id from customer_memberships where customer_id = $1)`, [c]);
      record(`concurrent-close-and-sale-${N}-${tag}`, { closeOutcomes: tally(closes.out), saleOutcomes: tally(sales.out), membershipRows: owned.rows[0].n, paymentRows: paid.rows[0].n });
      expect(sales.out.filter((r) => r.status === 201)).toHaveLength(1);
      expect(owned.rows[0].n).toBe(1);
      expect(paid.rows[0].n).toBe(1);
    });
  });
}

suite('benefits and payments with real Redis available', {});
suite('benefits and payments with Redis down (PostgreSQL alone guarantees correctness)', { REDIS_URL: 'redis://127.0.0.1:1' });

afterAll(() => {
  mkdirSync('reports', { recursive: true });
  writeFileSync('reports/concurrency-benefits-results.json', JSON.stringify({ measuredAt: new Date().toISOString(), results }, null, 2));
});
