import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ClockService } from '../../src/common/clock';
import { MembershipReminderService } from '../../src/modules/memberships/membership-reminder.service';
import { createFixture, idem, type Fixture } from '../helpers/fixture';
import { startHarness, type TestHarness } from '../helpers/test-app';

describe('membership expiry reminders (no automatic renewal)', () => {
  let h: TestHarness;
  let f: Fixture;
  let clock: ClockService;
  beforeAll(async () => { h = await startHarness({ AUTOPAY_ENABLED: 'false' }); f = await createFixture(h, 'mem-exp', { stations: 1 }); clock = h.app.get(ClockService); });
  afterAll(async () => { clock.freeze(null); await h?.close(); });

  const cases = async (state = 'open') => (await f.get(`/attention?state=${state}&kind=membership_expiring`)).json.items as any[];

  it('opens one case on the expiry day, flags the membership as expiring today and resolves it on renewal', async () => {
    const plan = (await f.post('/membership-plans', { name: 'Short', priceMinor: '1000', validityDays: 2 })).json;
    const cust = await f.createCustomer('Expiring Eve');
    const sold = await f.post(`/customers/${cust}/memberships`, { planVersionId: plan.planVersionId, startAt: new Date().toISOString(), paymentMethod: 'cash' }, f.admin, idem());
    expect(sold.status, JSON.stringify(sold.json)).toBe(201);
    const m = sold.json;
    expect(m.autopayEnabled).toBe(false);
    expect(m.expiringToday).toBe(false);
    expect(await cases()).toHaveLength(0);

    // a few minutes before the end, on the expiry day (the venue day is Asia/Kolkata)
    clock.freeze(new Date(new Date(m.endsAt).getTime() - 5 * 60_000));
    const list = await f.get('/memberships?expiringWithinDays=0');
    expect(list.status, JSON.stringify(list.json)).toBe(200);
    const item = list.json.items.find((x: any) => x.id === m.id);
    expect(item).toMatchObject({ expiringToday: true, expiresAt: m.endsAt });
    expect((await f.get(`/customers/${cust}/memberships`)).json.items[0].expiringToday).toBe(true);
    const open = await cases();
    expect(open.filter((c) => c.membershipId === m.id)).toHaveLength(1);
    // reading again does not duplicate it, and the daily job entry point is idempotent
    await h.app.get(MembershipReminderService).sync(null);
    expect((await cases()).filter((c) => c.membershipId === m.id)).toHaveLength(1);

    const renew = await f.post(`/memberships/${m.id}/renew`, { expectedVersion: m.version, paymentMethod: 'cash' }, f.admin, idem());
    expect(renew.status, JSON.stringify(renew.json)).toBe(201);
    expect((await cases()).filter((c) => c.membershipId === m.id)).toHaveLength(0);
    expect((await cases('resolved')).find((c) => c.membershipId === m.id)?.resolution).toBe('renewed');
  });

  it('does not flag memberships ending later and resolves the case once the term has ended', async () => {
    const plan = (await f.post('/membership-plans', { name: 'Long', priceMinor: '1000', validityDays: 30 })).json;
    const c1 = await f.createCustomer('Far End');
    clock.freeze(null);
    const m = (await f.post(`/customers/${c1}/memberships`, { planVersionId: plan.planVersionId, startAt: new Date().toISOString(), paymentMethod: 'cash' }, f.admin, idem())).json;
    expect((await f.get('/memberships?expiringWithinDays=0')).json.items.some((x: any) => x.id === m.id)).toBe(false);
    clock.freeze(new Date(new Date(m.endsAt).getTime() - 60_000));
    expect((await cases()).some((c) => c.membershipId === m.id)).toBe(true);
    clock.freeze(new Date(new Date(m.endsAt).getTime() + 60_000));
    expect((await cases()).some((c) => c.membershipId === m.id)).toBe(false);
    expect((await cases('resolved')).find((c) => c.membershipId === m.id)?.resolution).toBe('expired');
  });
});
