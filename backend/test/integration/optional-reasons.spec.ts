import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { ClockService } from '../../src/common/clock';
import { createFixture, idem, slot, type Fixture } from '../helpers/fixture';
import { startHarness, type TestHarness } from '../helpers/test-app';
import { days, seedGrant } from '../helpers/benefits';

const plus = (d: Date, min: number) => new Date(d.getTime() + min * 60_000);

/**
 * A reason is never mandatory (owner decision). Every endpoint that used to ask for one must accept a request
 * without it (or with a blank one), succeed, and leave the audit event's reason NULL.
 */
describe('a reason is optional on every mutation and the audit reason stays null', () => {
  let h: TestHarness;
  let f: Fixture;
  let pool: Pool;
  let clock: ClockService;
  let hours = 10;

  beforeAll(async () => {
    h = await startHarness();
    f = await createFixture(h, 'optreason', { stations: 6 });
    pool = new Pool({ connectionString: h.databaseUrl, max: 4 });
    clock = h.app.get(ClockService);
  });
  afterAll(async () => {
    clock.freeze(null);
    await pool?.end();
    await h?.close();
  });

  const book = async (method: 'cash' | 'upi' = 'cash') => {
    const station = await f.createStation(`R${hours}`);
    const startAt = slot(hours++ * 3);
    const r = await f.bookAt({ stationId: station, startAt, method });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    return { b: r.json.booking as any, startAt };
  };
  const auditReason = async (action: string, entityId: string) => {
    const rows = (await pool.query(`select reason from audit_events where action = $1 and entity_id = $2 order by occurred_at desc limit 1`, [action, entityId])).rows;
    expect(rows, `audit ${action}`).toHaveLength(1);
    return rows[0].reason as string | null;
  };
  /** Missing, blank and whitespace-only reasons are all "no reason". */
  const variants: Array<[string, Record<string, unknown>]> = [['missing', {}], ['blank', { reason: '' }], ['spaces', { reason: '   ' }]];

  for (const [label, extra] of variants) {
    describe(`reason ${label}`, () => {
      it('mark unpaid (void) accepts it; void_reason and audit reason are null', async () => {
        const { b } = await book();
        const pay = (await pool.query(`select id from payments where booking_id = $1`, [b.id])).rows[0];
        const r = await f.post(`/payments/${pay.id}/void`, { ...extra }, f.admin, idem());
        expect(r.status, JSON.stringify(r.json)).toBe(200);
        expect(r.json.payment.voidReason).toBeNull();
        expect(await auditReason('payment.voided', pay.id)).toBeNull();
      });

      it('refund override accepts it; the NOT NULL refunds.reason gets the default text, the audit reason stays null', async () => {
        const { b } = await book();
        const p = (await pool.query(`select id, version from payments where booking_id = $1`, [b.id])).rows[0];
        const r = await f.post(`/payments/${p.id}/refunds`, { amountMinor: '100', expectedVersion: Number(p.version), ...extra }, f.admin, idem());
        expect(r.status, JSON.stringify(r.json)).toBe(201);
        expect(r.json.reason).toBe('No reason given');
        expect(await auditReason('refund.created', r.json.id)).toBeNull();
      });

      it('cancel (admin) accepts it, including the refund it creates', async () => {
        const { b } = await book();
        const preview = await f.post(`/bookings/${b.id}/cancel-preview`, { ...extra });
        expect(preview.status, JSON.stringify(preview.json)).toBe(200);
        const r = await f.post(`/bookings/${b.id}/cancel`, { expectedVersion: b.version, previewId: preview.json.previewId, ...extra }, f.admin, idem());
        expect(r.status, JSON.stringify(r.json)).toBe(200);
        expect(await auditReason('booking.cancelled', b.id)).toBeNull();
        const refunds = (await pool.query(`select reason from refunds r join payments p on p.id = r.payment_id where p.booking_id = $1`, [b.id])).rows;
        for (const x of refunds) expect(x.reason).toBe('No reason given');
      });

      it('no-show accepts it', async () => {
        const { b, startAt } = await book();
        clock.freeze(plus(startAt, 20));
        try {
          const r = await f.post(`/bookings/${b.id}/no-show`, { expectedVersion: b.version, ...extra }, f.admin, idem());
          expect(r.status, JSON.stringify(r.json)).toBe(200);
        } finally {
          clock.freeze(null);
        }
        expect(await auditReason('booking.no_show', b.id)).toBeNull();
      });

      it('shift accepts it; booking_shifts.reason gets the default text', async () => {
        const { b, startAt } = await book();
        const r = await f.post(`/bookings/${b.id}/shift`, { startAt: plus(startAt, 120).toISOString(), expectedVersion: b.version, ...extra }, f.admin, idem());
        expect(r.status, JSON.stringify(r.json)).toBe(200);
        expect(await auditReason('booking.shifted', b.id)).toBeNull();
        expect((await pool.query(`select reason from booking_shifts where booking_id = $1`, [b.id])).rows[0].reason).toBe('No reason given');
      });

      it('adjust arrival accepts it; booking_adjustments.reason gets the default text', async () => {
        const { b, startAt } = await book();
        const arrival = plus(startAt, 40);
        clock.freeze(plus(arrival, 1));
        try {
          const r = await f.post(`/bookings/${b.id}/adjust-arrival`, { actualArrivalAt: arrival.toISOString(), expectedVersion: b.version, ...extra }, f.admin, idem());
          expect(r.status, JSON.stringify(r.json)).toBe(200);
        } finally {
          clock.freeze(null);
        }
        expect(await auditReason('booking.arrival_adjusted', b.id)).toBeNull();
        expect((await pool.query(`select reason from booking_adjustments where booking_id = $1`, [b.id])).rows[0].reason).toBe('No reason given');
      });

      it('recovering a released booking accepts it', async () => {
        const { b, startAt } = await book();
        clock.freeze(plus(startAt, 16));
        try {
          expect((await f.post(`/bookings/${b.id}/check-in`, { actualArrivalAt: plus(startAt, 16).toISOString(), expectedVersion: b.version }, f.admin, idem())).json.code).toBe("SHOWUP_EXPIRED");
          const rel = (await f.get(`/bookings/${b.id}`)).json;
          expect(rel.state).toBe('released_attention');
          const r = await f.post(`/bookings/${b.id}/check-in`, { actualArrivalAt: plus(startAt, 16).toISOString(), expectedVersion: rel.version, ...extra }, f.admin, idem());
          expect(r.status, JSON.stringify(r.json)).toBe(200);
          expect(r.json.booking.state).toBe('live');
        } finally {
          clock.freeze(null);
        }
        expect(await auditReason('booking.checkin_recovered', b.id)).toBeNull();
      });

      it('attention resolve (wait and an action) accepts it', async () => {
        const { b, startAt } = await book();
        clock.freeze(plus(startAt, 16));
        try {
          await f.post(`/bookings/${b.id}/check-in`, { actualArrivalAt: plus(startAt, 16).toISOString(), expectedVersion: b.version }, f.admin, idem());
          const c = (await f.get('/attention?state=open&kind=missed_checkin')).json.items.find((x: any) => x.bookingId === b.id);
          expect(c).toBeTruthy();
          const wait = await f.post(`/attention/${c.id}/resolve`, { action: 'wait', expectedVersion: c.version, ...extra }, f.admin, idem());
          expect(wait.status, JSON.stringify(wait.json)).toBe(200);
          expect(await auditReason('attention.wait', c.id)).toBeNull();
          const cur = (await f.get(`/bookings/${b.id}`)).json;
          const done = await f.post(`/attention/${c.id}/resolve`, { action: 'confirm_no_show', expectedVersion: c.version, actionPayload: { bookingVersion: cur.version }, ...extra }, f.admin, idem());
          expect(done.status, JSON.stringify(done.json)).toBe(200);
          expect(await auditReason('attention.confirm_no_show', c.id)).toBeNull();
        } finally {
          clock.freeze(null);
        }
      });

      it('password reset accepts it', async () => {
        const target = f.tenant.users[1]!;
        const r = await f.admin.post(`${f.base}/admins/${target.userId}/password-reset`, { ...extra });
        expect(r.status, JSON.stringify(r.json)).toBe(201);
        expect(await auditReason('admin.password_reset', target.userId)).toBeNull();
      });

      it('loyalty adjustment accepts it', async () => {
        const customer = await f.createCustomer(`Loyal ${label}`);
        const grant = await seedGrant(pool, f.v, customer, 30, days(30));
        const r = await f.post(`/customers/${customer}/rewards/adjust`, { grantId: grant, minutesDelta: 15, ...extra }, f.admin, idem());
        expect(r.status, JSON.stringify(r.json)).toBe(201);
        expect(await auditReason('loyalty.adjusted', grant)).toBeNull();
      });

      it('maintenance create accepts it; maintenance.reason gets the default text', async () => {
        const station = await f.createStation(`M${label}`);
        const t = slot(2000 + hours++);
        const r = await f.post('/maintenance', { stationId: station, startAt: t.toISOString(), endAt: plus(t, 60).toISOString(), ...extra });
        expect(r.status, JSON.stringify(r.json)).toBe(201);
        expect(r.json.reason).toBe('No reason given');
      });
    });
  }

  it('daily closing: a revision needs no reason either', async () => {
    const date = '2020-01-02';
    const money = (n: number) => ({ amountMinor: String(n), currency: 'INR' });
    const first = await f.post(`/daily-closing/${date}`, { actualCash: money(0), expectedVersion: 1 }, f.admin, idem());
    expect(first.status, JSON.stringify(first.json)).toBe(201);
    const rev = await f.post(`/daily-closing/${date}`, { actualCash: money(100), expectedVersion: 2 }, f.admin, idem());
    expect(rev.status, JSON.stringify(rev.json)).toBe(201);
    expect(rev.json.revision).toBe(2);
    expect(await auditReason('daily_closing.revised', rev.json.id)).toBeNull();
  });

  it('a reason over 500 characters is still refused, and a given reason is kept', async () => {
    const { b } = await book();
    const pay = (await pool.query(`select id from payments where booking_id = $1`, [b.id])).rows[0];
    expect((await f.post(`/payments/${pay.id}/void`, { reason: 'x'.repeat(501) }, f.admin, idem())).status).toBe(400);
    const ok = await f.post(`/payments/${pay.id}/void`, { reason: '  Typed the wrong booking  ' }, f.admin, idem());
    expect(ok.status).toBe(200);
    expect(await auditReason('payment.voided', pay.id)).toBe('Typed the wrong booking');
  });
});
