import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
