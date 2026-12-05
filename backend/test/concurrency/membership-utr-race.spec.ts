import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createFixture, idem, slot, type Fixture } from '../helpers/fixture';
import { startHarness, type TestHarness } from '../helpers/test-app';

describe('one UTR racing across a booking and memberships', () => {
  let h: TestHarness;
  let f: Fixture;
  beforeAll(async () => { h = await startHarness({ RAZORPAY_ENABLED: 'false' }); f = await createFixture(h, 'utr-race', { stations: 2 }); });
  afterAll(async () => { await h?.close(); });

  it('exactly one payment wins the UTR; the others get 409 DUPLICATE_UTR', async () => {
    const p = (await f.post('/membership-plans', { name: 'Race', priceMinor: '1000', validityDays: 30 })).json;
    const sell = async (n: string) => (await f.post(`/customers/${await f.createCustomer(n)}/memberships`, { planVersionId: p.planVersionId, startAt: new Date().toISOString(), paymentMethod: 'upi' }, f.admin, idem())).json;
    const [m1, m2, m3] = [await sell('R1'), await sell('R2'), await sell('R3')];
    const b = (await f.bookAt({ stationId: f.stationIds[0]!, startAt: slot(400), method: 'upi' })).json.booking;
    const utr = 'RACEUTR0001';
    const res = await Promise.all([
      f.post(`/memberships/${m1.id}/confirm-upi`, { utr }, f.admin, idem()),
      f.post(`/memberships/${m2.id}/confirm-upi`, { utr }, f.admin, idem()),
      f.post(`/memberships/${m3.id}/confirm-upi`, { utr }, f.admin, idem()),
      f.post(`/bookings/${b.id}/confirm-payment`, { expectedVersion: b.version, utr }, f.admin, idem()),
    ]);
    expect(res.filter((r) => r.status === 200)).toHaveLength(1);
    const losers = res.filter((r) => r.status !== 200);
    expect(losers).toHaveLength(3);
    for (const l of losers) { expect(l.status).toBe(409); expect(l.json.code).toBe('DUPLICATE_UTR'); }
  });
});
