import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { ClockService } from '../../src/common/clock';
import { createFixture, idem, slot, type Fixture } from '../helpers/fixture';
import { startHarness, type TestHarness } from '../helpers/test-app';

const plus = (d: Date, min: number) => new Date(d.getTime() + min * 60_000);

describe('dues collection under concurrency (real PostgreSQL)', () => {
  let h: TestHarness;
  let f: Fixture;
  let pool: Pool;
  let clock: ClockService;
  let hours = 10;

  beforeAll(async () => {
    h = await startHarness();
    f = await createFixture(h, 'duesc', { stations: 3 });
    pool = new Pool({ connectionString: h.databaseUrl, max: 4 });
    clock = h.app.get(ClockService);
  });
  afterAll(async () => {
    clock.freeze(null);
    await pool?.end();
    await h?.close();
  });

  /** A completed, unpaid cash booking: the whole total is due. */
  const dueBooking = async (stationId: string, customerId: string) => {
    const quote = await f.quote({ stationId, startAt: slot(hours++), customerId });
    expect(quote.status, JSON.stringify(quote.json)).toBe(201);
    const r = await f.post('/bookings', { quoteId: quote.json.quoteId, paymentMethod: 'cash', expectedQuoteTotal: quote.json.total, amountPaidMinor: '0' }, f.admin, idem());
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    const b = r.json.booking;
    const t0 = new Date(b.current.startAt);
    clock.freeze(plus(t0, 1));
    const ci = await f.post(`/bookings/${b.id}/check-in`, { actualArrivalAt: plus(t0, 1).toISOString(), expectedVersion: b.version }, f.admin, idem());
    expect(ci.status, JSON.stringify(ci.json)).toBe(200);
    clock.freeze(plus(t0, 60));
    const done = await f.post(`/sessions/${ci.json.session.id}/complete`, { actualEndAt: plus(t0, 60).toISOString(), expectedVersion: ci.json.session.version }, f.admin, idem());
    expect(done.status, JSON.stringify(done.json)).toBe(200);
    clock.freeze(null);
    return { id: b.id as string, total: Number(b.total.amountMinor) };
  };
  const captured = async (bookingId: string) => Number((await pool.query(`select coalesce(sum(amount_minor),0)::bigint s from payments where booking_id = $1 and state = 'captured'`, [bookingId])).rows[0].s);

  it('two simultaneous collections that together exceed the dues: exactly one succeeds, nothing is over-collected, no deadlock', async () => {
    const cust = await f.createCustomer('Race A');
    const bs = [await dueBooking(f.stationIds[0]!, cust), await dueBooking(f.stationIds[1]!, cust), await dueBooking(f.stationIds[2]!, cust)];
    const totalDue = bs.reduce((s, b) => s + b.total, 0);
    const each = String(Math.ceil(totalDue * 0.6));
    const rs = await Promise.all([1, 2, 3, 4].map(() => f.post(`/customers/${cust}/dues/collect`, { amountMinor: each }, f.admin, idem())));
    const statuses = rs.map((r) => r.status).sort();
    expect(statuses, JSON.stringify(rs.map((r) => r.json))).toEqual([201, 400, 400, 400]);
    let sum = 0;
    for (const b of bs) {
      const c = await captured(b.id);
      expect(c).toBeLessThanOrEqual(b.total);
      sum += c;
    }
    expect(sum).toBe(Number(each));
  });

  it('a customer collection racing a single-booking cash collection never pays a booking more than its total', async () => {
    const cust = await f.createCustomer('Race B');
    const bs = [await dueBooking(f.stationIds[0]!, cust), await dueBooking(f.stationIds[1]!, cust)];
    const totalDue = bs.reduce((s, b) => s + b.total, 0);
    const rs = await Promise.all([
      f.post(`/customers/${cust}/dues/collect`, { amountMinor: String(totalDue) }, f.admin, idem()),
      f.post(`/bookings/${bs[0]!.id}/payments/cash`, {}, f.admin, idem()),
      f.post(`/bookings/${bs[1]!.id}/payments/cash`, {}, f.admin, idem()),
    ]);
    for (const r of rs) expect([200, 201, 400, 409], JSON.stringify(r.json)).toContain(r.status);
    expect(rs.filter((r) => r.status === 201).length).toBeGreaterThanOrEqual(1);
    for (const b of bs) expect(await captured(b.id)).toBe(b.total);
  });
});
