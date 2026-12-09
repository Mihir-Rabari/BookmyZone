import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { ClockService } from '../../src/common/clock';
import { localParts } from '../../src/common/time';
import { ConfigService } from '../../src/modules/config/config.service';
import { createFixture, idem, login, slot, type Fixture } from '../helpers/fixture';
import { seedTenant, startHarness, type TestHarness } from '../helpers/test-app';

const plus = (d: Date, min: number) => new Date(d.getTime() + min * 60_000);
const TZ = 'Asia/Kolkata';

/** UTC instant of a venue-local wall-clock time `days` calendar days from today. */
function localAt(days: number, hh: number, mm: number): Date {
  const today = localParts(new Date(), TZ).date;
  const d = new Date(Date.parse(`${today}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
  return new Date(Date.parse(`${d}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+05:30`));
}

describe('round 2: session and membership lists, audit filters, policy fields (real PostgreSQL)', () => {
  let h: TestHarness;
  let clock: ClockService;
  beforeAll(async () => {
    h = await startHarness();
    clock = h.app.get(ClockService);
  });
  afterAll(async () => {
    clock?.freeze(null);
    await h?.close();
  });

  describe('GET /sessions', () => {
    let f: Fixture;
    beforeAll(async () => { f = await createFixture(h, 'r2s', { stations: 2 }); });

    it('lists venue sessions with status, station, booking and local-date filters and cursor pagination', async () => {
      const [s1, s2] = f.stationIds as [string, string];
      const t0 = slot(6);
      const a = await f.bookAt({ stationId: s1, startAt: t0 });
      const b = await f.bookAt({ stationId: s2, startAt: t0 });
      expect(a.status).toBe(201);
      expect(b.status).toBe(201);
      clock.freeze(plus(t0, 2));
      const ca = await f.post(`/bookings/${a.json.booking.id}/check-in`, { actualArrivalAt: plus(t0, 2).toISOString(), expectedVersion: a.json.booking.version }, f.admin, idem());
      const cb = await f.post(`/bookings/${b.json.booking.id}/check-in`, { actualArrivalAt: plus(t0, 2).toISOString(), expectedVersion: b.json.booking.version }, f.admin, idem());
      expect(ca.status, JSON.stringify(ca.json)).toBe(200);
      expect(cb.status).toBe(200);
      clock.freeze(plus(t0, 50));
      const done = await f.post(`/sessions/${cb.json.session.id}/complete`, { actualEndAt: plus(t0, 50).toISOString(), expectedVersion: cb.json.session.version }, f.admin, idem());
      expect(done.status, JSON.stringify(done.json)).toBe(200);
      clock.freeze(null);

      const all = await f.get('/sessions');
      expect(all.status).toBe(200);
      expect(all.json.items).toHaveLength(2);
      expect(all.json.nextCursor).toBeNull();
      const liveItem = all.json.items.find((x: any) => x.id === ca.json.session.id);
      expect(liveItem).toMatchObject({
        state: 'live', bookingId: a.json.booking.id, bookingReference: a.json.booking.reference, stationId: s1, stationLabel: 'S1', customerId: f.customerId,
        scheduled: { startAt: plus(t0, 2).toISOString(), endAt: plus(t0, 62).toISOString() }, actualArrivalAt: plus(t0, 2).toISOString(), actualEndAt: null,
      });
      expect((await f.get('/sessions?status=live')).json.items.map((x: any) => x.id)).toEqual([ca.json.session.id]);
      expect((await f.get('/sessions?status=completed')).json.items.map((x: any) => x.id)).toEqual([cb.json.session.id]);
      expect((await f.get(`/sessions?stationId=${s2}`)).json.items.map((x: any) => x.id)).toEqual([cb.json.session.id]);
      expect((await f.get(`/sessions?bookingId=${a.json.booking.id}`)).json.items).toHaveLength(1);
      const day = localParts(plus(t0, 2), TZ).date;
      expect((await f.get(`/sessions?date=${day}`)).json.items).toHaveLength(2);
      expect((await f.get('/sessions?date=2001-01-01')).json.items).toHaveLength(0);

      const p1 = await f.get('/sessions?limit=1');
      expect(p1.json.items).toHaveLength(1);
      expect(p1.json.nextCursor).toBeTruthy();
      const p2 = await f.get(`/sessions?limit=1&cursor=${p1.json.nextCursor}`);
      expect(p2.json.items).toHaveLength(1);
      expect(p2.json.items[0].id).not.toBe(p1.json.items[0].id);
      expect(p2.json.nextCursor).toBeNull();

      // staff can read (booking:read)
      expect((await f.get('/sessions', f.venueAdmin)).status).toBe(200);
      for (const bad of ['status=open', 'stationId=nope', 'bookingId=1', 'date=2024-13-99', 'limit=0', 'cursor=%%%']) {
        const r = await f.get(`/sessions?${bad}`);
        expect(r.status, bad).toBe(400);
        expect(r.json.code).toBe('INVALID_INPUT');
      }
    });

    it('is venue scoped: another organization cannot list this venue', async () => {
      const other = await seedTenant(h, 'r2s-other', [{ role: 'org_admin', scope: 'org' }]);
      const oc = await login(h, other.users[0]!.email);
      expect((await oc.get(`${f.base}/sessions`)).status).toBe(404);
      const own = await oc.get(`/api/v1/admin/venues/${other.venue1.id}/sessions`);
      expect(own.status).toBe(200);
      expect(own.json.items).toHaveLength(0);
    });
  });

  describe('GET /memberships and GET /memberships/{id}', () => {
    let f: Fixture;
    beforeAll(async () => { f = await createFixture(h, 'r2m', { stations: 1 }); });

    it('lists with status, plan, customer and expiring filters; detail carries plan snapshot, usage and autopay consent', async () => {
      const gold = await f.post('/membership-plans', { name: 'Gold', priceMinor: '50000', validityDays: 30, rules: [{ ruleKind: 'discount', effect: { type: 'percent', basisPoints: 1000 } }] });
      expect(gold.status, JSON.stringify(gold.json)).toBe(201);
      const silver = await f.post('/membership-plans', { name: 'Silver', priceMinor: '100', validityDays: 365 });
      expect(silver.status).toBe(201);
      const bob = await f.createCustomer('Bob');
      const now = new Date();
      const m1 = await f.post(`/customers/${f.customerId}/memberships`, { planVersionId: gold.json.planVersionId, startAt: now.toISOString(), paymentMethod: 'cash' }, f.admin, idem());
      expect(m1.status, JSON.stringify(m1.json)).toBe(201);
      const m2 = await f.post(`/customers/${bob}/memberships`, { planVersionId: silver.json.planVersionId, startAt: plus(now, 3 * 1440).toISOString(), paymentMethod: 'cash' }, f.admin, idem());
      expect(m2.status).toBe(201);

      // the per-customer list is implemented (no 501)
      const per = await f.get(`/customers/${f.customerId}/memberships`);
      expect(per.status).toBe(200);
      expect(per.json.items.map((x: any) => x.id)).toEqual([m1.json.id]);

      const all = await f.get('/memberships');
      expect(all.status).toBe(200);
      expect(all.json.items.map((x: any) => x.id)).toEqual([m2.json.id, m1.json.id]);
      expect(all.json.items[1]).toMatchObject({ customerName: 'Asha', planName: 'Gold', state: 'active', priceMinor: '50000', priceCurrency: 'INR' });
      expect((await f.get('/memberships?status=active')).json.items.map((x: any) => x.id)).toEqual([m1.json.id]);
      expect((await f.get('/memberships?status=upcoming')).json.items.map((x: any) => x.id)).toEqual([m2.json.id]);
      expect((await f.get('/memberships?status=expired')).json.items).toHaveLength(0);
      expect((await f.get(`/memberships?planId=${silver.json.id}`)).json.items.map((x: any) => x.id)).toEqual([m2.json.id]);
      expect((await f.get(`/memberships?customerId=${bob}`)).json.items.map((x: any) => x.id)).toEqual([m2.json.id]);
      expect((await f.get('/memberships?expiringWithinDays=31')).json.items.map((x: any) => x.id)).toEqual([m1.json.id]);
      expect((await f.get('/memberships?expiringWithinDays=10')).json.items).toHaveLength(0);
      const p1 = await f.get('/memberships?limit=1');
      expect(p1.json.nextCursor).toBeTruthy();
      expect((await f.get(`/memberships?limit=1&cursor=${p1.json.nextCursor}`)).json.items[0].id).toBe(m1.json.id);
      for (const bad of ['status=gold', 'planId=x', 'customerId=1', 'expiringWithinDays=-1', 'expiringWithinDays=abc']) {
        expect((await f.get(`/memberships?${bad}`)).status, bad).toBe(400);
      }

      // expiry is derived from time: 31 days later the Gold term reads as expired
      clock.freeze(plus(now, 31 * 1440));
      expect((await f.get('/memberships?status=expired')).json.items.map((x: any) => x.id)).toEqual([m1.json.id]);
      clock.freeze(null);

      const d = await f.get(`/memberships/${m1.json.id}`);
      expect(d.status).toBe(200);
      expect(d.json).toMatchObject({
        id: m1.json.id, customerName: 'Asha', state: 'active',
        plan: { planId: gold.json.id, name: 'Gold', planVersionId: gold.json.planVersionId, versionNo: 1, priceMinor: '50000', validityDays: 30 },
        benefitUsage: { windows: [], paidMinutesTotal: 0, included: [] },
        autopayConsent: null,
      });
      expect(d.json.plan.rules).toHaveLength(1);
      expect(d.json.plan.rules[0]).toMatchObject({ ruleKind: 'discount' });

      // a later plan edit does not change the purchased snapshot
      const edit = await f.patch(`/membership-plans/${gold.json.id}`, { expectedVersion: gold.json.version, priceMinor: '60000' });
      expect(edit.status).toBe(200);
      expect((await f.get(`/memberships/${m1.json.id}`)).json.plan).toMatchObject({ versionNo: 1, priceMinor: '50000' });

      const consent = await f.post(`/memberships/${m1.json.id}/consent`, { providerMandateId: 'mandate_r2', scope: 'autopay', evidenceRef: 'form-7' }, f.admin, idem());
      expect(consent.status).toBe(201);
      expect((await f.get(`/memberships/${m1.json.id}`)).json.autopayConsent).toMatchObject({ providerMandateId: 'mandate_r2', scope: 'autopay', revokedAt: null });
      const cur = (await f.get(`/memberships/${m1.json.id}`)).json;
      expect((await f.post(`/memberships/${m1.json.id}/cancel-renewal`, { expectedVersion: cur.version })).status).toBe(200);
      expect((await f.get(`/memberships/${m1.json.id}`)).json.autopayConsent).toBeNull();

      // included minutes usage is summarized per rule on the detail
      const inc = await f.post('/membership-plans', { name: 'Inc', priceMinor: '1000', validityDays: 30, rules: [{ ruleKind: 'included', effect: { minutes: 90 } }] });
      expect(inc.status, JSON.stringify(inc.json)).toBe(201);
      const cara = await f.createCustomer('Cara');
      const mi = await f.post(`/customers/${cara}/memberships`, { planVersionId: inc.json.planVersionId, startAt: new Date().toISOString(), paymentMethod: 'cash' }, f.admin, idem());
      expect(mi.status).toBe(201);
      const bk = await f.bookAt({ stationId: f.stationIds[0]!, startAt: slot(8), minutes: 60, customerId: cara });
      expect(bk.status, JSON.stringify(bk.json)).toBe(201);
      const di = await f.get(`/memberships/${mi.json.id}`);
      expect(di.json.benefitUsage.included).toEqual([{ ruleId: inc.json.rules[0].id, unit: 'minutes', reserved: 60, used: 0 }]);

      expect((await f.get('/memberships/00000000-0000-4000-8000-000000000000')).status).toBe(404);
      expect((await f.get('/memberships', f.venueAdmin)).status).toBe(200);
      const other = await seedTenant(h, 'r2m-other', [{ role: 'org_admin', scope: 'org' }]);
      const oc = await login(h, other.users[0]!.email);
      expect((await oc.get(`/api/v1/admin/venues/${other.venue1.id}/memberships/${m1.json.id}`)).status).toBe(404);
    });
  });

  describe('audit filters', () => {
    let f: Fixture;
    beforeAll(async () => { f = await createFixture(h, 'r2a', { stations: 1 }); });

    it('filters by actor (user id or system label), action, entity type and time range', async () => {
      expect((await f.bookAt({ stationId: f.stationIds[0]!, startAt: slot(4) })).status).toBe(201);
      const adminId = f.tenant.users[0]!.userId;
      const byAction = await f.get('/audit?action=booking.created');
      expect(byAction.status).toBe(200);
      expect(byAction.json.items.length).toBeGreaterThan(0);
      expect(byAction.json.items.every((e: any) => e.action === 'booking.created')).toBe(true);
      const byActor = await f.get(`/audit?actor=${adminId}`);
      expect(byActor.json.items.length).toBeGreaterThan(0);
      expect(byActor.json.items.every((e: any) => e.actorUserId === adminId)).toBe(true);
      const bySystem = await f.get('/audit?actor=bootstrap');
      expect(bySystem.json.items.length).toBeGreaterThan(0);
      expect(bySystem.json.items.every((e: any) => e.actorLabel === 'bootstrap' && e.action === 'admin.created')).toBe(true);
      const byEntity = await f.get('/audit?entityType=booking&action=booking.created');
      expect(byEntity.json.items.every((e: any) => e.entityType === 'booking')).toBe(true);
      expect((await f.get('/audit?to=2001-01-01T00:00:00Z')).json.items).toHaveLength(0);
      const recent = await f.get(`/audit?from=${encodeURIComponent(new Date(Date.now() - 3_600_000).toISOString())}`);
      expect(recent.json.items.length).toBe((await f.get('/audit?limit=100')).json.items.length);
      expect((await f.get(`/audit?action=nope.never`)).json.items).toHaveLength(0);
      expect((await f.get('/audit?from=yesterday')).status).toBe(400);
      expect((await f.get('/audit?from=2024-01-02T00:00:00Z&to=2024-01-01T00:00:00Z')).status).toBe(400);
    });
  });

  describe('policy fields', () => {
    it('new venues start with show-up grace 10 minutes; venues without a published version use the code default 10', async () => {
      const f = await createFixture(h, 'r2g', { stations: 1 });
      const p = await f.get('/policies');
      expect(p.json.current.showup.graceMinutes).toBe(10);
      expect(p.json.latestVersionNo.showup).toBe(1);
      // simulate an existing venue created before seeding: no show-up version, so the default applies
      const pool = new Pool({ connectionString: h.databaseUrl, max: 1 });
      try {
        const v = await pool.query(`insert into venues (org_id, name, timezone, currency) values ($1, 'legacy', 'Asia/Kolkata', 'INR') returning id`, [f.tenant.org.id]);
        const svc = h.app.get(ConfigService);
        expect((await svc.effectiveRules(v.rows[0].id, new Date())).showup.graceMinutes).toBe(10);
      } finally {
        await pool.end();
      }
    });

    it('shift allowance comes from the shift policy (default 1, 0 disables shifts)', async () => {
      const f = await createFixture(h, 'r2sh', { stations: 1 });
      const t0 = slot(3);
      const b = (await f.bookAt({ stationId: f.stationIds[0]!, startAt: t0 })).json.booking;
      expect(b.permittedActions).toContain('shift');
      expect((await f.post('/policies/versions', { expectedVersion: 0, payload: { kind: 'shift', maxSuccessfulShifts: 2 } }, f.admin, idem())).status).toBe(400);
      const pub = await f.post('/policies/versions', { expectedVersion: 0, payload: { kind: 'shift', maxSuccessfulShifts: 0 } }, f.admin, idem());
      expect(pub.status, JSON.stringify(pub.json)).toBe(201);
      const after = await f.get(`/bookings/${b.id}`);
      expect(after.json.permittedActions).not.toContain('shift');
      const shift = await f.post(`/bookings/${b.id}/shift`, { startAt: plus(t0, 120).toISOString(), expectedVersion: after.json.version, reason: 'test' }, f.admin, idem());
      expect(shift.status).toBe(409);
      expect(shift.json.code).toBe('SHIFT_LIMIT');
      expect(shift.json.details.maxSuccessfulShifts).toBe(0);
      expect((await f.get('/policies')).json.current.shift).toMatchObject({ maxSuccessfulShifts: 0, searchHorizonHours: 72 });
      const back = await f.post('/policies/versions', { expectedVersion: 1, payload: { kind: 'shift' } }, f.admin, idem());
      expect(back.status).toBe(201);
      expect((await f.get('/policies')).json.current.shift.maxSuccessfulShifts).toBe(1);
      const ok = await f.post(`/bookings/${b.id}/shift`, { startAt: plus(t0, 120).toISOString(), expectedVersion: after.json.version, reason: 'test' }, f.admin, idem());
      expect(ok.status, JSON.stringify(ok.json)).toBe(200);
      expect(ok.json.booking.shiftCount).toBe(1);
      expect(ok.json.booking.permittedActions).not.toContain('shift');
    });

    it('allowed durations: only listed durations are bookable or searchable, and each needs a tariff line', async () => {
      const f = await createFixture(h, 'r2d', { stations: 1 });
      const s = f.stationIds[0]!;
      expect((await f.quote({ stationId: s, startAt: slot(3), minutes: 30 })).status).toBe(201); // default: any slot multiple
      const missing = await f.post('/policies/versions', { expectedVersion: 0, payload: { kind: 'booking_rules', allowedDurationsMinutes: [60, 45] } }, f.admin, idem());
      expect(missing.status).toBe(400);
      expect(missing.json.code).toBe('INVALID_CONFIG');
      expect(missing.json.fieldErrors).toEqual(expect.arrayContaining([expect.objectContaining({ path: 'allowedDurationsMinutes.1', code: 'price_missing' })]));
      const prev = await f.post('/policies/preview', { kind: 'booking_rules', allowedDurationsMinutes: [60, 50] });
      expect(prev.json.validationErrors.map((e: any) => e.path)).toContain('allowedDurationsMinutes.1'); // 50 is not a multiple of 15
      const bounds = await f.post('/policies/preview', { kind: 'booking_rules', allowedDurationsMinutes: [60], minDurationMinutes: 90 });
      expect(bounds.json.validationErrors.length).toBeGreaterThan(0);
      const pub = await f.post('/policies/versions', { expectedVersion: 0, payload: { kind: 'booking_rules', allowedDurationsMinutes: [60, 90] } }, f.admin, idem());
      expect(pub.status, JSON.stringify(pub.json)).toBe(201);
      const q30 = await f.quote({ stationId: s, startAt: slot(3), minutes: 30 });
      expect(q30.status).toBe(400);
      expect(q30.json.code).toBe('INVALID_DURATION');
      expect(q30.json.details.allowedDurationsMinutes).toEqual([60, 90]);
      expect((await f.quote({ stationId: s, startAt: slot(3), minutes: 90 })).status).toBe(201);
      const search = await f.post('/availability/search', { stationId: s, from: slot(3).toISOString(), to: slot(5).toISOString(), durationMinutes: 120 });
      expect(search.status).toBe(400);
      expect(search.json.code).toBe('INVALID_DURATION');
      expect((await f.post('/availability/search', { stationId: s, from: slot(3).toISOString(), to: slot(5).toISOString(), durationMinutes: 60 })).status).toBe(200);
      expect((await f.get('/policies')).json.current.booking_rules.allowedDurationsMinutes).toEqual([60, 90]);
    });

    it('scheduled effectiveAt: a future version applies from its instant; a past instant is rejected', async () => {
      const f = await createFixture(h, 'r2e', { stations: 1 });
      const when = plus(new Date(), 120);
      const past = await f.post('/policies/versions', { expectedVersion: 0, payload: { kind: 'hold', holdMinutes: 5 }, effectiveAt: plus(new Date(), -60).toISOString() }, f.admin, idem());
      expect(past.status).toBe(400);
      expect(past.json.fieldErrors.map((e: any) => e.path)).toContain('effectiveAt');
      const prevPast = await f.post('/policies/preview', { payload: { kind: 'hold', holdMinutes: 5 }, effectiveAt: plus(new Date(), -60).toISOString() });
      expect(prevPast.json.validationErrors.map((e: any) => e.path)).toContain('effectiveAt');
      const fut = await f.post('/policies/versions', { expectedVersion: 0, payload: { kind: 'hold', holdMinutes: 5 }, effectiveAt: when.toISOString() }, f.admin, idem());
      expect(fut.status, JSON.stringify(fut.json)).toBe(201);
      expect(fut.json.effectiveAt).toBe(when.toISOString());
      expect((await f.get('/policies')).json.current.hold.holdMinutes).toBe(7);
      clock.freeze(plus(when, 1));
      expect((await f.get('/policies')).json.current.hold.holdMinutes).toBe(5);
      clock.freeze(null);
    });

    it('schedule: several opening windows per weekday, including an overnight one; overlaps are rejected', async () => {
      const f = await createFixture(h, 'r2w', { stations: 1 });
      const s = f.stationIds[0]!;
      const weekly = [0, 1, 2, 3, 4, 5, 6].flatMap((weekday) => [
        { weekday, opensLocal: '06:00', closesLocal: '12:00' },
        { weekday, opensLocal: '13:00', closesLocal: '02:00', overnight: true },
      ]);
      const overlap = await f.post('/schedule/preview', { weekly: [{ weekday: 1, opensLocal: '10:00', closesLocal: '14:00' }, { weekday: 1, opensLocal: '13:00', closesLocal: '15:00' }] });
      expect(overlap.json.validationErrors.map((e: any) => e.message)).toContain('opening windows must not overlap');
      const overnightOverlap = await f.post('/schedule/preview', { weekly: [{ weekday: 1, opensLocal: '20:00', closesLocal: '03:00', overnight: true }, { weekday: 2, opensLocal: '02:00', closesLocal: '05:00' }] });
      expect(overnightOverlap.json.validationErrors.length).toBeGreaterThan(0);
      const sundayIntoMonday = await f.post('/schedule/preview', { weekly: [{ weekday: 6, opensLocal: '20:00', closesLocal: '03:00', overnight: true }, { weekday: 0, opensLocal: '02:00', closesLocal: '05:00' }] });
      expect(sundayIntoMonday.json.validationErrors.length).toBeGreaterThan(0);
      const pub = await f.post('/schedule/versions', { expectedVersion: 0, payload: { weekly } }, f.admin, idem());
      expect(pub.status, JSON.stringify(pub.json)).toBe(201);
      const cur = (await f.get('/schedule')).json.current;
      expect(cur.weekly.filter((w: any) => w.weekday === 3)).toHaveLength(2);
      const morning = await f.quote({ stationId: s, startAt: localAt(2, 10, 0), minutes: 60 });
      expect(morning.status, JSON.stringify(morning.json)).toBe(201);
      const gap = await f.quote({ stationId: s, startAt: localAt(2, 12, 0), minutes: 60 });
      expect(gap.status).toBe(422);
      expect(gap.json.code).toBe('OUTSIDE_WORKING_HOURS');
      const straddle = await f.quote({ stationId: s, startAt: localAt(2, 11, 30), minutes: 60 });
      expect(straddle.json.code).toBe('OUTSIDE_WORKING_HOURS');
      expect((await f.quote({ stationId: s, startAt: localAt(2, 13, 0), minutes: 60 })).status).toBe(201);
      expect((await f.quote({ stationId: s, startAt: localAt(3, 1, 0), minutes: 60 })).status).toBe(201); // overnight tail after midnight
      expect((await f.quote({ stationId: s, startAt: localAt(3, 2, 0), minutes: 60 })).json.code).toBe('OUTSIDE_WORKING_HOURS');
    });
  });
});
