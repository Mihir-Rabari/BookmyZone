import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { ClockService } from '../../src/common/clock';
import { localParts } from '../../src/common/time';
import { JobHandlersService } from '../../src/modules/jobs/job-handlers.service';
import { JobSchedulerService } from '../../src/modules/jobs/job-scheduler.service';
import { JobsService, MAX_ATTEMPTS } from '../../src/modules/jobs/jobs.service';
import { ADMIN, createFixture, idem, login, slot, type Fixture } from '../helpers/fixture';
import { days, grantBalance, seedGrant } from '../helpers/benefits';
import { PASSWORD, seedTenant, startHarness, type TestHarness } from '../helpers/test-app';

const plus = (d: Date, min: number) => new Date(d.getTime() + min * 60_000);

describe('durable jobs, reports, exports, calendar and staff access (real PostgreSQL)', () => {
  let h: TestHarness;
  let f: Fixture;
  let pool: Pool;
  let clock: ClockService;
  let jobs: JobsService;
  let scheduler: JobSchedulerService;
  let handlers: JobHandlersService;
  let hours = 20;
  const nextSlot = () => slot(hours++);

  beforeAll(async () => {
    h = await startHarness();
    f = await createFixture(h, 'jrs', { stations: 4 });
    pool = new Pool({ connectionString: h.databaseUrl, max: 4 });
    clock = h.app.get(ClockService);
    jobs = h.app.get(JobsService);
    scheduler = h.app.get(JobSchedulerService);
    handlers = h.app.get(JobHandlersService);
  });
  afterAll(async () => {
    clock.freeze(null);
    await pool?.end();
    await h?.close();
  });

  const rows = async (sql: string, params: unknown[] = []) => (await pool.query(sql, params)).rows;
  const jobRow = async (kind: string, key: string) => (await rows(`select * from job_runs where kind = $1 and dedupe_key = $2`, [kind, key]))[0];

  describe('queue semantics', () => {
    it('enqueueing the same (kind, dedupeKey) twice stores one job', async () => {
      const key = `k-${randomUUID()}`;
      expect(await jobs.enqueue('test_noop', key)).toBe(true);
      expect(await jobs.enqueue('test_noop', key)).toBe(false);
      expect((await rows(`select 1 from job_runs where kind = 'test_noop' and dedupe_key = $1`, [key])).length).toBe(1);
    });

    it('two workers racing for one job run its handler once', async () => {
      let ran = 0;
      jobs.register('test_slow', async () => { ran++; await new Promise((r) => setTimeout(r, 150)); return { ran }; });
      const key = `slow-${randomUUID()}`;
      await jobs.enqueue('test_slow', key);
      const results = await Promise.all([jobs.runOne(), jobs.runOne(), jobs.runOne()]);
      expect(results.filter(Boolean).length).toBe(1);
      expect(ran).toBe(1);
      expect((await jobRow('test_slow', key)).state).toBe('succeeded');
      expect(await jobs.runOne()).toBe(false); // a succeeded job is never claimed again
      expect(ran).toBe(1);
    });

    it('a job whose worker died (lease expired) is picked up again; a live lease is not stolen', async () => {
      let ran = 0;
      jobs.register('test_lease', async () => { ran++; });
      const key = `lease-${randomUUID()}`;
      await jobs.enqueue('test_lease', key);
      await pool.query(`update job_runs set state = 'running', attempts = 1, lease_until = now() + interval '5 minutes' where kind = 'test_lease' and dedupe_key = $1`, [key]);
      expect(await jobs.runOne()).toBe(false);
      await pool.query(`update job_runs set lease_until = now() - interval '1 second' where kind = 'test_lease' and dedupe_key = $1`, [key]);
      expect(await jobs.runOne()).toBe(true);
      expect(ran).toBe(1);
      expect(await jobRow('test_lease', key)).toMatchObject({ state: 'succeeded', attempts: 2 });
    });

    it('failures retry with backoff and end in the dead letter after the attempt limit; status never exposes payloads or error text', async () => {
      jobs.register('test_fail', async () => { throw new Error('boom secret-detail'); });
      const key = `fail-${randomUUID()}`;
      await jobs.enqueue('test_fail', key, { token: 'must-not-leak' });
      for (let i = 1; i < MAX_ATTEMPTS; i++) {
        expect(await jobs.runOne()).toBe(true);
        const j = await jobRow('test_fail', key);
        expect(j).toMatchObject({ state: 'retry', attempts: i });
        expect(new Date(j.run_at).getTime()).toBeGreaterThan(Date.now()); // backoff
        await pool.query(`update job_runs set run_at = now() - interval '1 second' where id = $1`, [j.id]);
      }
      expect(await jobs.runOne()).toBe(true);
      expect(await jobRow('test_fail', key)).toMatchObject({ state: 'dead', attempts: MAX_ATTEMPTS, last_error: 'boom secret-detail' });
      expect(await jobs.runOne()).toBe(false);

      const res = await f.get('/jobs/status');
      expect(res.status).toBe(200);
      expect(res.json.queue.dead).toBeGreaterThanOrEqual(1);
      expect(res.json.kinds.find((k: { kind: string }) => k.kind === 'test_fail')).toMatchObject({ dead: 1 });
      expect(JSON.stringify(res.json)).not.toMatch(/must-not-leak|secret-detail/);
      expect((await f.get('/jobs/status', f.staff)).status).toBe(403);
    });

    it('the scheduler enqueues one job per kind and time bucket, however often it ticks', async () => {
      clock.freeze(new Date('2031-03-01T10:00:10Z'));
      const first = await scheduler.enqueueRecurring();
      const second = await scheduler.enqueueRecurring();
      expect(first).toBeGreaterThanOrEqual(4);
      expect(second).toBe(0);
      clock.freeze(null);
    });
  });

  describe('scheduled maintenance of bookings, rewards and payments (each callable method is wired and idempotent)', () => {
    it('hold expiry runs through the queue; running it twice (and concurrently) releases once', async () => {
      const station = f.stationIds[0]!;
      const start = nextSlot();
      const r = await f.bookAt({ stationId: station, startAt: start, method: 'razorpay' });
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      expect(r.json.booking.state).toBe('pending_payment');
      const id = r.json.booking.id as string;

      clock.freeze(plus(new Date(), 11));
      await scheduler.enqueueRecurring();
      const drained = await Promise.all([jobs.drain(), jobs.drain()]);
      expect(drained.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(1);
      expect((await f.get(`/bookings/${id}`)).json.state).toBe('expired');
      const holdExpiredAudit = await rows(`select count(*)::int n from audit_events where entity_id = $1 and action like '%expire%'`, [id]);
      // A later run of the same job kind finds nothing to do and leaves the booking untouched.
      const bookingVersion = (await rows(`select version from bookings where id = $1`, [id]))[0].version;
      await jobs.enqueue('hold_expiry', `again-${randomUUID()}`);
      await jobs.drain();
      expect((await rows(`select version from bookings where id = $1`, [id]))[0].version).toBe(bookingVersion);
      expect((await rows(`select count(*)::int n from audit_events where entity_id = $1 and action like '%expire%'`, [id]))[0].n).toBe(holdExpiredAudit[0].n);
      clock.freeze(null);
      // The station is bookable again.
      const rebook = await f.bookAt({ stationId: station, startAt: start, method: 'cash' });
      expect(rebook.status, JSON.stringify(rebook.json)).toBe(201);
    });

    it('show-up sweep job marks a confirmed booking no_show once the grace has passed', async () => {
      const start = nextSlot();
      const r = await f.bookAt({ stationId: f.stationIds[1]!, startAt: start, method: 'cash' });
      expect(r.status).toBe(201);
      clock.freeze(plus(start, 90));
      await jobs.enqueue('showup_sweep', `t-${randomUUID()}`);
      await Promise.all([jobs.drain(), jobs.drain()]);
      clock.freeze(null);
      const state = (await f.get(`/bookings/${r.json.booking.id}`)).json.state;
      expect(['no_show', 'released_attention']).toContain(state);
    });

    it('reward expiry job expires a lapsed grant exactly once when run twice concurrently', async () => {
      const customerId = await f.createCustomer('Expiring');
      const grantId = await seedGrant(pool, f.v, customerId, 90, days(-1));
      const results = await Promise.all([handlers.expireRewards(), handlers.expireRewards()]);
      expect(results.reduce((a, r) => a + r.minutes, 0)).toBe(90);
      expect(await grantBalance(pool, grantId)).toBe(0);
      expect((await rows(`select count(*)::int n from benefit_ledger where grant_id = $1 and kind = 'expire'`, [grantId]))[0].n).toBe(1);
      const third = await handlers.expireRewards();
      expect(third.minutes).toBe(0);
    });

    it('payment reconciliation job runs against the mock gateway and captures a paid order', async () => {
      const r = await f.bookAt({ stationId: f.stationIds[2]!, startAt: nextSlot(), method: 'razorpay' });
      expect(r.status).toBe(201);
      const order = await f.post('/payments/orders', { bookingId: r.json.booking.id }, f.admin, idem());
      expect(order.status).toBe(201);
      await jobs.enqueue('payment_reconcile', `t-${randomUUID()}`);
      await jobs.drain();
      const j = (await rows(`select state, last_error from job_runs where kind = 'payment_reconcile' order by created_at desc limit 1`))[0];
      expect(j.state, j.last_error).toBe('succeeded');
    });
  });

  describe('reports and calendar', () => {
    const today = () => localParts(new Date(), 'Asia/Kolkata').date;

    it('sales and cash reports agree with the daily-closing preview (same computation)', async () => {
      const start = nextSlot();
      const r = await f.bookAt({ stationId: f.stationIds[3]!, startAt: start, method: 'cash' });
      expect(r.status).toBe(201);
      // Money is reported by the venue-local date it was captured (now); bookings by the venue-local date they start, which is
      // 20+ hours ahead and so falls on today or tomorrow depending on the time of day. Query each by its own computed date.
      const bookingDate = localParts(start, 'Asia/Kolkata').date;
      const exp = await f.post('/expenses', { category: 'snacks', businessDate: today(), amount: { amountMinor: '2000', currency: 'INR' }, method: 'cash' });
      expect(exp.status).toBe(201);
      const q = `from=${today()}&to=${today()}`;
      const sales = await f.get(`/reports?${q}&type=sales`);
      expect(sales.status, JSON.stringify(sales.json)).toBe(200);
      expect(BigInt(sales.json.totals.collected.amountMinor)).toBeGreaterThan(0n);
      expect(sales.json.totals.expenses.amountMinor).toBe('2000');
      expect(sales.json.totals.netMinor).toBe(String(BigInt(sales.json.totals.collected.amountMinor) - BigInt(sales.json.totals.refunds.amountMinor) - 2000n));
      const cash = await f.get(`/reports?${q}&type=cash`);
      const preview = await f.get(`/daily-closing/${today()}/preview`);
      expect(cash.json.items[0].expectedCashSignedMinor).toBe(preview.json.expectedCashSignedMinor);
      const qb = `from=${bookingDate}&to=${bookingDate}`;
      for (const type of ['bookings', 'occupancy', 'loyalty']) expect((await f.get(`/reports?${qb}&type=${type}`)).status, type).toBe(200);
      expect((await f.get(`/reports?${qb}&type=bookings`)).json.totals.total).toBeGreaterThan(0);
    });

    it('validates type and range, and is venue scoped', async () => {
      expect((await f.get(`/reports?from=2030-01-01&to=2030-01-02&type=nope`)).status).toBe(400);
      expect((await f.get(`/reports?from=2030-01-05&to=2030-01-02&type=sales`)).status).toBe(400);
      expect((await f.get(`/reports?from=2029-01-01&to=2030-06-01&type=sales`)).status).toBe(400);
      expect((await f.get(`/reports?from=2030-01-01&to=2030-04-01&type=cash`)).status).toBe(400);
      const other = await seedTenant(h, 'jrs-other', [{ role: 'org_admin', scope: 'org' }]);
      const c = await login(h, other.users[0]!.email);
      expect((await c.get(`${f.base}/reports?from=2030-01-01&to=2030-01-02&type=sales`)).status).toBe(404);
    });

    it('calendar returns bookings and maintenance in range, filters by station and bounds the range', async () => {
      const station = f.stationIds[0]!;
      const start = nextSlot();
      const b = await f.bookAt({ stationId: station, startAt: start, method: 'cash' });
      expect(b.status).toBe(201);
      const m = await f.post('/maintenance', { stationId: station, startAt: plus(start, 180).toISOString(), endAt: plus(start, 240).toISOString(), reason: 'cleaning' });
      expect(m.status, JSON.stringify(m.json)).toBe(201);
      const q = `from=${plus(start, -60).toISOString()}&to=${plus(start, 300).toISOString()}`;
      const all = await f.get(`/calendar?${q}`);
      expect(all.status, JSON.stringify(all.json)).toBe(200);
      expect(all.json.events.map((e: { type: string; entityId: string }) => `${e.type}:${e.entityId}`)).toEqual(expect.arrayContaining([`booking:${b.json.booking.id}`, `maintenance:${m.json.id}`]));
      const onlyMaint = await f.get(`/calendar?${q}&types=maintenance`);
      expect(onlyMaint.json.events.every((e: { type: string }) => e.type === 'maintenance')).toBe(true);
      const otherStation = await f.get(`/calendar?${q}&stationIds=${f.stationIds[3]}`);
      expect(otherStation.json.events.find((e: { entityId: string }) => e.entityId === b.json.booking.id)).toBeUndefined();
      expect((await f.get(`/calendar?from=2030-01-01T00:00:00Z&to=2032-01-01T00:00:00Z`)).status).toBe(400);
      expect((await f.get(`/calendar?${q}&types=bogus`)).status).toBe(400);
      expect((await f.get(`/calendar?${q}&stationIds=not-a-uuid`)).status).toBe(400);
    });
  });

  describe('exports', () => {
    const create = (body: unknown, c = f.admin, key = idem()) => c.post(`${f.base}/exports`, body, key);
    const finish = async (id: string) => {
      await jobs.drain();
      const s = await f.get(`/exports/${id}`);
      return s.json;
    };

    it('requires export:create (staff cannot), runs as a job, downloads with a verified checksum, and audits', async () => {
      expect((await create({ type: 'customers', format: 'csv' }, f.staff)).status).toBe(403);
      const res = await create({ type: 'customers', format: 'csv' });
      expect(res.status, JSON.stringify(res.json)).toBe(202);
      expect(res.json.status).toBe('queued');
      expect((await f.get(`/exports/${res.json.id}/download`)).status).toBe(422); // INVALID_TRANSITION: not ready yet
      const done = await finish(res.json.id);
      expect(done).toMatchObject({ status: 'succeeded' });
      expect(done.rowCount).toBeGreaterThanOrEqual(1);
      const dl = await f.get(`/exports/${res.json.id}/download`);
      expect(dl.status).toBe(200);
      const body = Buffer.from(dl.json.contentBase64, 'base64');
      expect(body.length).toBe(dl.json.sizeBytes);
      expect(body.toString('utf8')).toContain('Asha');
      expect(dl.json.checksumSha256).toBe(done.checksumSha256);
      expect((await f.get(`/exports/${res.json.id}`, f.staff)).status).toBe(200); // report:read may see status
      expect((await f.get(`/exports/${res.json.id}/download`, f.staff)).status).toBe(403);
      const audit = await rows(`select action from audit_events where entity_id = $1 order by occurred_at`, [res.json.id]);
      expect(audit.map((a) => a.action)).toEqual(['export.requested', 'export.downloaded']);
    });

    it('is idempotent: same key and payload replays one export; a different payload is rejected', async () => {
      const key = idem();
      const a = await create({ type: 'closings', format: 'csv' }, f.admin, key);
      const b = await create({ type: 'closings', format: 'csv' }, f.admin, key);
      expect(a.status).toBe(202);
      expect(b.json.id).toBe(a.json.id);
      expect(b.headers.get('idempotency-replayed')).toBe('true');
      expect((await create({ type: 'closings', format: 'xlsx' }, f.admin, key)).status).toBe(409);
      expect((await rows(`select count(*)::int n from job_runs where kind = 'export_generate' and dedupe_key = $1`, [a.json.id]))[0].n).toBe(1);
      expect((await rows(`select count(*)::int n from export_runs where id = $1`, [a.json.id]))[0].n).toBe(1);
    });

    it('neutralises spreadsheet formulas in CSV and XLSX, and produces a valid OOXML package', async () => {
      const evil = ['=HYPERLINK("http://evil.test","x")', '+1+1', '-2+3', '@SUM(A1)', '\tcmd'];
      for (const [i, name] of evil.entries()) {
        const r = await f.post('/customers', { displayName: name, phone: `+91 90000 0000${i}` });
        expect(r.status, JSON.stringify(r.json)).toBe(201);
      }
      const csv = await create({ type: 'customers', format: 'csv' });
      await finish(csv.json.id);
      const text = Buffer.from((await f.get(`/exports/${csv.json.id}/download`)).json.contentBase64, 'base64').toString('utf8');
      for (const name of evil) {
        expect(text).not.toMatch(new RegExp(`(^|,|\\n)"?${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/"/g, '""')}`));
      }
      expect(text).toContain(`'=HYPERLINK`);
      expect(text).toContain(`'+1+1`);
      expect(text).toContain(`'@SUM(A1)`);

      const x = await create({ type: 'customers', format: 'xlsx' });
      await finish(x.json.id);
      const dl = await f.get(`/exports/${x.json.id}/download`);
      expect(dl.json.contentType).toContain('spreadsheetml');
      const bin = Buffer.from(dl.json.contentBase64, 'base64');
      expect(bin.subarray(0, 2).toString()).toBe('PK');
      const dir = mkdtempSync(join(tmpdir(), 'xlsx-'));
      try {
        const file = join(dir, 'x.xlsx');
        writeFileSync(file, bin);
        if (existsSync('/usr/bin/unzip')) {
          expect(execFileSync('unzip', ['-t', file]).toString()).toContain('No errors detected');
          const sheet = execFileSync('unzip', ['-p', file, 'xl/worksheets/sheet1.xml']).toString();
          expect(sheet).not.toMatch(/<f[ >]/);
          expect(sheet).toContain('&apos;=HYPERLINK');
        }
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it('every export type generates for a populated venue', async () => {
      for (const type of ['bookings', 'sessions', 'memberships', 'loyalty', 'payments', 'expenses', 'occupancy', 'closings'] as const) {
        const r = await create({ type, format: 'csv' });
        expect(r.status, `${type} ${JSON.stringify(r.json)}`).toBe(202);
        const d = await finish(r.json.id);
        expect(d.status, type).toBe('succeeded');
      }
    });

    it('is tenant scoped, validates input, and expired files are unavailable and removed', async () => {
      const ex = await create({ type: 'customers', format: 'csv' });
      await finish(ex.json.id);
      const other = await seedTenant(h, 'jrs-ex', [{ role: 'org_admin', scope: 'org' }]);
      const c = await login(h, other.users[0]!.email);
      expect((await c.get(`${ADMIN}/venues/${other.venue1.id}/exports/${ex.json.id}`)).status).toBe(404);
      expect((await c.get(`${f.base}/exports/${ex.json.id}`)).status).toBe(404);
      expect((await create({ type: 'nope', format: 'csv' })).status).toBe(400);
      expect((await create({ type: 'payments', format: 'csv', filters: { from: '2030-02-01', to: '2030-01-01' } })).status).toBe(400);
      expect((await create({ type: 'payments', format: 'csv', extra: 1 })).status).toBe(400);
      const key = (await rows(`select object_key from export_runs where id = $1`, [ex.json.id]))[0].object_key as string;
      expect(key).toMatch(/^[0-9a-f-]{36}\/[0-9a-f-]{36}\.csv$/);
      clock.freeze(new Date(Date.now() + 25 * 3_600_000));
      expect((await f.get(`/exports/${ex.json.id}/download`)).status).toBe(404);
      await jobs.enqueue('export_cleanup', `t-${randomUUID()}`);
      await jobs.drain();
      clock.freeze(null);
      expect((await rows(`select object_key from export_runs where id = $1`, [ex.json.id]))[0].object_key).toBeNull();
    });
  });

  describe('staff access', () => {
    const email = () => `newhire-${randomUUID().slice(0, 8)}@example.test`;
    it('lists grants, grants venue access to an existing account, changes the role, deactivates and reactivates, with audit and immediate effect', async () => {
      const list = await f.get('/staff');
      expect(list.status).toBe(200);
      const self = list.json.items.find((g: { scope: string }) => g.scope === 'organization');
      expect(self).toMatchObject({ manageable: false, role: 'org_admin' });

      const e = email();
      const { userId } = await h.bootstrap.createAdmin({ email: e, name: 'Hire', password: PASSWORD, orgId: f.tenant.org.id, venueId: f.tenant.venue2.id, role: 'staff' });
      const hire = await login(h, e);
      expect((await hire.get(`${f.base}/customers`)).status).toBe(404); // no access to venue 1 yet

      const key = idem();
      const g = await f.post('/staff', { email: e.toUpperCase(), role: 'staff' }, f.admin, key);
      expect(g.status, JSON.stringify(g.json)).toBe(201);
      expect(g.json).toMatchObject({ userId, role: 'staff', scope: 'venue', active: true, version: 1 });
      expect((await f.post('/staff', { email: e.toUpperCase(), role: 'staff' }, f.admin, key)).headers.get('idempotency-replayed')).toBe('true');
      expect((await f.post('/staff', { email: e, role: 'venue_admin' }, f.admin, idem())).status).toBe(422); // INVALID_TRANSITION: already active
      expect((await hire.get(`${f.base}/customers`)).status).toBe(200);
      expect((await hire.get(`${f.base}/staff`)).status).toBe(403);

      const up = await f.patch(`/staff/${g.json.id}`, { expectedVersion: 1, role: 'venue_admin' });
      expect(up.status, JSON.stringify(up.json)).toBe(200);
      expect(up.json).toMatchObject({ role: 'venue_admin', version: 2 });
      expect((await hire.get(`${f.base}/staff`)).status).toBe(200);
      expect((await f.patch(`/staff/${g.json.id}`, { expectedVersion: 1, role: 'staff' })).status).toBe(409); // stale version

      const off = await f.patch(`/staff/${g.json.id}`, { expectedVersion: 2, active: false });
      expect(off.json.active).toBe(false);
      expect((await hire.get(`${f.base}/customers`)).status).toBe(404); // effective on the next request
      const back = await f.post('/staff', { email: e, role: 'staff' }, f.admin, idem());
      expect(back.status).toBe(201);
      expect(back.json).toMatchObject({ id: g.json.id, active: true, role: 'staff', version: 4 });

      const audit = await rows(`select action from audit_events where entity_id = $1 order by occurred_at`, [g.json.id]);
      expect(audit.map((a) => a.action)).toEqual(['staff.access_granted', 'staff.access_updated', 'staff.access_deactivated', 'staff.access_reactivated']);
    });

    it('refuses unknown accounts, self changes, org-wide grants, staff callers and cross-tenant access', async () => {
      expect((await f.post('/staff', { email: email(), role: 'staff' }, f.admin, idem())).status).toBe(404);
      expect((await f.post('/staff', { email: f.tenant.users[0]!.email, role: 'staff' }, f.admin, idem())).status).toBe(403);
      expect((await f.post('/staff', { email: 'x@example.test', role: 'org_admin' }, f.admin, idem())).status).toBe(400);
      const orgGrant = (await f.get('/staff')).json.items.find((g: { scope: string }) => g.scope === 'organization');
      expect((await f.patch(`/staff/${orgGrant.id}`, { expectedVersion: 1, active: false })).status).toBe(403);
      expect((await f.post('/staff', { email: 'x@example.test', role: 'staff' }, f.staff, idem())).status).toBe(403);
      const other = await seedTenant(h, 'jrs-st', [{ role: 'org_admin', scope: 'org' }]);
      // an account that belongs to another organization is indistinguishable from a missing one
      const unknown = await f.post('/staff', { email: email(), role: 'staff' }, f.admin, idem());
      const foreign = await f.post('/staff', { email: other.users[0]!.email, role: 'staff' }, f.admin, idem());
      expect(foreign.status).toBe(404);
      expect({ code: foreign.json.code, message: foreign.json.message }).toEqual({ code: unknown.json.code, message: unknown.json.message });
      const c = await login(h, other.users[0]!.email);
      expect((await c.get(`${f.base}/staff`)).status).toBe(404);
      expect((await c.request('PATCH', `${f.base}/staff/${orgGrant.id}`, { expectedVersion: 1, active: false })).status).toBe(404);
    });
  });
});
