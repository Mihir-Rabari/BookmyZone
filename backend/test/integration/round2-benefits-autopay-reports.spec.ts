import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { ClockService } from '../../src/common/clock';
import { AutopayService } from '../../src/modules/autopay/autopay.service';
import { JobSchedulerService } from '../../src/modules/jobs/job-scheduler.service';
import { JobsService } from '../../src/modules/jobs/jobs.service';
import { DailyReportsService } from '../../src/modules/reports/daily-reports.service';
import { MockPaymentProvider, PAYMENT_PROVIDER } from '../../src/modules/payments/provider';
import { createFixture, idem, slot, type Fixture } from '../helpers/fixture';
import { startHarness, type TestHarness } from '../helpers/test-app';

const plus = (d: Date, min: number) => new Date(d.getTime() + min * 60_000);

describe('round 2: included membership benefits, autopay, scheduled daily reports (real PostgreSQL, mock gateway)', () => {
  let h: TestHarness;
  let f: Fixture;
  let pool: Pool;
  let clock: ClockService;
  let gw: MockPaymentProvider;
  let hours = 20;

  beforeAll(async () => {
    h = await startHarness();
    f = await createFixture(h, 'r2', { stations: 6 });
    pool = new Pool({ connectionString: h.databaseUrl, max: 4 });
    clock = h.app.get(ClockService);
    gw = h.app.get(PAYMENT_PROVIDER) as MockPaymentProvider;
  });
  afterAll(async () => {
    clock.freeze(null);
    await pool?.end();
    await h?.close();
  });

  const sell = (customerId: string, planVersionId: string, key = idem()) =>
    f.post(`/customers/${customerId}/memberships`, { planVersionId, startAt: new Date().toISOString(), paymentMethod: 'cash' }, f.admin, key);
  const usage = async (customerId: string) =>
    (await pool.query(`select unit, amount, covered_minutes, state from included_usage where customer_id = $1 order by created_at, id`, [customerId])).rows as { unit: string; amount: number; covered_minutes: number; state: string }[];
  const quote = (customerId: string, stationId: string, startAt: Date, minutes = 60) => f.quote({ stationId, startAt, minutes, customerId });

  describe('included minutes and sessions (U-5 default)', () => {
    let plan: any;
    let c: string;

    it('[A-15][M03] is shown in plan preview and in quotes, applied before rewards, and priced proportionally', async () => {
      const created = await f.post('/membership-plans', { name: 'Inc90', priceMinor: '1000', validityDays: 30, rules: [{ ruleKind: 'included', effect: { minutes: 90 } }] });
      expect(created.status, JSON.stringify(created.json)).toBe(201);
      plan = created.json;
      const prev = await f.post(`/membership-plans/${plan.id}/preview`, { bookingContext: { stationId: f.stationIds[0], players: 2, startAt: slot(hours).toISOString(), durationMinutes: 60 } });
      expect(prev.status, JSON.stringify(prev.json)).toBe(200);
      expect(prev.json.included).toMatchObject({ coveredMinutes: 60, availability: [{ unit: 'minutes', allowance: 90, used: 0, remaining: 90 }] });

      c = await f.createCustomer('Included');
      const before = await quote(c, f.stationIds[0]!, slot(hours++));
      expect(before.json.total.amountMinor).toBe('15000'); // not a member yet
      expect((await sell(c, plan.planVersionId)).status).toBe(201);
      const q = await quote(c, f.stationIds[0]!, slot(hours++));
      expect(q.status, JSON.stringify(q.json)).toBe(201);
      expect(q.json.total.amountMinor).toBe('0');
      expect(q.json.lines[0]).toMatchObject({ paidMinutes: 0, rewardMinutes: 0, includedMinutes: 60 });
      expect(q.json.eligibleBenefits[0].included).toMatchObject({ minutes: 60, availability: [{ remaining: 90 }] });
    });

    it('[A-15] reserves at booking, counts reserved usage against the window, and prices the remainder', async () => {
      const t1 = slot(hours++);
      const b1 = await f.bookAt({ stationId: f.stationIds[0]!, startAt: t1, customerId: c });
      expect(b1.status, JSON.stringify(b1.json)).toBe(201);
      expect(b1.json.booking).toMatchObject({ state: 'confirmed', includedMinutes: 60 });
      expect(await usage(c)).toEqual([{ unit: 'minutes', amount: 60, covered_minutes: 60, state: 'reserved' }]);
      const q2 = await quote(c, f.stationIds[1]!, slot(hours++));
      expect(q2.json.lines[0]).toMatchObject({ includedMinutes: 30, paidMinutes: 30 });
      expect(q2.json.total.amountMinor).toBe('7500');
      // a reward cannot exceed what the included minutes leave open
      const tooMuch = await f.post('/quotes', { customerId: c, stationId: f.stationIds[1], players: 2, startAt: slot(hours++).toISOString(), durationMinutes: 60, rewardSelection: { minutes: 45 } });
      expect(tooMuch.status).toBe(400);
    });

    it('[A-15] cancellation restores the allowance and the cancel preview shows it', async () => {
      const t = slot(hours++);
      const b = await f.bookAt({ stationId: f.stationIds[2]!, startAt: t, minutes: 30, customerId: c });
      expect(b.status, JSON.stringify(b.json)).toBe(201);
      expect(b.json.booking.includedMinutes).toBe(30);
      expect((await quote(c, f.stationIds[3]!, slot(hours++))).json.lines[0].includedMinutes).toBe(0); // 90 of 90 reserved
      const prev = await f.post(`/bookings/${b.json.booking.id}/cancel-preview`, { reason: 'changed' });
      expect(prev.json.includedImpact.restoredOnCancel).toEqual([expect.objectContaining({ unit: 'minutes', amount: 30, state: 'reserved' })]);
      const cancel = await f.post(`/bookings/${b.json.booking.id}/cancel`, { expectedVersion: b.json.booking.version, previewId: prev.json.previewId, reason: 'changed' }, f.admin, idem());
      expect(cancel.status, JSON.stringify(cancel.json)).toBe(200);
      expect(cancel.json.includedReleased).toMatchObject({ minutes: 30 });
      expect((await quote(c, f.stationIds[3]!, slot(hours++))).json.lines[0].includedMinutes).toBe(30);
      // replayed cancel releases nothing twice
      expect((await usage(c)).map((u) => u.state)).toEqual(['reserved', 'released']);
    });

    it('[A-15] completion consumes (once) and keeps the minutes counted; included minutes never earn loyalty progress', async () => {
      const cc = await f.createCustomer('Completer');
      expect((await sell(cc, plan.planVersionId)).status).toBe(201);
      const t = slot(hours++);
      const b = await f.bookAt({ stationId: f.stationIds[4]!, startAt: t, customerId: cc });
      expect(b.status, JSON.stringify(b.json)).toBe(201);
      clock.freeze(plus(t, 1));
      const ci = await f.post(`/bookings/${b.json.booking.id}/check-in`, { actualArrivalAt: plus(t, 1).toISOString(), expectedVersion: b.json.booking.version }, f.admin, idem());
      expect(ci.status, JSON.stringify(ci.json)).toBe(200);
      clock.freeze(plus(t, 61));
      const key = idem();
      const body = { actualEndAt: plus(t, 61).toISOString(), expectedVersion: ci.json.session.version };
      const done = await f.post(`/sessions/${ci.json.session.id}/complete`, body, f.admin, key);
      clock.freeze(null);
      expect(done.status, JSON.stringify(done.json)).toBe(200);
      expect(done.json.ledger.consumedIncluded).toMatchObject({ minutes: 60, coveredMinutes: 60 });
      expect(done.json.ledger.creditedPaidMinutes).toBe(0);
      expect((await usage(cc)).map((u) => u.state)).toEqual(['consumed']);
      const replay = await f.post(`/sessions/${ci.json.session.id}/complete`, body, f.admin, key);
      expect(replay.status).toBe(200);
      expect((await usage(cc)).map((u) => u.state)).toEqual(['consumed']);
      expect((await quote(cc, f.stationIds[0]!, slot(hours++))).json.lines[0].includedMinutes).toBe(30); // consumed still counts
    });

    it('a confirmed no-show forfeits the reservation without returning it', async () => {
      const cc = await f.createCustomer('NoShow');
      expect((await sell(cc, plan.planVersionId)).status).toBe(201);
      const t = slot(hours++);
      const b = await f.bookAt({ stationId: f.stationIds[5]!, startAt: t, customerId: cc });
      expect(b.status, JSON.stringify(b.json)).toBe(201);
      clock.freeze(plus(t, 40));
      const ns = await f.post(`/bookings/${b.json.booking.id}/no-show`, { expectedVersion: b.json.booking.version, reason: 'did not come' }, f.admin, idem());
      clock.freeze(null);
      expect(ns.status, JSON.stringify(ns.json)).toBe(200);
      expect(ns.json.forfeiture.includedForfeited).toMatchObject({ minutes: 60 });
      expect((await usage(cc)).map((u) => u.state)).toEqual(['forfeited']);
      expect((await quote(cc, f.stationIds[0]!, slot(hours++))).json.lines[0].includedMinutes).toBe(30);
    });

    it('an included SESSION covers a whole booking for one unit, per window', async () => {
      const p = await f.post('/membership-plans', { name: 'Sess1', priceMinor: '500', validityDays: 60, rules: [{ ruleKind: 'included', effect: { sessions: 1, windowDays: 30 } }] });
      expect(p.status, JSON.stringify(p.json)).toBe(201);
      const cs = await f.createCustomer('Sess');
      expect((await sell(cs, p.json.planVersionId)).status).toBe(201);
      const b = await f.bookAt({ stationId: f.stationIds[0]!, startAt: slot(hours++), minutes: 120, customerId: cs });
      expect(b.status, JSON.stringify(b.json)).toBe(201);
      expect(b.json.booking).toMatchObject({ includedMinutes: 120 });
      expect(b.json.booking.total.amountMinor).toBe('0');
      expect(await usage(cs)).toEqual([{ unit: 'sessions', amount: 1, covered_minutes: 120, state: 'reserved' }]);
      const next = await quote(cs, f.stationIds[1]!, slot(hours++));
      expect(next.json.lines[0].includedMinutes).toBe(0);
      expect(next.json.total.amountMinor).toBe('15000');
    });

    it('rejects a booking when a stale quote no longer fits the remaining allowance (no overspend)', async () => {
      const cs = await f.createCustomer('Stale');
      expect((await sell(cs, plan.planVersionId)).status).toBe(201);
      const qa = await quote(cs, f.stationIds[0]!, slot(hours++));
      const qb = await quote(cs, f.stationIds[1]!, slot(hours++));
      expect(qa.json.lines[0].includedMinutes).toBe(60);
      expect(qb.json.lines[0].includedMinutes).toBe(60); // both quoted against the same 90 minutes
      expect((await f.book(qa.json.quoteId, qa.json.total.amountMinor)).status).toBe(201);
      const second = await f.book(qb.json.quoteId, qb.json.total.amountMinor);
      expect(second.status).toBe(409);
      expect(second.json.code).toBe('INCLUDED_BALANCE_CONFLICT');
      expect(await usage(cs)).toHaveLength(1);
    });
  });

  describe('autopay (U-3 default, pending owner confirmation)', () => {
    let autopay: AutopayService;
    let planVersionId: string;
    beforeAll(async () => {
      autopay = h.app.get(AutopayService);
      const p = await f.post('/membership-plans', { name: 'Auto', priceMinor: '20000', validityDays: 30 });
      expect(p.status, JSON.stringify(p.json)).toBe(201);
      planVersionId = p.json.planVersionId;
    });
    afterAll(() => {
      gw.declineMandateCharges = null;
      clock.freeze(null);
    });

    const enroll = async (name: string, mandate: string) => {
      clock.freeze(null);
      const c = await f.createCustomer(name);
      const m = await sell(c, planVersionId);
      expect(m.status, JSON.stringify(m.json)).toBe(201);
      const consent = await f.post(`/memberships/${m.json.id}/consent`, { providerMandateId: mandate, scope: 'membership_renewal', evidenceRef: `form-${mandate}` }, f.admin, idem());
      expect(consent.status, JSON.stringify(consent.json)).toBe(201);
      return { c, membership: m.json, consent: consent.json };
    };
    const dueAt = (m: { endsAt: string }) => new Date(new Date(m.endsAt).getTime() - 2 * 3_600_000);
    const charges = async (membershipId: string) => (await pool.query(`select * from autopay_charges where source_membership_id = $1`, [membershipId])).rows;
    const terms = async (customerId: string) => (await pool.query(`select state, starts_at, ends_at, renewal_consent_id from customer_memberships where customer_id = $1 and not is_default_plan order by starts_at`, [customerId])).rows;

    it('[M06] does nothing before the term is due and never charges a membership without consent', async () => {
      const a = await enroll('NotDue', 'mandate_not_due');
      const calls = gw.calls.chargeMandate;
      const r = await autopay.runDue();
      expect(r.considered).toBe(0);
      expect(await charges(a.membership.id)).toHaveLength(0);
      expect(gw.calls.chargeMandate).toBe(calls);
      // keep this membership out of the later due-date tests
      await f.post(`/memberships/${a.membership.id}/consent`, { providerMandateId: 'mandate_not_due', scope: 'membership_renewal', evidenceRef: 'x', revoke: true }, f.admin, idem());
    });

    it('[M06][A-17] charges a due, consented membership once per period through the payment intent path, even under parallel runs', async () => {
      const a = await enroll('Due', 'mandate_due');
      clock.freeze(dueAt(a.membership));
      const calls = gw.calls.chargeMandate;
      const runs = await Promise.all(Array.from({ length: 6 }, () => autopay.runDue()));
      expect(runs.reduce((n, r) => n + r.succeeded, 0)).toBeGreaterThanOrEqual(1); // a run that waited on the claim lock also observes the finished charge
      expect(gw.calls.chargeMandate).toBe(calls + 1);
      const rows = await charges(a.membership.id);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ state: 'succeeded', attempts: 1, amount_minor: '20000' });
      const t = await terms(a.c);
      expect(t).toHaveLength(2);
      expect(t[1]).toMatchObject({ state: 'upcoming', renewal_consent_id: a.consent.id }); // the new term starts at the old term's end and keeps the consent
      const pays = (await pool.query(`select state, method, amount_minor from payments where membership_id = $1`, [rows[0].new_membership_id])).rows;
      expect(pays).toEqual([{ state: 'captured', method: 'upi', amount_minor: '20000' }]);
      // the autopay capture goes through the shared capture path, so the receipt is issued in the same transaction as the payment
      const docs = (await pool.query(`select i.kind, i.number from invoices i join payments p on p.id = i.payment_id where p.membership_id = $1`, [rows[0].new_membership_id])).rows;
      expect(docs).toHaveLength(1);
      expect(docs[0]).toMatchObject({ kind: 'receipt' });
      const intent = (await pool.query(`select kind, state from payment_intents where payment_order_id = $1`, [rows[0].payment_order_id])).rows;
      expect(intent).toEqual([{ kind: 'order', state: 'succeeded' }]);
      // later runs, and a run after the new term was created, charge nothing more
      await autopay.runDue();
      expect(gw.calls.chargeMandate).toBe(calls + 1);
      const list = await f.get(`/memberships/${a.membership.id}/autopay`);
      expect(list.status, JSON.stringify(list.json)).toBe(200);
      expect(list.json).toMatchObject({ autopayActive: true, items: [{ state: 'succeeded', amount: { amountMinor: '20000' } }] });
      clock.freeze(null);
    });

    it('[M06][A-17] a declined charge fails once: no retry, successor withdrawn, attention case opened, no money recorded as captured', async () => {
      const a = await enroll('Declined', 'mandate_declined');
      clock.freeze(dueAt(a.membership));
      gw.declineMandateCharges = 'insufficient funds';
      const calls = gw.calls.chargeMandate;
      const r = await autopay.runDue();
      expect(r.failed).toBe(1);
      expect((await autopay.runDue()).failed).toBe(0);
      gw.declineMandateCharges = null;
      expect((await autopay.runDue()).succeeded).toBe(0); // never retried without a fresh admin action
      clock.freeze(null);
      expect(gw.calls.chargeMandate).toBe(calls + 1);
      const rows = await charges(a.membership.id);
      expect(rows[0]).toMatchObject({ state: 'failed', failure_reason: 'insufficient funds' });
      expect((await terms(a.c)).map((t) => t.state)).toEqual(['active', 'cancelled']);
      const att = (await pool.query(`select kind, state, reason from attention_cases where dedupe_key = $1`, [`autopay_failed:${rows[0].id}`])).rows;
      expect(att).toHaveLength(1);
      expect(att[0].reason).toContain('not be retried automatically');
      expect((await pool.query(`select state from payments where membership_id = $1`, [rows[0].new_membership_id])).rows).toEqual([{ state: 'failed' }]);
      const order = (await pool.query(`select state from payment_orders where id = $1`, [rows[0].payment_order_id])).rows[0];
      expect(order.state).toBe('failed');
      // an admin renews explicitly (fresh action) and that still works
      const renew = await f.post(`/memberships/${a.membership.id}/renew`, { expectedVersion: Number((await f.get(`/customers/${a.c}/memberships`)).json.items.find((m: any) => m.id === a.membership.id).version), paymentMethod: 'cash' }, f.admin, idem());
      expect(renew.status, JSON.stringify(renew.json)).toBe(201);
    });

    it('[M06][A-17] consent revocation stops charging, including a charge prepared but not yet sent', async () => {
      const a = await enroll('Revoked', 'mandate_revoked');
      const calls = gw.calls.chargeMandate;
      const rev = await f.post(`/memberships/${a.membership.id}/consent`, { providerMandateId: 'mandate_revoked', scope: 'membership_renewal', evidenceRef: 'x', revoke: true }, f.admin, idem());
      expect(rev.status, JSON.stringify(rev.json)).toBe(201);
      clock.freeze(dueAt(a.membership));
      await autopay.runDue();
      expect(await charges(a.membership.id)).toHaveLength(0);

      // second customer: prepared, then revoked before the gateway phase
      const b = await enroll('RevokedLate', 'mandate_revoked_late');
      const chargeId = await autopay.prepare(b.membership.id);
      expect(chargeId).toBeNull(); // not due yet
      clock.freeze(dueAt(b.membership));
      const id = (await autopay.prepare(b.membership.id))!;
      expect(id).toBeTruthy();
      expect((await terms(b.c)).map((t) => t.state)).toEqual(['active', 'pending_payment']);
      await f.post(`/memberships/${b.membership.id}/consent`, { providerMandateId: 'mandate_revoked_late', scope: 'membership_renewal', evidenceRef: 'x', revoke: true }, f.admin, idem());
      const out = await autopay.execute(id);
      clock.freeze(null);
      expect(out).toMatchObject({ state: 'skipped' });
      expect(gw.calls.chargeMandate).toBe(calls);
      expect((await terms(b.c)).map((t) => t.state)).toEqual(['active', 'cancelled']);
      expect((await f.get(`/memberships/${b.membership.id}/autopay`)).json.autopayActive).toBe(false);
    });

    it('[M06][A-17] a lost gateway response is resolved by looking the order up: the customer is charged once', async () => {
      const a = await enroll('Lost', 'mandate_lost');
      clock.freeze(dueAt(a.membership));
      gw.loseNextMandateResponse = true;
      const calls = gw.calls.chargeMandate;
      const first = await autopay.runDue();
      expect(first.open).toBe(1);
      expect((await charges(a.membership.id))[0].state).toBe('charging');
      // the next run (after the in-flight window) finds the captured payment on the order instead of charging again
      await pool.query(`update autopay_charges set updated_at = now() - interval '5 minutes' where source_membership_id = $1`, [a.membership.id]);
      const second = await autopay.runDue();
      clock.freeze(null);
      expect(second.succeeded).toBe(1);
      expect(gw.calls.chargeMandate).toBe(calls + 1);
      expect((await charges(a.membership.id))[0]).toMatchObject({ state: 'succeeded', attempts: 2 });
      expect((await pool.query(`select count(*)::int n from payments where membership_id = $1 and state = 'captured'`, [(await charges(a.membership.id))[0].new_membership_id])).rows[0].n).toBe(1);
    });

  });

  describe('scheduled daily reports', () => {
    let daily: DailyReportsService;
    const venue = () => ({ id: f.v, orgId: f.tenant.org.id, timezone: 'Asia/Kolkata', currency: 'INR' });
    const localToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
    // Noon (Asia/Kolkata, UTC+5:30, no DST) of the local day after today
    const nextLocalDayNoon = () => {
      const [y, m, d] = localToday().split('-').map(Number) as [number, number, number];
      return new Date(Date.UTC(y, m - 1, d + 1, 12, 0) - 5.5 * 3_600_000);
    };
    beforeAll(() => {
      daily = h.app.get(DailyReportsService);
    });

    it('[O07][A-24] persists one run per venue and local business date, idempotently, even for parallel generators', async () => {
      const date = localToday();
      const b = await f.bookAt({ stationId: f.stationIds[0]!, startAt: slot(hours++), method: 'cash', customerId: f.customerId });
      expect(b.status, JSON.stringify(b.json)).toBe(201);
      // the business day has not ended yet
      await expect(daily.generate(venue(), date)).rejects.toMatchObject({ code: 'INVALID_INTERVAL' });
      // freeze at noon of the next local day (a flat +26 h skipped a day when the suite ran after 22:00 IST)
      clock.freeze(nextLocalDayNoon());
      const outs = await Promise.all(Array.from({ length: 6 }, () => daily.runVenue(venue())));
      expect(outs.reduce((n, o) => n + o.created, 0)).toBe(1);
      const runs = (await pool.query(`select revision, status, business_date::text as d, checksum, row_count from report_runs where venue_id = $1 and business_date = $2 order by revision`, [f.v, date])).rows;
      expect(runs).toHaveLength(1);
      expect(runs[0]).toMatchObject({ revision: 1, status: 'succeeded' });
      expect((await daily.runVenue(venue())).unchanged).toBe(1); // same data: no new revision
      expect((await pool.query(`select count(*)::int n from report_runs where venue_id = $1 and business_date = $2`, [f.v, date])).rows[0].n).toBe(1);
    });

    it('[O07][A-24] a change after the day closed becomes the next revision; list and fetch return the stored content', async () => {
      const [first] = (await pool.query(`select id, business_date::text as d from report_runs where venue_id = $1 and business_date = $2 order by revision`, [f.v, localToday()])).rows;
      const exp = await f.post('/expenses', { category: 'snacks', businessDate: first.d, amount: { amountMinor: '5000', currency: 'INR' }, method: 'cash' });
      expect(exp.status, JSON.stringify(exp.json)).toBe(201);
      const r = await daily.runVenue(venue());
      expect(r.revised).toBe(1);
      const list = await f.get(`/report-runs?from=${first.d}&to=${first.d}`);
      expect(list.status, JSON.stringify(list.json)).toBe(200);
      expect(list.json.items.map((x: any) => x.revision).sort()).toEqual([1, 2]);
      const rev1 = await f.get(`/report-runs/${first.id}`);
      const rev2 = await f.get(`/report-runs/${list.json.items.find((x: any) => x.revision === 2).id}`);
      expect(rev1.status).toBe(200);
      expect(rev1.json).toMatchObject({ revision: 1, latestRevision: 2, reportType: 'daily_summary', businessDate: first.d });
      expect(rev1.json.content.sections.sales.totals.expenses.amountMinor).toBe('0');
      expect(rev2.json.content.sections.sales.totals.expenses.amountMinor).toBe('5000');
      expect(rev1.json.content.sections.sales.totals.collected.amountMinor).not.toBe('0'); // the cash booking
      expect(rev1.json.checksum).not.toBe(rev2.json.checksum);
      expect((await f.get(`/report-runs/${first.id}`, f.venueAdmin)).status).toBe(200); // report:read
      const otherVenue = await f.admin.get(`/api/v1/admin/venues/${f.tenant.venue2.id}/report-runs/${first.id}`);
      expect(otherVenue.status).toBe(404);
      clock.freeze(null);
    });
  });

  describe('job queue', () => {
    it('is driven by the job queue (autopay_renewal and report_daily jobs are scheduled and run)', async () => {
      const sched = h.app.get(JobSchedulerService);
      const jobs = h.app.get(JobsService);
      expect(await sched.enqueueRecurring()).toBeGreaterThan(0);
      await jobs.drain();
      const r = await pool.query(`select kind, state from job_runs where kind in ('autopay_renewal','report_daily') order by kind`);
      expect(r.rows).toEqual([{ kind: 'autopay_renewal', state: 'succeeded' }, { kind: 'report_daily', state: 'succeeded' }]);
    });
  });
});
