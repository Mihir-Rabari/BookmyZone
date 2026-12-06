import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { ClockService } from '../../src/common/clock';
import { createFixture, idem, slot, type Fixture } from '../helpers/fixture';
import { startHarness, type TestHarness } from '../helpers/test-app';
import { days, grantBalance, seedGrant } from '../helpers/benefits';

const plus = (d: Date, min: number) => new Date(d.getTime() + min * 60_000);
const floor15 = (d: Date) => new Date(Math.floor(d.getTime() / 900_000) * 900_000);
const pctRule = (basisPoints: number) => ({ ruleKind: 'discount', effect: { type: 'percent', basisPoints } });
const fixedRule = (amountMinor: string) => ({ ruleKind: 'discount', effect: { type: 'fixed', amountMinor } });

describe('memberships, rule engine and loyalty over HTTP (real PostgreSQL)', () => {
  let h: TestHarness;
  let f: Fixture;
  let pool: Pool;
  let clock: ClockService;
  let gta: string;
  let fifa: string;
  let premium: any;
  let freePlan: any;

  beforeAll(async () => {
    h = await startHarness();
    f = await createFixture(h, 'ml', { stations: 3 });
    pool = new Pool({ connectionString: h.databaseUrl, max: 3 });
    clock = h.app.get(ClockService);
    for (const [name, set] of [['GTA6', (id: string) => (gta = id)], ['FIFA', (id: string) => (fifa = id)]] as const) {
      const g = await f.post('/games', { name, pricingMode: 'free', compatibleStationIds: f.stationIds });
      expect(g.status, JSON.stringify(g.json)).toBe(201);
      set(g.json.id);
    }
  });
  afterAll(async () => {
    clock.freeze(null);
    await pool?.end();
    await h?.close();
  });

  const customer = (n: string) => f.createCustomer(n);
  const sell = (customerId: string, planVersionId: string, extra: object = {}, key = idem()) =>
    f.post(`/customers/${customerId}/memberships`, { planVersionId, startAt: new Date().toISOString(), paymentMethod: 'cash', ...extra }, f.admin, key);
  const rewards = async (customerId: string) => (await f.get(`/customers/${customerId}/rewards`)).json;

  describe('plans, default plan and versions', () => {
    it('validates rule ASTs (unknown operators, executable payloads, unsupported kinds) with field errors', async () => {
      const bad = await f.post('/membership-plans', { name: 'Bad', rules: [{ ruleKind: 'discount', effect: { type: 'percent', basisPoints: 500 }, predicate: { exec: 'process.exit(1)' } }] });
      expect(bad.status).toBe(400);
      expect(bad.json.fieldErrors[0].path).toBe('rules.0.predicate');
      const included = await f.post('/membership-plans', { name: 'Inc', rules: [{ ruleKind: 'included', effect: { minutes: 60, sessions: 2 } }] });
      expect(included.status).toBe(400);
      const paidNoValidity = await f.post('/membership-plans', { name: 'P', priceMinor: '100' });
      expect(paidNoValidity.status).toBe(400);
      expect((await f.post('/membership-plans', { name: 'Extra', unknownField: 1 })).status).toBe(400);
    });

    it('assigns the default plan transactionally at customer creation and lazily for older customers; only one default', async () => {
      const early = f.customerId; // created before any default plan existed
      const res = await f.post('/membership-plans', { name: 'Free', isDefault: true });
      expect(res.status, JSON.stringify(res.json)).toBe(201);
      freePlan = res.json;
      expect((await f.post('/membership-plans', { name: 'Free 2', isDefault: true })).status).toBe(400);
      expect((await f.post('/membership-plans', { name: 'Paid default', isDefault: true, priceMinor: '5', validityDays: 3 })).status).toBe(400);
      const fresh = await customer('Fresh');
      const list = await f.get(`/customers/${fresh}/memberships`);
      expect(list.json.items).toHaveLength(1);
      expect(list.json.items[0]).toMatchObject({ isDefaultPlan: true, state: 'active', endsAt: null, planName: 'Free', planVersionId: freePlan.planVersionId });
      expect((await f.get(`/customers/${early}/memberships`)).json.items).toHaveLength(0);
      const q = await f.quote({ stationId: f.stationIds[0]!, startAt: slot(5), customerId: early });
      expect(q.status).toBe(201);
      expect((await f.get(`/customers/${early}/memberships`)).json.items).toHaveLength(1); // assigned once, idempotently
      await f.quote({ stationId: f.stationIds[0]!, startAt: slot(5), customerId: early });
      expect((await f.get(`/customers/${early}/memberships`)).json.items).toHaveLength(1);
      expect((await f.patch(`/membership-plans/${freePlan.id}`, { expectedVersion: freePlan.version, isDefault: false })).status).toBe(422);
      expect((await f.post(`/membership-plans/${freePlan.id}/archive`, { expectedVersion: freePlan.version })).status).toBe(422);
    });

    it('plan versions are immutable: edits create a new version, existing memberships and quotes keep theirs', async () => {
      const created = await f.post('/membership-plans', {
        name: 'Premium', priceMinor: '50000', validityDays: 30, priority: 10,
        rules: [{ ruleKind: 'access', effect: { type: 'grant', exclusive: true }, predicate: { eq: { field: 'gameId', value: gta } } }, pctRule(1000)],
      });
      expect(created.status, JSON.stringify(created.json)).toBe(201);
      premium = created.json;
      expect(premium).toMatchObject({ versionNo: 1, priceMinor: '50000', validityDays: 30 });
      const c = await customer('Vera');
      const bought = await sell(c, premium.planVersionId);
      expect(bought.status, JSON.stringify(bought.json)).toBe(201);
      expect(bought.json).toMatchObject({ state: 'active', planVersionId: premium.planVersionId, versionNo: 1 });
      // 10% off a 60 min booking (15000) = 13500; quote made BEFORE the plan change
      const t0 = slot(8);
      const q1 = await f.quote({ stationId: f.stationIds[0]!, startAt: t0, customerId: c, gameId: gta });
      expect(q1.status, JSON.stringify(q1.json)).toBe(201);
      expect(q1.json.total.amountMinor).toBe('13500');
      expect(q1.json.eligibleBenefits[0]).toMatchObject({ mode: 'single', planVersionIds: [premium.planVersionId] });
      expect(q1.json.eligibleBenefits[0].membershipDiscount.amountMinor).toBe('1500');
      expect(q1.json.lines[0]).toMatchObject({ amount: { amountMinor: '15000' }, discount: { amountMinor: '1500' } });

      const upd = await f.patch(`/membership-plans/${premium.id}`, {
        expectedVersion: premium.version,
        rules: [{ ruleKind: 'access', effect: { type: 'grant', exclusive: true }, predicate: { eq: { field: 'gameId', value: gta } } }, pctRule(2000)],
      });
      expect(upd.status, JSON.stringify(upd.json)).toBe(200);
      expect(upd.json).toMatchObject({ versionNo: 2 });
      expect(upd.json.planVersionId).not.toBe(premium.planVersionId);
      expect((await f.patch(`/membership-plans/${premium.id}`, { expectedVersion: premium.version, name: 'x' })).status).toBe(409); // stale
      const old = await f.get(`/customers/${c}/memberships`);
      expect(old.json.items.find((m: any) => !m.isDefaultPlan)).toMatchObject({ planVersionId: premium.planVersionId, versionNo: 1 });
      // the old quote still books at the preserved price (customer keeps v1 = 10%)
      const booked = await f.book(q1.json.quoteId, q1.json.total.amountMinor, 'cash');
      expect(booked.status, JSON.stringify(booked.json)).toBe(201);
      expect(booked.json.booking.total.amountMinor).toBe('13500');
      // a new quote for the same customer still evaluates v1 (their version), not the newer 20% rules
      const q2 = await f.quote({ stationId: f.stationIds[1]!, startAt: t0, customerId: c, gameId: gta });
      expect(q2.json.total.amountMinor).toBe('13500');
      // selling a stale version is refused; the latest sells at the new rules
      const stale = await sell(await customer('Stan'), premium.planVersionId);
      expect(stale.status).toBe(409);
      expect(stale.json.details.currentPlanVersionId).toBe(upd.json.planVersionId);
      premium = upd.json;
      const c2 = await customer('Newer');
      expect((await sell(c2, premium.planVersionId)).status).toBe(201);
      const q3 = await f.quote({ stationId: f.stationIds[1]!, startAt: slot(9), customerId: c2, gameId: gta });
      expect(q3.json.total.amountMinor).toBe('12000'); // 20%
    });

    it('preview explains applied/rejected rules and line allocations without changing anything', async () => {
      const r = await f.post(`/membership-plans/${premium.id}/preview`, { bookingContext: { stationId: f.stationIds[0], players: 2, gameId: gta, startAt: slot(12).toISOString(), durationMinutes: 60 } });
      expect(r.status, JSON.stringify(r.json)).toBe(200);
      expect(r.json.access.allowed).toBe(true);
      expect(r.json.total.amountMinor).toBe('12000');
      expect(r.json.originalTotal.amountMinor).toBe('15000');
      expect(r.json.appliedRules.length).toBeGreaterThan(0);
      expect(r.json.lines[0]).toMatchObject({ originalMinor: 15000, payableMinor: 12000 });
      const staff = await f.post(`/membership-plans/${premium.id}/preview`, { bookingContext: { stationId: f.stationIds[0], players: 2, startAt: slot(12).toISOString(), durationMinutes: 60 } }, f.venueAdmin);
      expect(staff.status).toBe(200); // a venue admin may read membership rules
    });
  });

  describe('access gate (policies 1, 6, 9)', () => {
    it('restricted resource needs an eligible membership; discounts and rewards do not bypass it', async () => {
      const c = await customer('NoPlan');
      await seedGrant(pool, f.v, c, 60, days(60));
      const denied = await f.quote({ stationId: f.stationIds[0]!, startAt: slot(14), customerId: c, gameId: gta });
      expect(denied.status).toBe(403);
      expect(denied.json.code).toBe('PREMIUM_ACCESS_REQUIRED');
      expect(denied.json.details.reason).toBe('membership_required');
      // a reward selection does not bypass access
      const withReward = await f.post('/quotes', { customerId: c, stationId: f.stationIds[0], players: 2, gameId: gta, startAt: slot(14).toISOString(), durationMinutes: 60, rewardSelection: { minutes: 30 } });
      expect(withReward.status).toBe(403);
      // an unrestricted game is open to the default plan
      expect((await f.quote({ stationId: f.stationIds[0]!, startAt: slot(14), customerId: c, gameId: fifa })).status).toBe(201);
    });

    it('a compound exclusive rule (station type + single player + game) only restricts that exact context', async () => {
      const solo = await f.post('/membership-plans', { name: 'Solo', priceMinor: '100', validityDays: 30, rules: [{ ruleKind: 'access', effect: { type: 'grant', exclusive: true }, predicate: { all: [{ eq: { field: 'stationTypeId', value: f.typeId } }, { eq: { field: 'players', value: 1 } }, { eq: { field: 'gameId', value: fifa } }] } }] });
      expect(solo.status, JSON.stringify(solo.json)).toBe(201);
      const c = await customer('SoloCust');
      const start = slot(16);
      const q = (players: number, gameId?: string) => f.post('/quotes', { customerId: c, stationId: f.stationIds[0], players, startAt: start.toISOString(), durationMinutes: 60, ...(gameId ? { gameId } : {}) });
      expect((await q(1, fifa)).json.code).toBe('PREMIUM_ACCESS_REQUIRED'); // exact context: restricted
      expect((await q(2, fifa)).status).toBe(201); // two players: not restricted
      expect((await q(1)).status).toBe(201); // no game: not restricted
      expect((await sell(c, solo.json.planVersionId)).status).toBe(201);
      expect((await q(1, fifa)).status).toBe(201); // eligible membership grants it
    });

    it('explicit deny wins over a premium grant', async () => {
      const deny = await f.post('/membership-plans', { name: 'Restricted', priceMinor: '100', validityDays: 30, priority: 5, rules: [{ ruleKind: 'access', effect: { type: 'deny' }, predicate: { eq: { field: 'gameId', value: gta } } }] });
      expect(deny.status).toBe(201);
      const c = await customer('Denied');
      expect((await sell(c, premium.planVersionId)).status).toBe(201);
      expect((await f.quote({ stationId: f.stationIds[0]!, startAt: slot(15), customerId: c, gameId: gta })).status).toBe(201);
      expect((await sell(c, deny.json.planVersionId)).status).toBe(201);
      const r = await f.quote({ stationId: f.stationIds[0]!, startAt: slot(15), customerId: c, gameId: gta });
      expect(r.status).toBe(403);
      expect(r.json.details.reason).toBe('denied');
    });

    it('membership must cover the whole interval, including a shifted one (policy 9)', async () => {
      const c = await customer('Edge');
      const sold = await sell(c, premium.planVersionId);
      const endsAt = new Date(sold.json.endsAt);
      const start = plus(floor15(endsAt), -30); // 30 minutes before expiry, 60 minute booking runs past it
      const partial = await f.quote({ stationId: f.stationIds[0]!, startAt: start, customerId: c, gameId: gta });
      expect(partial.status).toBe(422);
      expect(partial.json.code).toBe('MEMBERSHIP_INTERVAL_INVALID');
      // a booking fully inside the term is fine, but shifting it across the expiry is rejected (no silent repricing)
      const inside = await f.bookAt({ stationId: f.stationIds[0]!, startAt: plus(floor15(endsAt), -150), customerId: c, gameId: gta });
      expect(inside.status, JSON.stringify(inside.json)).toBe(201);
      const b = inside.json.booking;
      const shift = await f.post(`/bookings/${b.id}/shift`, { startAt: plus(new Date(b.current.startAt), 120).toISOString(), expectedVersion: b.version, reason: 'later' }, f.admin, idem());
      expect(shift.status, JSON.stringify(shift.json)).toBe(422);
      expect(shift.json.code).toBe('MEMBERSHIP_INTERVAL_INVALID');
      const after = await f.get(`/bookings/${b.id}`);
      expect(after.json).toMatchObject({ shiftCount: 0, version: b.version, current: b.current }); // untouched
      // adjusting the arrival to a later time that runs past the term is rejected the same way
      const other = await f.bookAt({ stationId: f.stationIds[1]!, startAt: plus(floor15(endsAt), -150), customerId: c, gameId: gta });
      expect(other.status, JSON.stringify(other.json)).toBe(201);
      clock.freeze(plus(floor15(endsAt), -10));
      const adj = await f.post(`/bookings/${other.json.booking.id}/adjust-arrival`, { actualArrivalAt: plus(floor15(endsAt), -10).toISOString(), expectedVersion: other.json.booking.version, reason: 'late' }, f.admin, idem());
      clock.freeze(null);
      expect(adj.status, JSON.stringify(adj.json)).toBe(422);
      expect(adj.json.code).toBe('MEMBERSHIP_INTERVAL_INVALID');
      expect((await f.get(`/bookings/${other.json.booking.id}`)).json.adjustments).toHaveLength(0);
      const inShift = await f.post(`/bookings/${b.id}/shift`, { startAt: plus(new Date(b.current.startAt), 30).toISOString(), expectedVersion: b.version, reason: 'slightly later' }, f.admin, idem());
      expect(inShift.status, JSON.stringify(inShift.json)).toBe(200); // still inside the membership term
    });
  });

  describe('deterministic stacking (policy 1)', () => {
    it('stackable plans combine; a better non-stackable plan wins; traces explain the choice', async () => {
      const mk = async (name: string, stackable: boolean, rules: object[]) => (await f.post('/membership-plans', { name, priceMinor: '100', validityDays: 30, stackable, rules })).json;
      const s1 = await mk('S1', true, [pctRule(500)]);
      const s2 = await mk('S2', true, [fixedRule('500')]);
      const n1 = await mk('N1', false, [pctRule(1200)]);
      const c = await customer('Stacker');
      await sell(c, s1.planVersionId);
      await sell(c, s2.planVersionId);
      const stacked = await f.quote({ stationId: f.stationIds[2]!, startAt: slot(20), customerId: c });
      expect(stacked.status).toBe(201);
      expect(stacked.json.eligibleBenefits[0].mode).toBe('stacked');
      expect(stacked.json.eligibleBenefits[0].planVersionIds.sort()).toEqual([s1.planVersionId, s2.planVersionId].sort());
      expect(stacked.json.total.amountMinor).toBe('13775'); // 15000 - 500 fixed, then 5% of 14500 = 725
      await sell(c, n1.planVersionId);
      const single = await f.quote({ stationId: f.stationIds[2]!, startAt: slot(20), customerId: c });
      expect(single.json.eligibleBenefits[0]).toMatchObject({ mode: 'single', planVersionIds: [n1.planVersionId] });
      expect(single.json.total.amountMinor).toBe('13200');
      expect(single.json.eligibleBenefits[0].trace.some((t: any) => t.kind === 'stacking')).toBe(true);
    });

    it('overlapping duplicate sales are refused and sales are idempotent', async () => {
      const p = (await f.post('/membership-plans', { name: 'OnceOnly', priceMinor: '100', validityDays: 30 })).json;
      const c = await customer('Dup');
      const key = idem();
      const startAt = new Date().toISOString();
      const a = await sell(c, p.planVersionId, { startAt }, key);
      const replay = await sell(c, p.planVersionId, { startAt }, key);
      expect(replay.json.id).toBe(a.json.id);
      expect(replay.headers.get('idempotency-replayed')).toBe('true');
      const mismatch = await sell(c, p.planVersionId, { startAt, paymentMethod: 'upi' }, key);
      expect(mismatch.status).toBe(409);
      expect(mismatch.json.code).toBe('IDEMPOTENCY_MISMATCH');
      const dup = await sell(c, p.planVersionId);
      expect(dup.status).toBe(422);
      expect(dup.json.code).toBe('INVALID_TRANSITION');
      const payments = await pool.query(`select count(*)::int n from payments where membership_id = $1`, [a.json.id]);
      expect(payments.rows[0].n).toBe(1);
    });
  });

  describe('renewal and consent', () => {
    it('renew creates a new term on the latest version; consent needs a mandate; cancel-renewal keeps the paid term', async () => {
      const p = (await f.post('/membership-plans', { name: 'Renewable', priceMinor: '2000', validityDays: 10 })).json;
      const c = await customer('Renewer');
      const m = (await sell(c, p.planVersionId)).json;
      const renewed = await f.post(`/memberships/${m.id}/renew`, { expectedVersion: m.version }, f.admin, idem());
      expect(renewed.status, JSON.stringify(renewed.json)).toBe(201);
      expect(new Date(renewed.json.startsAt).toISOString()).toBe(m.endsAt); // starts when the paid term ends
      expect(renewed.json.state).toBe('upcoming');
      const again = await f.post(`/memberships/${m.id}/renew`, { expectedVersion: m.version + 1 }, f.admin, idem());
      expect(again.status).toBe(422); // already renewed (overlap guard)
      const consent = await f.post(`/memberships/${m.id}/consent`, { providerMandateId: 'mandate_123', scope: 'autopay', evidenceRef: 'ticket-9' }, f.admin, idem());
      expect(consent.status, JSON.stringify(consent.json)).toBe(201);
      expect(consent.json).toMatchObject({ providerMandateId: 'mandate_123', revokedAt: null });
      const other = (await sell(await customer('Other'), p.planVersionId)).json;
      const steal = await f.post(`/memberships/${other.id}/consent`, { providerMandateId: 'mandate_123', scope: 'autopay', evidenceRef: 'x' }, f.admin, idem());
      expect(steal.status).toBe(400);
      const cur = (await f.get(`/customers/${c}/memberships`)).json.items.find((x: any) => x.id === m.id);
      expect(cur.renewalConsentId).toBe(consent.json.id);
      const cancelled = await f.post(`/memberships/${m.id}/cancel-renewal`, { expectedVersion: cur.version });
      expect(cancelled.status, JSON.stringify(cancelled.json)).toBe(200);
      expect(cancelled.json).toMatchObject({ renewalConsentId: null });
      expect(cancelled.json.endsAt).toBe(m.endsAt); // paid term continues
      const row = await pool.query(`select revoked_at from renewal_consents where provider_mandate_id = 'mandate_123'`);
      expect(row.rows[0].revoked_at).not.toBeNull();
    });
  });

  describe('loyalty: earn, reserve, consume, release, forfeit (policies 3, 5, 6, 7)', () => {
    let programId: string;
    let c: string;
    const bookWithReward = async (customerId: string, startAt: Date, minutes: number, rewardMinutes: number, method: 'cash' | 'razorpay' = 'cash', stationId = f.stationIds[0]!, gameId?: string) => {
      const q = await f.post('/quotes', { customerId, stationId, players: 2, startAt: startAt.toISOString(), durationMinutes: minutes, ...(gameId ? { gameId } : {}), ...(rewardMinutes ? { rewardSelection: { minutes: rewardMinutes } } : {}) });
      if (q.status !== 201) return { q, b: undefined as any };
      const b = await f.book(q.json.quoteId, q.json.total.amountMinor, method);
      return { q, b };
    };

    it('earns once after completion on paid reserved minutes, idempotently, with the append-only ledger', async () => {
      const p = await f.post('/loyalty/pools', { name: '60 earns 30', thresholdHours: 1, rewardHours: 0.5, expiryDays: 30 });
      expect(p.status, JSON.stringify(p.json)).toBe(201);
      programId = p.json.id;
      expect((await f.post('/loyalty/pools', { name: 'bad', thresholdHours: 0, rewardHours: 1 })).status).toBe(400);
      c = await customer('Earner');
      const t0 = slot(40);
      const { b } = await bookWithReward(c, t0, 60, 0);
      expect(b.status, JSON.stringify(b.json)).toBe(201);
      const booking = b.json.booking;
      // nothing is earned before completion
      expect((await rewards(c)).grants).toHaveLength(0);
      clock.freeze(plus(t0, 2));
      const ci = await f.post(`/bookings/${booking.id}/check-in`, { actualArrivalAt: plus(t0, 2).toISOString(), expectedVersion: booking.version }, f.admin, idem());
      expect(ci.status, JSON.stringify(ci.json)).toBe(200);
      expect((await rewards(c)).grants).toHaveLength(0); // still nothing while live
      clock.freeze(plus(t0, 90)); // 30 minutes of unpaid overrun
      const key = idem();
      const done = await f.post(`/sessions/${ci.json.session.id}/complete`, { actualEndAt: plus(t0, 90).toISOString(), expectedVersion: ci.json.session.version }, f.admin, key);
      expect(done.status, JSON.stringify(done.json)).toBe(200);
      expect(done.json.ledger).toMatchObject({ consumedRewardMinutes: 0, creditedPaidMinutes: 60 }); // reserved 60, NOT the 90 actual
      expect(done.json.ledger.earnedGrants).toHaveLength(1);
      expect(done.json.ledger.earnedGrants[0].minutes).toBe(30);
      const replay = await f.post(`/sessions/${ci.json.session.id}/complete`, { actualEndAt: plus(t0, 90).toISOString(), expectedVersion: ci.json.session.version }, f.admin, key);
      expect(replay.status).toBe(200);
      const other = await f.post(`/sessions/${ci.json.session.id}/complete`, { actualEndAt: plus(t0, 90).toISOString(), expectedVersion: ci.json.session.version }, f.admin, idem());
      expect(other.status).toBe(200);
      clock.freeze(null);
      const r = await rewards(c);
      expect(r.grants).toHaveLength(1);
      expect(r.balances).toMatchObject({ availableMinutes: 30, reservedMinutes: 0 });
      const ledger = (await f.get(`/customers/${c}/ledger`)).json.items;
      expect(ledger.filter((x: any) => x.kind === 'earn' && x.minutesDelta === 30)).toHaveLength(1);
      expect(ledger.filter((x: any) => x.kind === 'earn')).toHaveLength(2); // credit marker (0) + grant (+30): never duplicated
      await expect(pool.query(`update benefit_ledger set minutes_delta = 999`)).rejects.toThrow(/append-only/);
      await expect(pool.query(`delete from benefit_ledger`)).rejects.toThrow(/append-only/);
      const grant = r.grants[0].id;
      await expect(pool.query(`insert into benefit_ledger (venue_id, customer_id, grant_id, kind, minutes_delta, idempotency_key) values ($1,$2,$3,'adjust',-9999,'overspend-probe')`, [f.v, c, grant])).rejects.toThrow(/overspent/);
    });

    it('reserves at booking (price shows the explicit paid/reward split), refuses overspend, releases on cancellation', async () => {
      const t1 = slot(60);
      const { q, b } = await bookWithReward(c, t1, 60, 30);
      expect(q.status, JSON.stringify(q.json)).toBe(201);
      expect(q.json.total.amountMinor).toBe('7500');
      expect(q.json.lines[0]).toMatchObject({ paidMinutes: 30, rewardMinutes: 30, amount: { amountMinor: '15000' }, discount: { amountMinor: '7500' } });
      expect(b.status, JSON.stringify(b.json)).toBe(201);
      expect(b.json.booking).toMatchObject({ rewardMinutes: 30, total: { amountMinor: '7500' } });
      expect(b.json.booking.payment.captured.amountMinor).toBe('7500');
      expect(await rewards(c)).toMatchObject({ balances: { availableMinutes: 0, reservedMinutes: 30 } });
      const over = await f.post('/quotes', { customerId: c, stationId: f.stationIds[1], players: 2, startAt: slot(61).toISOString(), durationMinutes: 60, rewardSelection: { minutes: 15 } });
      expect(over.status).toBe(409);
      expect(over.json.code).toBe('REWARD_BALANCE_CONFLICT');
      expect((await f.post('/quotes', { customerId: c, stationId: f.stationIds[1], players: 2, startAt: slot(61).toISOString(), durationMinutes: 60, rewardSelection: { minutes: 90 } })).status).toBe(400);

      const prev = await f.post(`/bookings/${b.json.booking.id}/cancel-preview`, { reason: 'changed mind' });
      expect(prev.json.rewardImpact).toMatchObject({ reservedRewardMinutes: 30, releasableMinutes: 30, expiredMinutes: 0 });
      expect(prev.json.refund.amountMinor).toBe('7500');
      const cancel = await f.post(`/bookings/${b.json.booking.id}/cancel`, { expectedVersion: b.json.booking.version, previewId: prev.json.previewId, reason: 'changed mind' }, f.admin, idem());
      expect(cancel.status, JSON.stringify(cancel.json)).toBe(200);
      expect(cancel.json.rewards).toMatchObject({ releasedMinutes: 30, expiredMinutes: 0 });
      expect(cancel.json.refund).toMatchObject({ requiredMinor: '7500', state: 'processed' });
      expect(await rewards(c)).toMatchObject({ balances: { availableMinutes: 30, reservedMinutes: 0 } });
      const kinds = (await f.get(`/customers/${c}/ledger`)).json.items.map((x: any) => x.kind);
      expect(kinds).toEqual(expect.arrayContaining(['reserve', 'release']));
      // a cancelled booking never earns playing-time rewards
      expect((await pool.query(`select count(*)::int n from benefit_ledger where booking_id = $1 and kind = 'earn'`, [b.json.booking.id])).rows[0].n).toBe(0);
      expect((await pool.query(`select paid_minutes from loyalty_pool_progress where customer_id = $1`, [c])).rows).toEqual([{ paid_minutes: 60 }]);
    });

    it('completion CONSUMES the reservation (not a new redemption) and only paid minutes credit progress', async () => {
      const t2 = slot(80);
      const { b } = await bookWithReward(c, t2, 60, 30);
      expect(b.status, JSON.stringify(b.json)).toBe(201);
      clock.freeze(plus(t2, 1));
      const ci = await f.post(`/bookings/${b.json.booking.id}/check-in`, { actualArrivalAt: plus(t2, 1).toISOString(), expectedVersion: b.json.booking.version }, f.admin, idem());
      clock.freeze(plus(t2, 61));
      const done = await f.post(`/sessions/${ci.json.session.id}/complete`, { actualEndAt: plus(t2, 61).toISOString(), expectedVersion: ci.json.session.version }, f.admin, idem());
      clock.freeze(null);
      expect(done.status, JSON.stringify(done.json)).toBe(200);
      // 30 reward minutes consumed; the other 30 are PAID minutes and credit the program (window already issued once)
      expect(done.json.ledger).toMatchObject({ consumedRewardMinutes: 30, creditedPaidMinutes: 30, earnedGrants: [] });
      expect(await rewards(c)).toMatchObject({ balances: { availableMinutes: 0, reservedMinutes: 0 } });
      const prog = await pool.query(`select coalesce(sum(paid_minutes), 0)::int as paid from loyalty_pool_progress where customer_id = $1`, [c]);
      expect(prog.rows[0].paid).toBe(90); // 60 earlier + 30 paid now (the 30 reward minutes never count)
      const res = await pool.query(`select state from reward_reservations where booking_id = $1`, [b.json.booking.id]);
      expect(res.rows.map((x) => x.state)).toEqual(['consumed']);
    });

    it('a confirmed no-show forfeits reserved reward minutes as a separate ledger event', async () => {
      const cn = await customer('NoShow');
      const g = await seedGrant(pool, f.v, cn, 30, days(30));
      const t3 = slot(100);
      const { b } = await bookWithReward(cn, t3, 60, 30, 'cash', f.stationIds[1]);
      expect(b.status, JSON.stringify(b.json)).toBe(201);
      clock.freeze(plus(t3, 20));
      const ns = await f.post(`/bookings/${b.json.booking.id}/no-show`, { expectedVersion: b.json.booking.version, reason: 'did not come' }, f.admin, idem());
      clock.freeze(null);
      expect(ns.status, JSON.stringify(ns.json)).toBe(200);
      expect(ns.json.forfeiture).toMatchObject({ reward: 'forfeited', forfeitedRewardMinutes: 30 });
      expect(await grantBalance(pool, g)).toBe(0); // minutes never come back
      const kinds = (await pool.query(`select kind, minutes_delta from benefit_ledger where grant_id = $1`, [g])).rows;
      expect(kinds.map((x) => x.kind).sort()).toEqual(['earn', 'forfeit', 'reserve']);
      expect(kinds.find((x) => x.kind === 'forfeit').minutes_delta).toBe(0);
      expect((await pool.query(`select state from reward_reservations where grant_id = $1`, [g])).rows[0].state).toBe('forfeited');
    });

    it('expired grants cannot be redeemed, do not revive on release, and boundary validity covers the whole interval', async () => {
      const ce = await customer('Expiry');
      const t4 = slot(120);
      // valid only until 5 minutes before the booking ends: not eligible
      await seedGrant(pool, f.v, ce, 30, plus(t4, 55));
      const tooShort = await f.post('/quotes', { customerId: ce, stationId: f.stationIds[2], players: 2, startAt: t4.toISOString(), durationMinutes: 60, rewardSelection: { minutes: 30 } });
      expect(tooShort.status).toBe(409);
      expect(tooShort.json.code).toBe('REWARD_BALANCE_CONFLICT');
      // valid exactly through the end: eligible
      const edge = await seedGrant(pool, f.v, ce, 30, plus(t4, 60));
      const ok = await bookWithReward(ce, t4, 60, 30, 'cash', f.stationIds[2]);
      expect(ok.b.status, JSON.stringify(ok.b.json)).toBe(201);
      expect(await grantBalance(pool, edge)).toBe(0);
      // the grant lapses before the booking is cancelled: the minutes must not come back
      await pool.query(`update reward_grants set expires_at = now() - interval '1 minute' where id = $1`, [edge]);
      const prev = await f.post(`/bookings/${ok.b.json.booking.id}/cancel-preview`, {});
      expect(prev.json.rewardImpact).toMatchObject({ reservedRewardMinutes: 30, releasableMinutes: 0, expiredMinutes: 30 });
      const cancel = await f.post(`/bookings/${ok.b.json.booking.id}/cancel`, { expectedVersion: ok.b.json.booking.version, previewId: prev.json.previewId, reason: 'x' }, f.admin, idem());
      expect(cancel.json.rewards).toMatchObject({ releasedMinutes: 0, expiredMinutes: 30 });
      expect(await grantBalance(pool, edge)).toBe(0);
      const lapsed = (await rewards(ce)).grants.find((x: any) => x.id === edge);
      expect(lapsed).toMatchObject({ expired: true, availableMinutes: 0, reservedMinutes: 0 });
      expect((await pool.query(`select kind from benefit_ledger where grant_id = $1 order by created_at, id`, [edge])).rows.map((x) => x.kind).sort()).toEqual(['earn', 'expire', 'release', 'reserve']);
    });

    it('reservations are released when a pending-payment hold expires', async () => {
      const ch = await customer('Hold');
      const g = await seedGrant(pool, f.v, ch, 30, days(40));
      const t5 = slot(140);
      const { b } = await bookWithReward(ch, t5, 60, 30, 'razorpay');
      expect(b.status, JSON.stringify(b.json)).toBe(201);
      expect(b.json.booking.state).toBe('pending_payment');
      expect(await grantBalance(pool, g)).toBe(0);
      clock.freeze(new Date(Date.now() + 11 * 60_000)); // hold is 10 minutes
      const trigger = await f.bookAt({ stationId: f.stationIds[1]!, startAt: slot(141) }); // creating a booking sweeps due holds
      clock.freeze(null);
      expect(trigger.status, JSON.stringify(trigger.json)).toBe(201);
      expect((await f.get(`/bookings/${b.json.booking.id}`)).json.state).toBe('expired');
      expect(await grantBalance(pool, g)).toBe(30);
    });

    it('coverage per game restricts which rewards apply to a booking', async () => {
      // Window programs are retired, so a legacy program and version are inserted directly: rewards it already granted keep their coverage.
      const prog = (await pool.query(`insert into loyalty_programs (org_id, venue_id, name) values ($1,$2,'FIFA only') returning id`, [f.tenant.org.id, f.v])).rows[0].id as string;
      const ver = (await pool.query(`insert into loyalty_versions (venue_id, program_id, version_no, threshold_minutes, reward_minutes, period_days, expiry_days, predicate, coverage, effective_at) values ($1,$2,1,60,30,30,30,'{"all":[]}', $3, now()) returning id`, [f.v, prog, JSON.stringify({ games: [fifa] })])).rows[0].id as string;
      const cov = { json: { programVersionId: ver } };
      const cc = await customer('Coverage');
      const g = await seedGrant(pool, f.v, cc, 30, days(40));
      await pool.query(`update reward_grants set loyalty_version_id = $1 where id = $2`, [cov.json.programVersionId, g]);
      const no = await f.post('/quotes', { customerId: cc, stationId: f.stationIds[0], players: 2, startAt: slot(160).toISOString(), durationMinutes: 60, rewardSelection: { minutes: 30 } });
      expect(no.status).toBe(201); // no game used: coverage restricts games only when one is used
      const other = (await f.post('/games', { name: 'Other', pricingMode: 'free', compatibleStationIds: f.stationIds })).json.id as string;
      const wrongGame = await f.post('/quotes', { customerId: cc, stationId: f.stationIds[0], players: 2, gameId: other, startAt: slot(160).toISOString(), durationMinutes: 60, rewardSelection: { minutes: 30 } });
      expect(wrongGame.status).toBe(409);
      const right = await f.post('/quotes', { customerId: cc, stationId: f.stationIds[0], players: 2, gameId: fifa, startAt: slot(160).toISOString(), durationMinutes: 60, rewardSelection: { minutes: 30 } });
      expect(right.status, JSON.stringify(right.json)).toBe(201);
      expect(right.json.total.amountMinor).toBe('7500');
    });

    it('accumulation-window programs are retired: they cannot be created, edited or restored and nothing earns from them', async () => {
      const body = { name: 'Long haul', thresholdMinutes: 180, rewardMinutes: 90, periodDays: 30, expiryDays: 60 };
      const created = await f.post('/loyalty-programs', body);
      expect(created.status, JSON.stringify(created.json)).toBe(422);
      expect(created.json.code).toBe('RESOURCE_INACTIVE');
      const prog = (await pool.query(`insert into loyalty_programs (org_id, venue_id, name) values ($1,$2,'Legacy') returning id, version`, [f.tenant.org.id, f.v])).rows[0];
      await pool.query(`insert into loyalty_versions (venue_id, program_id, version_no, threshold_minutes, reward_minutes, period_days, expiry_days, predicate, coverage, effective_at) values ($1,$2,1,60,30,30,30,'{"all":[]}','{}', now())`, [f.v, prog.id]);
      expect((await f.patch(`/loyalty-programs/${prog.id}`, { expectedVersion: Number(prog.version), name: 'Renamed' })).status).toBe(422);
      expect((await f.post(`/loyalty-programs/${prog.id}/restore`, { expectedVersion: Number(prog.version) })).status).toBe(422);
      expect((await f.get(`/loyalty-programs/${prog.id}`)).status).toBe(200); // still readable
      const ci = await customer('Retired');
      const t0 = slot(180);
      const { b } = await bookWithReward(ci, t0, 120, 0, 'cash', f.stationIds[2]);
      expect(b.status, JSON.stringify(b.json)).toBe(201);
      clock.freeze(plus(t0, 1));
      const chk = await f.post(`/bookings/${b.json.booking.id}/check-in`, { actualArrivalAt: plus(t0, 1).toISOString(), expectedVersion: b.json.booking.version }, f.admin, idem());
      clock.freeze(plus(t0, 121));
      const done = await f.post(`/sessions/${chk.json.session.id}/complete`, { actualEndAt: plus(t0, 121).toISOString(), expectedVersion: chk.json.session.version }, f.admin, idem());
      clock.freeze(null);
      expect(done.status, JSON.stringify(done.json)).toBe(200);
      expect((await pool.query(`select count(*)::int n from benefit_progress where customer_id = $1`, [ci])).rows[0].n).toBe(0); // no program window opened
    });

    it('manual adjustments are idempotent, audited and can never drive a grant below zero', async () => {
      const ca = await customer('Adjust');
      const g = await seedGrant(pool, f.v, ca, 30, days(30));
      const key = idem();
      const up = await f.post(`/customers/${ca}/rewards/adjust`, { grantId: g, minutesDelta: 15, reason: 'goodwill' }, f.admin, key);
      expect(up.status, JSON.stringify(up.json)).toBe(201);
      expect(up.json).toMatchObject({ applied: true, balance: 45 });
      const replay = await f.post(`/customers/${ca}/rewards/adjust`, { grantId: g, minutesDelta: 15, reason: 'goodwill' }, f.admin, key);
      expect(replay.json).toMatchObject({ balance: 45 });
      expect(await grantBalance(pool, g)).toBe(45);
      const down = await f.post(`/customers/${ca}/rewards/adjust`, { grantId: g, minutesDelta: -100, reason: 'too much' }, f.admin, idem());
      expect(down.status).toBe(409);
      expect(down.json.code).toBe('REWARD_BALANCE_CONFLICT');
      expect((await f.post(`/customers/${ca}/rewards/adjust`, { grantId: g, minutesDelta: 0, reason: 'x' }, f.admin, idem())).status).toBe(400);
      const audit = await pool.query(`select count(*)::int n from audit_events where action = 'loyalty.adjusted' and entity_id = $1`, [g]);
      expect(audit.rows[0].n).toBe(1);
      expect(programId).toBeTruthy();
    });
  });
});
