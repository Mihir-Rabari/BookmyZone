import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { ClockService } from '../../src/common/clock';
import { TxService } from '../../src/common/db/tx';
import { BookingsService } from '../../src/modules/bookings/bookings.service';
import { createFixture, idem, slot, type Fixture } from '../helpers/fixture';
import { startHarness, type TestHarness } from '../helpers/test-app';

const plus = (d: Date, min: number) => new Date(d.getTime() + min * 60_000);

/** Fixes from the pricing round review: late UTR with benefits, one case per late payment, pending membership cancel and dates, bundle pool exclusions. */
describe('pricing round review fixes (real PostgreSQL)', () => {
  let h: TestHarness;
  let f: Fixture;
  let pool: Pool;
  let clock: ClockService;
  let seq = 0;

  beforeAll(async () => {
    h = await startHarness({ RAZORPAY_ENABLED: 'false', AUTOPAY_ENABLED: 'false' });
    f = await createFixture(h, 'rv-fix', { stations: 3 });
    pool = new Pool({ connectionString: h.databaseUrl, max: 3 });
    clock = h.app.get(ClockService);
  });
  afterAll(async () => { clock.freeze(null); await pool?.end(); await h?.close(); });

  describe('late UTR on an expired booking', () => {
    const expire = async (startAt: Date) => {
      clock.freeze(new Date(startAt.getTime() + 60_000));
      await h.app.get(TxService).run((tx) => h.app.get(BookingsService).expireDueHolds(tx, f.v));
      clock.freeze(new Date(startAt.getTime() - 30 * 60_000));
    };
    const confirm = (b: any, utr: string) => f.post(`/bookings/${b.id}/confirm-payment`, { expectedVersion: b.version, utr }, f.admin, idem());
    /** A UPI booking whose quote reserves 30 reward minutes (pool grant seeded for the customer). */
    const benefitBooking = async (stationId: string, t0: Date) => {
      const gameId = (await f.post('/games', { name: `lg-${seq++}`, pricingMode: 'free', compatibleStationIds: f.stationIds })).json.id as string;
      const poolId = (await f.post('/loyalty/pools', { name: `lp-${seq++}`, thresholdHours: 5, rewardHours: 1, includedGameIds: [gameId] })).json.id as string;
      const customerId = await f.createCustomer(`Benefit ${seq++}`);
      const key = `rv-late:${Math.random()}`;
      const g = await pool.query('insert into reward_grants (venue_id, customer_id, loyalty_pool_id, earned_minutes, expires_at, source_event_key) values ($1,$2,$3,60,$4,$5) returning id', [f.v, customerId, poolId, plus(t0, 60 * 24 * 30), key]);
      await pool.query("insert into benefit_ledger (venue_id, customer_id, grant_id, kind, minutes_delta, idempotency_key, reason) values ($1,$2,$3,'earn',60,$4,'test seed')", [f.v, customerId, g.rows[0].id, key]);
      const q = await f.post('/quotes', { customerId, stationId, gameId, players: 2, startAt: t0.toISOString(), durationMinutes: 60, rewardSelection: { minutes: 30 } });
      expect(q.status, JSON.stringify(q.json)).toBe(201);
      const r = await f.book(q.json.quoteId, q.json.total.amountMinor, 'upi');
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      expect((await pool.query(`select 1 from reward_reservations where booking_id = $1`, [r.json.booking.id])).rowCount).toBeGreaterThan(0);
      return r.json.booking;
    };
    const cases = async (bookingId: string) => (await f.get('/attention?state=open&kind=payment_for_released_booking')).json.items.filter((x: any) => x.bookingId === bookingId);

    it('does not re-confirm a booking whose quote used reward minutes: the payment is recorded and a case opens', async () => {
      const t0 = slot(400);
      const b = await benefitBooking(f.stationIds[0]!, t0);
      await expire(t0);
      const c = await confirm(b, 'RVBENEFIT01');
      expect(c.status, JSON.stringify(c.json)).toBe(200);
      expect(c.json.outcome).toBe('recorded_released');
      expect(c.json.booking.state).toBe('expired');
      expect((await pool.query(`select 1 from station_allocations where booking_id = $1 and active`, [b.id])).rowCount).toBe(0);
      expect(await cases(b.id)).toHaveLength(1);
      clock.freeze(null);
    });

    it('same quote without benefits still re-confirms when the station is free', async () => {
      const t0 = slot(410);
      const r = await f.bookAt({ stationId: f.stationIds[1]!, startAt: t0, method: 'upi' });
      const b = r.json.booking;
      await expire(t0);
      const c = await confirm(b, 'RVNOBENEF01');
      expect(c.json.outcome).toBe('confirmed');
      clock.freeze(null);
    });

    it('a second late payment on the same booking gets its own case', async () => {
      const t0 = slot(420);
      const b = await benefitBooking(f.stationIds[2]!, t0);
      await expire(t0);
      expect((await confirm(b, 'RVTWICE0001')).json.outcome).toBe('recorded_released');
      expect((await confirm(b, 'RVTWICE0002')).json.outcome).toBe('recorded_released');
      const open = await cases(b.id);
      expect(open).toHaveLength(2);
      expect(new Set(open.map((x: any) => x.paymentId)).size).toBe(2);
      clock.freeze(null);
    });
  });

  describe('unpaid UPI membership', () => {
    const plan = async (name: string, validityDays = 30) => (await f.post('/membership-plans', { name, priceMinor: '50000', validityDays, rules: [{ ruleKind: 'discount', effect: { type: 'percent', basisPoints: 5000 } }] })).json;
    const sell = async (customerId: string, planVersionId: string, startAt = new Date()) => {
      const r = await f.post(`/customers/${customerId}/memberships`, { planVersionId, startAt: startAt.toISOString(), paymentMethod: 'upi' }, f.admin, idem());
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      return r.json as any;
    };
    const openCase = async (id: string) => (await f.get('/attention?state=open&kind=membership_upi_unconfirmed')).json.items.filter((x: any) => x.membershipId === id);

    it('can be cancelled: closes the case, frees the plan for a new sale, and cancelling twice is a no-op', async () => {
      const p = await plan('RvCancel');
      const cust = await f.createCustomer('Rv Cancel');
      const m = await sell(cust, p.planVersionId);
      expect((await f.post(`/customers/${cust}/memberships`, { planVersionId: p.planVersionId, startAt: new Date().toISOString(), paymentMethod: 'upi' }, f.admin, idem())).status).toBeGreaterThanOrEqual(400); // blocked while pending
      expect(await openCase(m.id)).toHaveLength(1);
      const c = await f.post(`/memberships/${m.id}/cancel-pending`, { reason: 'never paid' }, f.admin, idem());
      expect(c.status, JSON.stringify(c.json)).toBe(200);
      expect(c.json.state).toBe('cancelled');
      expect(await openCase(m.id)).toHaveLength(0);
      expect((await pool.query(`select resolution from attention_cases where membership_id = $1`, [m.id])).rows[0].resolution).toBe('cancelled');
      expect((await f.post(`/memberships/${m.id}/cancel-pending`, {}, f.admin, idem())).json.state).toBe('cancelled');
      const again = await sell(cust, p.planVersionId); // same plan can be sold again
      expect(again.state).toBe('pending_payment');
      // a cancelled term can no longer be confirmed
      expect((await f.post(`/memberships/${m.id}/confirm-upi`, { utr: 'RVCANCEL001' }, f.admin, idem())).status).toBe(422);
    });

    it('cannot cancel an active membership', async () => {
      const p = await plan('RvActive');
      const m = await sell(await f.createCustomer('Rv Active'), p.planVersionId);
      expect((await f.post(`/memberships/${m.id}/confirm-upi`, { utr: 'RVACTIVE001' }, f.admin, idem())).status).toBe(200);
      const c = await f.post(`/memberships/${m.id}/cancel-pending`, {}, f.admin, idem());
      expect(c.status).toBe(422);
      expect(c.json.code).toBe('INVALID_TRANSITION');
    });

    it('confirmation after the start moves the term to the confirmation time and keeps its length', async () => {
      const p = await plan('RvShift', 10);
      const m = await sell(await f.createCustomer('Rv Shift'), p.planVersionId, new Date(Date.now() + 3_600_000));
      const confirmedAt = new Date(Date.now() + 3 * 86_400_000);
      clock.freeze(confirmedAt);
      const ok = await f.post(`/memberships/${m.id}/confirm-upi`, { utr: 'RVSHIFT0001' }, f.admin, idem());
      clock.freeze(null);
      expect(ok.status, JSON.stringify(ok.json)).toBe(200);
      expect(ok.json.state).toBe('active');
      const row = (await pool.query(`select starts_at, ends_at from customer_memberships where id = $1`, [m.id])).rows[0];
      expect(new Date(row.starts_at).getTime()).toBe(confirmedAt.getTime());
      expect(new Date(row.ends_at).getTime() - new Date(row.starts_at).getTime()).toBe(10 * 86_400_000);
    });

    it('a confirmation long after the original end still yields an active, full-length term', async () => {
      const p = await plan('RvLate', 2);
      const m = await sell(await f.createCustomer('Rv Late'), p.planVersionId, new Date(Date.now() + 3_600_000));
      const confirmedAt = new Date(Date.now() + 5 * 86_400_000);
      clock.freeze(confirmedAt);
      const ok = await f.post(`/memberships/${m.id}/confirm-upi`, { utr: 'RVLATE00001' }, f.admin, idem());
      clock.freeze(null);
      expect(ok.json.state).toBe('active');
      const row = (await pool.query(`select starts_at, ends_at from customer_memberships where id = $1`, [m.id])).rows[0];
      expect(new Date(row.ends_at).getTime()).toBe(confirmedAt.getTime() + 2 * 86_400_000);
    });
  });

  describe('bundle pool exclusions look at every member station', () => {
    it('a pool excluding the type of a non-anchor member neither earns nor redeems for the bundle', async () => {
      const typeX = (await f.post('/station-types', { name: `Couch-${seq}` })).json.id;
      const sx = (await f.post('/stations', { typeId: typeX, label: `X${seq++}`, maxPlayers: 4 })).json.id as string;
      const sA = f.stationIds[0]!;
      const anchor = [sA, sx].sort()[0]!;
      const nonAnchor = anchor === sA ? sx : sA;
      const nonAnchorType = nonAnchor === sx ? typeX : f.typeId;
      const bundle = await f.post('/bundles', { name: `Pair-${seq++}`, stationIds: [sA, sx], playerCount: 2, ratePerHourMinor: '20000', halfHourPriceMinor: '11000', allowAccessory: false, active: true });
      expect(bundle.status, JSON.stringify(bundle.json)).toBe(201);
      const mkGame = async () => (await f.post('/games', { name: `g-${seq++}`, pricingMode: 'free', compatibleStationIds: [sA, sx] })).json.id as string;
      const gEx = await mkGame();
      const gOpen = await mkGame();
      const mkPool = async (excl: string[], gameId: string) => (await f.post('/loyalty/pools', { name: `p-${seq++}`, thresholdHours: 1, rewardHours: 1, excludedStationTypeIds: excl, includedGameIds: [gameId] })).json.id as string;
      const excluding = await mkPool([nonAnchorType], gEx);
      const open = await mkPool([], gOpen);
      const customer = await f.createCustomer('Bundle Pool');
      const play = async (gameId: string, startAt: Date) => {
        const q = await f.post('/quotes', { customerId: customer, bundleId: bundle.json.id, players: 2, gameId, startAt: startAt.toISOString(), durationMinutes: 60 });
        expect(q.status, JSON.stringify(q.json)).toBe(201);
        const b = await f.book(q.json.quoteId, q.json.total.amountMinor);
        expect(b.status, JSON.stringify(b.json)).toBe(201);
        clock.freeze(plus(startAt, 1));
        const ci = await f.post(`/bookings/${b.json.booking.id}/check-in`, { actualArrivalAt: plus(startAt, 1).toISOString(), expectedVersion: b.json.booking.version }, f.admin, idem());
        expect(ci.status, JSON.stringify(ci.json)).toBe(200);
        clock.freeze(plus(startAt, 60));
        const done = await f.post(`/sessions/${ci.json.session.id}/complete`, { actualEndAt: plus(startAt, 60).toISOString(), expectedVersion: ci.json.session.version }, f.admin, idem());
        clock.freeze(null);
        expect(done.status, JSON.stringify(done.json)).toBe(200);
      };
      await play(gEx, slot(500));
      await play(gOpen, slot(510));
      // Pool progress is kept per month of play; read it as of the day the sessions were played, not the day the suite runs (these slots are ~21 days ahead and can fall in the next month).
      const sum = async (poolId: string) => {
        clock.freeze(plus(slot(510), 120));
        try { return ((await f.get(`/customers/${customer}/rewards`)).json.pools as any[]).find((x) => x.poolId === poolId); } finally { clock.freeze(null); }
      };
      expect(await sum(excluding)).toMatchObject({ hoursThisMonth: 0, freeHoursAvailable: 0 }); // excluded: nothing earned
      expect(await sum(open)).toMatchObject({ hoursThisMonth: 1, freeHoursAvailable: 1 });
      // Redemption: a grant of the excluding pool cannot be applied to the bundle.
      const key = `rv-seed:${Math.random()}`;
      const g = await pool.query('insert into reward_grants (venue_id, customer_id, loyalty_pool_id, earned_minutes, expires_at, source_event_key) values ($1,$2,$3,60,$4,$5) returning id', [f.v, customer, excluding, plus(new Date(), 60 * 24 * 30), key]);
      await pool.query("insert into benefit_ledger (venue_id, customer_id, grant_id, kind, minutes_delta, idempotency_key, reason) values ($1,$2,$3,'earn',60,$4,'test seed')", [f.v, customer, g.rows[0].id, key]);
      const q = await f.post('/quotes', { customerId: customer, bundleId: bundle.json.id, players: 2, gameId: gEx, startAt: slot(520).toISOString(), durationMinutes: 60, rewardSelection: { minutes: 60 } });
      expect(q.status, JSON.stringify(q.json)).toBe(409);
      expect(q.json.code).toBe('REWARD_BALANCE_CONFLICT');
    });
  });
  describe('bundle edits while bookings are open', () => {
    it('blocks player count and accessory permission changes, still allows price edits', async () => {
      const bundle = await f.post('/bundles', { name: `Guard-${seq++}`, stationIds: [f.stationIds[0]!, f.stationIds[1]!], playerCount: 2, ratePerHourMinor: '20000', halfHourPriceMinor: '11000', allowAccessory: true, active: true });
      expect(bundle.status, JSON.stringify(bundle.json)).toBe(201);
      const q = await f.post('/quotes', { customerId: f.customerId, bundleId: bundle.json.id, players: 2, startAt: slot(600).toISOString(), durationMinutes: 60 });
      expect(q.status, JSON.stringify(q.json)).toBe(201);
      expect((await f.book(q.json.quoteId, q.json.total.amountMinor)).status).toBe(201);
      const players = await f.patch(`/bundles/${bundle.json.id}`, { expectedVersion: 1, playerCount: 4 });
      expect(players.status).toBe(409);
      expect(players.json.code).toBe('CONFIG_BOOKING_CONFLICT');
      expect((await f.patch(`/bundles/${bundle.json.id}`, { expectedVersion: 1, allowAccessory: false })).json.code).toBe('CONFIG_BOOKING_CONFLICT');
      expect((await f.patch(`/bundles/${bundle.json.id}`, { expectedVersion: 1, playerCount: 2, allowAccessory: true, ratePerHourMinor: '21000' })).status).toBe(200);
    });
  });
});
