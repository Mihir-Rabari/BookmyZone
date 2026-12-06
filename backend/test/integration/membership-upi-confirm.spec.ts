import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { createFixture, idem, slot, type Fixture } from '../helpers/fixture';
import { startHarness, type TestHarness } from '../helpers/test-app';

describe('membership UPI sale and UTR confirmation', () => {
  let h: TestHarness;
  let f: Fixture;
  let pool: Pool;
  beforeAll(async () => {
    h = await startHarness({ RAZORPAY_ENABLED: 'false', AUTOPAY_ENABLED: 'false' });
    f = await createFixture(h, 'mem-upi', { stations: 2 });
    pool = new Pool({ connectionString: h.databaseUrl, max: 2 });
  });
  afterAll(async () => { await pool?.end(); await h?.close(); });

  const plan = async (name: string) => (await f.post('/membership-plans', { name, priceMinor: '50000', validityDays: 30, rules: [{ ruleKind: 'discount', effect: { type: 'percent', basisPoints: 5000 } }] })).json;
  const sellUpi = async (customerId: string, planVersionId: string) => {
    const r = await f.post(`/customers/${customerId}/memberships`, { planVersionId, startAt: new Date().toISOString(), paymentMethod: 'upi' }, f.admin, idem());
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    return r.json as any;
  };
  const confirm = (id: string, body: object, key = idem()) => f.post(`/memberships/${id}/confirm-upi`, body, f.admin, key);
  const openCases = async (membershipId: string, kind = 'membership_upi_unconfirmed') =>
    (await f.get(`/attention?state=open&kind=${kind}`)).json.items.filter((x: any) => x.membershipId === membershipId);

  it('sells pending, shows in Attention, gives no benefits until a UTR confirmation, then activates', async () => {
    const p = await plan('UpiGold');
    const cust = await f.createCustomer('Upi Member');
    const m = await sellUpi(cust, p.planVersionId);
    expect(m.state).toBe('pending_payment');
    expect(m.autopayEnabled).toBe(false);
    expect(await openCases(m.id)).toHaveLength(1);
    expect((await pool.query(`select count(*)::int n from payments where membership_id = $1`, [m.id])).rows[0].n).toBe(0);

    const before = await f.quote({ stationId: f.stationIds[0]!, startAt: slot(300), customerId: cust });
    expect(before.status, JSON.stringify(before.json)).toBe(201);
    expect(before.json.lines[0].discount?.amountMinor ?? '0').toBe('0'); // unconfirmed membership grants nothing

    expect((await confirm(m.id, { utr: '   ' })).status).toBe(400); // a UTR that is given must be well formed (it is optional for staff)
    expect((await confirm(m.id, { utr: 'ab-1' })).status).toBe(400);
    const ok = await confirm(m.id, { utr: ' memutr000001 ', notes: 'paid at desk' });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    expect(ok.json.state).toBe('active');
    expect(await openCases(m.id)).toHaveLength(0);
    const pay = await pool.query(`select utr, method, state, note, amount_minor::text from payments where membership_id = $1`, [m.id]);
    expect(pay.rows).toEqual([{ utr: 'MEMUTR000001', method: 'upi', state: 'captured', note: 'paid at desk', amount_minor: '50000' }]);

    const after = await f.quote({ stationId: f.stationIds[0]!, startAt: slot(301), customerId: cust });
    expect(Number(after.json.lines[0].discount.amountMinor)).toBeGreaterThan(0); // benefits work once confirmed
    // idempotent replay with the same UTR
    expect((await confirm(m.id, { utr: 'MEMUTR000001' })).status).toBe(200);
    expect((await pool.query(`select 1 from payments where membership_id = $1`, [m.id])).rowCount).toBe(1);
    expect((await confirm(m.id, { utr: 'OTHERUTR0002' })).status).toBe(422);
  });

  it('rejects a UTR used by a booking or another membership with 409 DUPLICATE_UTR', async () => {
    const p = await plan('UpiSilver');
    const b = (await f.bookAt({ stationId: f.stationIds[1]!, startAt: slot(320), method: 'upi' })).json.booking;
    expect((await f.post(`/bookings/${b.id}/confirm-payment`, { expectedVersion: b.version, utr: 'CROSSUTR001' }, f.admin, idem())).status).toBe(200);
    const m1 = await sellUpi(await f.createCustomer('Cross A'), p.planVersionId);
    const dup = await confirm(m1.id, { utr: 'crossutr001' });
    expect(dup.status).toBe(409);
    expect(dup.json.code).toBe('DUPLICATE_UTR');
    expect((await f.get(`/memberships/${m1.id}`)).json.state).toBe('pending_payment');
    expect((await confirm(m1.id, { utr: 'CROSSUTR002' })).status).toBe(200);
    const m2 = await sellUpi(await f.createCustomer('Cross B'), p.planVersionId);
    expect((await confirm(m2.id, { utr: 'CROSSUTR002' })).json.code).toBe('DUPLICATE_UTR');
    // the other direction: a booking cannot reuse a membership UTR
    const b2 = (await f.bookAt({ stationId: f.stationIds[1]!, startAt: slot(330), method: 'upi' })).json.booking;
    const r = await f.post(`/bookings/${b2.id}/confirm-payment`, { expectedVersion: b2.version, utr: 'CROSSUTR002' }, f.admin, idem());
    expect(r.json.code).toBe('DUPLICATE_UTR');
  });

  it('keeps autopay consent off by default', async () => {
    const p = await plan('NoAutopay');
    const m = await sellUpi(await f.createCustomer('No Autopay'), p.planVersionId);
    await confirm(m.id, { utr: 'NOAUTOPAY01' });
    const r = await f.post(`/memberships/${m.id}/consent`, { providerMandateId: 'mandate-1' }, f.admin, idem());
    expect(r.status).toBe(422);
    expect(r.json.code).toBe('AUTOPAY_DISABLED');
  });
});
