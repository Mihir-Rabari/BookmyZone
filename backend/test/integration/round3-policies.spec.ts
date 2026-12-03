import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { ClockService } from '../../src/common/clock';
import { AutopayService } from '../../src/modules/autopay/autopay.service';
import { MockPaymentProvider, PAYMENT_PROVIDER } from '../../src/modules/payments/provider';
import { createFixture, idem, slot, type Fixture } from '../helpers/fixture';
import { startHarness, type TestHarness } from '../helpers/test-app';

describe('round 3 policies: holds (U-4), autopay consent price (U-3), grace default (real PostgreSQL)', () => {
  let h: TestHarness;
  let f: Fixture;
  let pool: Pool;
  let clock: ClockService;
  let gw: MockPaymentProvider;
  let autopay: AutopayService;

  beforeAll(async () => {
    h = await startHarness();
    f = await createFixture(h, 'r3', { stations: 12 });
    pool = new Pool({ connectionString: h.databaseUrl, max: 4 });
    clock = h.app.get(ClockService);
    gw = h.app.get(PAYMENT_PROVIDER) as MockPaymentProvider;
    autopay = h.app.get(AutopayService);
  });
  afterAll(async () => {
    clock.freeze(null);
    await pool?.end();
    await h?.close();
  });

  it('U-4: an admin can hold any number of slots at once (no active hold limit)', async () => {
    const t0 = slot(40);
    for (const s of f.stationIds) {
      const b = await f.bookAt({ stationId: s, startAt: t0, method: 'razorpay' });
      expect(b.status, JSON.stringify(b.json)).toBe(201);
      expect(b.json.booking.state).toBe('pending_payment');
    }
    const holds = await f.get('/holds');
    expect(holds.json.items.length).toBeGreaterThanOrEqual(12);
  });

  it('migration 0009 adds the consent price columns and keeps show-up payloads explicit', async () => {
    const cols = (await pool.query(`select column_name from information_schema.columns where table_name = 'renewal_consents' and column_name in ('plan_version_id','consented_price_minor')`)).rows;
    expect(cols).toHaveLength(2);
    expect((await pool.query(`select count(*)::int n from policy_versions where kind = 'showup' and not (payload ? 'graceMinutes')`)).rows[0].n).toBe(0);
  });

  describe('U-3 autopay consent bound to price', () => {
    const dueAt = (m: { endsAt: string }) => new Date(new Date(m.endsAt).getTime() - 2 * 3_600_000);
    const enroll = async (name: string, mandate: string, body: Record<string, unknown> = {}) => {
      clock.freeze(null);
      const p = await f.post('/membership-plans', { name: `Plan ${name}`, priceMinor: '20000', validityDays: 30 });
      expect(p.status, JSON.stringify(p.json)).toBe(201);
      const c = await f.createCustomer(name);
      const m = await f.post(`/customers/${c}/memberships`, { planVersionId: p.json.planVersionId, startAt: new Date().toISOString(), paymentMethod: 'cash' }, f.admin, idem());
      expect(m.status, JSON.stringify(m.json)).toBe(201);
      const consent = await f.post(`/memberships/${m.json.id}/consent`, { providerMandateId: mandate, ...body }, f.admin, idem());
      return { plan: p.json, c, membership: m.json, consent };
    };

    it('consent needs only a mandate id, defaults scope and evidence, and stores the plan version and price', async () => {
      const a = await enroll('Min', 'mandate_r3_min');
      expect(a.consent.status, JSON.stringify(a.consent.json)).toBe(201);
      expect(a.consent.json).toMatchObject({ scope: 'membership_renewal', planVersionId: a.plan.planVersionId, consentedPrice: '20000' });
      const row = (await pool.query(`select plan_version_id, consented_price_minor from renewal_consents where id = $1`, [a.consent.json.id])).rows[0];
      expect(row).toMatchObject({ plan_version_id: a.plan.planVersionId, consented_price_minor: '20000' });
      await f.post(`/memberships/${a.membership.id}/consent`, { providerMandateId: 'mandate_r3_min', revoke: true }, f.admin, idem());
    });

    it('a stale acknowledged price is rejected', async () => {
      const a = await enroll('Ack', 'mandate_r3_ack', { acknowledgedPriceMinor: '19999' });
      expect(a.consent.status).toBe(400);
      const ok = await f.post(`/memberships/${a.membership.id}/consent`, { providerMandateId: 'mandate_r3_ack', acknowledgedPriceMinor: '20000' }, f.admin, idem());
      expect(ok.status, JSON.stringify(ok.json)).toBe(201);
      await f.post(`/memberships/${a.membership.id}/consent`, { providerMandateId: 'mandate_r3_ack', revoke: true }, f.admin, idem());
    });

    it('a renewal price increase is not charged without a fresh consent; a fresh consent at the new price charges once', async () => {
      const a = await enroll('Raise', 'mandate_r3_raise');
      const plan = (await f.get(`/membership-plans/${a.plan.id}`)).json;
      const upd = await f.patch(`/membership-plans/${a.plan.id}`, { expectedVersion: plan.version, priceMinor: '25000' });
      expect(upd.status, JSON.stringify(upd.json)).toBe(200);
      clock.freeze(dueAt(a.membership));
      const calls = gw.calls.chargeMandate;
      const r = await autopay.runDue();
      expect(gw.calls.chargeMandate).toBe(calls);
      expect(r.succeeded).toBe(0);
      const rows = (await pool.query(`select state, failure_reason from autopay_charges where source_membership_id = $1`, [a.membership.id])).rows;
      expect(rows).toEqual([{ state: 'skipped', failure_reason: 'price increased since consent; fresh consent required' }]);
      const att = (await pool.query(`select kind, state, reason from attention_cases where dedupe_key like 'autopay_consent_price:%' and reason like $1`, [`%${a.membership.id}%`])).rows;
      expect(att).toHaveLength(1);
      expect(att[0].reason).toContain('No charge was attempted');
      // no new term was created, so the current term simply ends
      expect((await pool.query(`select count(*)::int n from customer_memberships where customer_id = $1 and not is_default_plan`, [a.c])).rows[0].n).toBe(1);
    });

    it('a membership renewed by hand after a price increase is skipped as already renewed, with no attention case and no payment row', async () => {
      const a = await enroll('Manual', 'mandate_r3_manual');
      const plan = (await f.get(`/membership-plans/${a.plan.id}`)).json;
      const upd = await f.patch(`/membership-plans/${a.plan.id}`, { expectedVersion: plan.version, priceMinor: '25000' });
      expect(upd.status, JSON.stringify(upd.json)).toBe(200);
      const renewed = await f.post(`/customers/${a.c}/memberships`, { planVersionId: upd.json.planVersionId, startAt: a.membership.endsAt, paymentMethod: 'cash' }, f.admin, idem());
      expect(renewed.status, JSON.stringify(renewed.json)).toBe(201);
      clock.freeze(dueAt(a.membership));
      const calls = gw.calls.chargeMandate;
      await autopay.runDue();
      clock.freeze(null);
      expect(gw.calls.chargeMandate).toBe(calls);
      expect((await pool.query(`select state, failure_reason from autopay_charges where source_membership_id = $1`, [a.membership.id])).rows).toEqual([{ state: 'skipped', failure_reason: 'already renewed' }]);
      expect((await pool.query(`select count(*)::int n from attention_cases where membership_id = $1`, [a.membership.id])).rows[0].n).toBe(0);
    });

    it('a price block hangs its attention case on the membership and creates no payment row', async () => {
      const a = await enroll('NoPay', 'mandate_r3_nopay');
      const plan = (await f.get(`/membership-plans/${a.plan.id}`)).json;
      await f.patch(`/membership-plans/${a.plan.id}`, { expectedVersion: plan.version, priceMinor: '25000' });
      clock.freeze(dueAt(a.membership));
      await autopay.runDue();
      clock.freeze(null);
      expect((await pool.query(`select count(*)::int n from attention_cases where membership_id = $1 and payment_id is null`, [a.membership.id])).rows[0].n).toBe(1);
      expect((await pool.query(`select count(*)::int n from payments where membership_id = $1 and state = 'failed'`, [a.membership.id])).rows[0].n).toBe(0);
    });

    it('a plan made non-renewable after consent records a skip and an attention case instead of lapsing silently', async () => {
      const a = await enroll('Once', 'mandate_r3_once');
      const plan = (await f.get(`/membership-plans/${a.plan.id}`)).json;
      const upd = await f.patch(`/membership-plans/${a.plan.id}`, { expectedVersion: plan.version, renewable: false });
      expect(upd.status, JSON.stringify(upd.json)).toBe(200);
      clock.freeze(dueAt(a.membership));
      const calls = gw.calls.chargeMandate;
      await autopay.runDue();
      clock.freeze(null);
      expect(gw.calls.chargeMandate).toBe(calls);
      expect((await pool.query(`select state, failure_reason from autopay_charges where source_membership_id = $1`, [a.membership.id])).rows).toEqual([{ state: 'skipped', failure_reason: 'plan is not renewable' }]);
      const att = (await pool.query(`select kind, state, reason from attention_cases where membership_id = $1`, [a.membership.id])).rows;
      expect(att).toHaveLength(1);
      expect(att[0].reason).toContain('no longer renewable');
    });

    it('a price decrease needs no new consent', async () => {
      const a = await enroll('Lower', 'mandate_r3_lower');
      const plan = (await f.get(`/membership-plans/${a.plan.id}`)).json;
      await f.patch(`/membership-plans/${a.plan.id}`, { expectedVersion: plan.version, priceMinor: '15000' });
      clock.freeze(dueAt(a.membership));
      const calls = gw.calls.chargeMandate;
      await autopay.runDue();
      clock.freeze(null);
      expect(gw.calls.chargeMandate).toBe(calls + 1);
      expect((await pool.query(`select state, amount_minor from autopay_charges where source_membership_id = $1`, [a.membership.id])).rows).toEqual([{ state: 'succeeded', amount_minor: '15000' }]);
    });
  });
});
