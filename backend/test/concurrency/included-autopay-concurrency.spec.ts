import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { ClockService } from '../../src/common/clock';
import { AutopayService } from '../../src/modules/autopay/autopay.service';
import { MockPaymentProvider, PAYMENT_PROVIDER } from '../../src/modules/payments/provider';
import { createFixture, idem, slot, type Fixture } from '../helpers/fixture';
import { startHarness, type TestHarness } from '../helpers/test-app';

const N = 10;

describe('concurrency: included membership minutes and autopay renewals (real PostgreSQL, mock gateway)', () => {
  let h: TestHarness;
  let f: Fixture;
  let pool: Pool;
  let clock: ClockService;
  let gw: MockPaymentProvider;
  let hours = 30;

  beforeAll(async () => {
    h = await startHarness();
    f = await createFixture(h, 'ic', { stations: N });
    pool = new Pool({ connectionString: h.databaseUrl, max: 4 });
    clock = h.app.get(ClockService);
    gw = h.app.get(PAYMENT_PROVIDER) as MockPaymentProvider;
  });
  afterAll(async () => {
    clock.freeze(null);
    await pool?.end();
    await h?.close();
  });

  const sell = (customerId: string, planVersionId: string) =>
    f.post(`/customers/${customerId}/memberships`, { planVersionId, startAt: new Date().toISOString(), paymentMethod: 'cash' }, f.admin, idem());

  async function includedPlan(name: string, minutes: number) {
    const p = await f.post('/membership-plans', { name, priceMinor: '1000', validityDays: 30, rules: [{ ruleKind: 'included', effect: { minutes } }] });
    expect(p.status, JSON.stringify(p.json)).toBe(201);
    return p.json.planVersionId as string;
  }

  /** N quotes made against the same untouched allowance, then N bookings fired at once. */
  async function race(customerId: string, minutes: number) {
    const quotes = [];
    for (let i = 0; i < N; i++) {
      const q = await f.quote({ stationId: f.stationIds[i]!, startAt: slot(hours + i), minutes, customerId });
      expect(q.status, JSON.stringify(q.json)).toBe(201);
      quotes.push(q.json);
    }
    hours += N;
    const out = await Promise.all(quotes.map((q) => f.book(q.quoteId, q.total.amountMinor)));
    expect(out.filter((r) => r.status >= 500)).toHaveLength(0);
    return out;
  }
  const reservedMinutes = async (customerId: string) => Number((await pool.query(`select coalesce(sum(amount),0)::int n from included_usage where customer_id = $1 and state in ('reserved','consumed','forfeited')`, [customerId])).rows[0].n);
  const bookingCount = async (customerId: string) => Number((await pool.query(`select count(*)::int n from bookings where customer_id = $1`, [customerId])).rows[0].n);

  it('10 parallel bookings of 60 minutes against a 90 minute allowance: exactly 1 wins, the rest conflict and leave no booking behind', async () => {
    const c = await f.createCustomer('Race60');
    expect((await sell(c, await includedPlan('Race90a', 90))).status).toBe(201);
    const out = await race(c, 60);
    expect(out.filter((r) => r.status === 201)).toHaveLength(1);
    expect(out.filter((r) => r.status === 409 && r.json.code === 'INCLUDED_BALANCE_CONFLICT')).toHaveLength(N - 1);
    expect(await reservedMinutes(c)).toBe(60);
    expect(await bookingCount(c)).toBe(1);
  });

  it('10 parallel bookings of 30 minutes against 90 minutes: exactly 3 win and the allowance is never exceeded', async () => {
    const c = await f.createCustomer('Race30');
    expect((await sell(c, await includedPlan('Race90b', 90))).status).toBe(201);
    const out = await race(c, 30);
    expect(out.filter((r) => r.status === 201)).toHaveLength(3);
    expect(out.filter((r) => r.status === 409 && r.json.code === 'INCLUDED_BALANCE_CONFLICT')).toHaveLength(N - 3);
    expect(await reservedMinutes(c)).toBe(90);
    expect(await bookingCount(c)).toBe(3);
  });

  it('parallel cancellations of one booking release the allowance exactly once', async () => {
    const c = await f.createCustomer('CancelRace');
    expect((await sell(c, await includedPlan('Race90c', 90))).status).toBe(201);
    const b = await f.bookAt({ stationId: f.stationIds[0]!, startAt: slot(hours++), minutes: 60, customerId: c });
    expect(b.status, JSON.stringify(b.json)).toBe(201);
    const prev = await f.post(`/bookings/${b.json.booking.id}/cancel-preview`, { reason: 'x' });
    const out = await Promise.all(Array.from({ length: 6 }, () => f.post(`/bookings/${b.json.booking.id}/cancel`, { expectedVersion: b.json.booking.version, previewId: prev.json.previewId, reason: 'x' }, f.admin, idem())));
    expect(out.filter((r) => r.status >= 500)).toHaveLength(0);
    expect(out.filter((r) => r.status === 200).length).toBeGreaterThanOrEqual(1);
    expect(await reservedMinutes(c)).toBe(0);
    expect((await pool.query(`select state from included_usage where customer_id = $1`, [c])).rows).toEqual([{ state: 'released' }]);
    // the restored allowance is usable again, and only once
    const q = await f.quote({ stationId: f.stationIds[1]!, startAt: slot(hours++), minutes: 90, customerId: c });
    expect(q.json.lines[0].includedMinutes).toBe(90);
  });

  it('parallel autopay workers charge each due membership exactly once', async () => {
    const autopay = h.app.get(AutopayService);
    const p = await f.post('/membership-plans', { name: 'AutoRace', priceMinor: '30000', validityDays: 30 });
    expect(p.status).toBe(201);
    const members: { id: string; endsAt: string }[] = [];
    for (let i = 0; i < 3; i++) {
      const c = await f.createCustomer(`Auto${i}`);
      const m = await sell(c, p.json.planVersionId);
      expect(m.status, JSON.stringify(m.json)).toBe(201);
      expect((await f.post(`/memberships/${m.json.id}/consent`, { providerMandateId: `mandate_race_${i}`, scope: 'membership_renewal', evidenceRef: 'form' }, f.admin, idem())).status).toBe(201);
      members.push({ id: m.json.id, endsAt: m.json.endsAt });
    }
    clock.freeze(new Date(new Date(members[0]!.endsAt).getTime() - 3_600_000));
    const calls = gw.calls.chargeMandate;
    const orders = gw.calls.createOrder;
    const runs = await Promise.all(Array.from({ length: N }, () => autopay.runDue()));
    clock.freeze(null);
    expect(runs.length).toBe(N);
    expect(gw.calls.chargeMandate - calls).toBe(3);
    expect(gw.calls.createOrder - orders).toBe(3);
    const rows = (await pool.query(`select state, attempts from autopay_charges where source_membership_id = any($1::uuid[])`, [members.map((m) => m.id)])).rows;
    expect(rows).toEqual([{ state: 'succeeded', attempts: 1 }, { state: 'succeeded', attempts: 1 }, { state: 'succeeded', attempts: 1 }]);
    expect(Number((await pool.query(`select count(*)::int n from payments where state = 'captured' and amount_minor = 30000 and method <> 'cash'`)).rows[0].n)).toBe(3);
  });
});
