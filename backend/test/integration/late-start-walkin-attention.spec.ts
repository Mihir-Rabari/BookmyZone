import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ClockService } from '../../src/common/clock';
import { BookingChangesService } from '../../src/modules/bookings/booking-changes.service';
import { createFixture, idem, slot, type Fixture } from '../helpers/fixture';
import { startHarness, type TestHarness } from '../helpers/test-app';

const plus = (d: Date, min: number) => new Date(d.getTime() + min * 60_000);

/**
 * A session always runs the purchased minutes from its ACTUAL start (late starts too), a walk-in is created and started in one flow,
 * and Attention Needed holds exceptions only (expected states such as "running with dues" or "walk-in paid by UPI" are not cases).
 */
describe('late start, walk-in create+start and the Attention Needed scope (real PostgreSQL)', () => {
  let h: TestHarness;
  let f: Fixture;
  let pool: Pool;
  let clock: ClockService;
  let token = '';
  const PHONE = '9876500011';
  const capi = (path: string) => `${h.url}/api/v1/customer${path}`;
  beforeAll(async () => {
    h = await startHarness();
    f = await createFixture(h, 'lsw', { stations: 14 });
    pool = new Pool({ connectionString: h.databaseUrl, max: 2 });
    clock = h.app.get(ClockService);
    const req = await fetch(capi('/auth/otp/request'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ phone: PHONE, mode: 'signup' }) }).then((r) => r.json() as any);
    const ok = await fetch(capi('/auth/otp/verify'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ phone: PHONE, code: req.devCode, name: 'Asha K' }) }).then((r) => r.json() as any);
    token = ok.token;
  });
  afterAll(async () => {
    clock.freeze(null);
    await pool?.end();
    await h?.close();
  });

  const q = async (text: string, params: unknown[] = []) => (await pool.query(text, params)).rows;
  const cases = (bookingId: string, state = 'open') => q(`select kind, state, resolution from attention_cases where booking_id = $1 and state = $2`, [bookingId, state]);
  const book = async (stationId: string, startAt: Date) => {
    const r = await f.bookAt({ stationId, startAt });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    return r.json.booking as any;
  };
  const checkIn = (b: any, at: Date, extra: object = {}) => f.post(`/bookings/${b.id}/check-in`, { actualArrivalAt: at.toISOString(), expectedVersion: b.version, ...extra }, f.admin, idem());
  /** What the admin wizard does for a walk-in: create (start stamped by the server) and start in one flow. */
  const walkInStart = async (stationId: string, o: { method?: 'cash' | 'upi'; paid?: string; utr?: string; startAt?: Date } = {}) => {
    const qt = await f.quote({ stationId, startAt: o.startAt ?? new Date(), walkIn: true });
    expect(qt.status, JSON.stringify(qt.json)).toBe(201);
    const created = await f.post('/bookings', {
      quoteId: qt.json.quoteId, paymentMethod: o.method ?? 'cash', expectedQuoteTotal: qt.json.total, walkIn: true,
      ...(o.paid !== undefined ? { amountPaidMinor: o.paid } : {}), ...(o.utr ? { utr: o.utr } : {}),
    }, f.admin, idem());
    expect(created.status, JSON.stringify(created.json)).toBe(201);
    const b = created.json.booking;
    const started = await checkIn(b, new Date());
    expect(started.status, JSON.stringify(started.json)).toBe(200);
    return { b, started };
  };
  const complete = (started: any) =>
    f.post(`/sessions/${started.json.session.id}/complete`, { actualEndAt: new Date().toISOString(), expectedVersion: started.json.session.version }, f.admin, idem());

  describe('late start', () => {
    it('+5 min: the window becomes [start, start+60], the allocation moves, no shift is consumed, original kept, price unchanged, audited', async () => {
      const s = await f.createStation('Late1');
      const t0 = slot(40);
      const b = await book(s, t0);
      clock.freeze(plus(t0, 5));
      try {
        const ok = await checkIn(b, plus(t0, 5));
        expect(ok.status, JSON.stringify(ok.json)).toBe(200);
        expect(ok.json.booking.current).toMatchObject({ startAt: plus(t0, 5).toISOString(), endAt: plus(t0, 65).toISOString() });
        expect(ok.json.booking.original).toMatchObject({ startAt: t0.toISOString(), endAt: plus(t0, 60).toISOString() });
        expect(ok.json.lostMinutes).toBe(0);
        expect(ok.json.lateStartMinutes).toBe(5);
        expect(ok.json.session.earlyStartMinutes).toBeNull();
        expect(ok.json.booking.total.amountMinor).toBe(b.total.amountMinor);
        expect(ok.json.booking.shiftCount).toBe(0);
        expect(await q(`select count(*)::int n from booking_shifts where booking_id = $1`, [b.id])).toEqual([{ n: 0 }]);
        const alloc = await q(`select start_at, end_at from station_allocations where booking_id = $1 and active`, [b.id]);
        expect(alloc).toHaveLength(1);
        expect(new Date(alloc[0].start_at).toISOString()).toBe(plus(t0, 5).toISOString());
        expect(new Date(alloc[0].end_at).toISOString()).toBe(plus(t0, 65).toISOString());
        const audit = await q(`select after_redacted from audit_events where entity_id = $1 and action = 'booking.late_start'`, [b.id]);
        expect(audit).toHaveLength(1);
        expect(audit[0].after_redacted).toMatchObject({ lateMinutes: 5, lostMinutes: 0 });
        // replay does not move again or audit twice
        const again = await checkIn(b, plus(t0, 5));
        expect(again.status).toBe(200);
        expect(await q(`select count(*)::int n from audit_events where entity_id = $1 and action = 'booking.late_start'`, [b.id])).toEqual([{ n: 1 }]);
        expect(await cases(b.id)).toHaveLength(0);
      } finally {
        clock.freeze(null);
      }
    });

    it('a next booking right after: the end is the maximum that fits, the lost minutes are reported, and the session still starts', async () => {
      const s = await f.createStation('Late2');
      const t0 = slot(41);
      const b = await book(s, t0);
      await book(s, plus(t0, 60));
      clock.freeze(plus(t0, 5));
      try {
        const ok = await checkIn(b, plus(t0, 5));
        expect(ok.status, JSON.stringify(ok.json)).toBe(200);
        expect(ok.json.booking.state).toBe('live');
        expect(ok.json.booking.current).toMatchObject({ startAt: plus(t0, 5).toISOString(), endAt: plus(t0, 60).toISOString() });
        expect(ok.json.lostMinutes).toBe(5);
        const audit = await q(`select after_redacted from audit_events where entity_id = $1 and action = 'booking.late_start'`, [b.id]);
        expect(audit[0].after_redacted).toMatchObject({ lateMinutes: 5, lostMinutes: 5 });
      } finally {
        clock.freeze(null);
      }
    });

    it('a start on time changes nothing and an early start still moves the booking to now', async () => {
      const s = await f.createStation('Late3');
      const t0 = slot(42);
      const onTime = await book(s, t0);
      clock.freeze(t0);
      try {
        const ok = await checkIn(onTime, t0);
        expect(ok.status).toBe(200);
        expect(ok.json.booking.current.endAt).toBe(plus(t0, 60).toISOString());
        expect(ok.json.lostMinutes).toBe(0);
        expect(await q(`select count(*)::int n from audit_events where entity_id = $1 and action = 'booking.late_start'`, [onTime.id])).toEqual([{ n: 0 }]);
      } finally {
        clock.freeze(null);
      }
      const s2 = await f.createStation('Late3b');
      const t1 = slot(43);
      const early = await book(s2, t1);
      const now = plus(t1, -30);
      clock.freeze(now);
      try {
        const ok = await checkIn(early, now);
        expect(ok.status, JSON.stringify(ok.json)).toBe(200);
        expect(ok.json.booking.current).toMatchObject({ startAt: now.toISOString(), endAt: plus(now, 60).toISOString() });
        expect(ok.json.session.earlyStartMinutes).toBe(30);
      } finally {
        clock.freeze(null);
      }
    });

    it('still needs the customer code (staff correction skips it) and leaves the shift allowance alone', async () => {
      const s = await f.createStation('Late4');
      const t0 = slot(44);
      const b = await book(s, t0);
      clock.freeze(plus(t0, 4));
      try {
        const none = await f.rawPost(`/bookings/${b.id}/check-in`, { actualArrivalAt: plus(t0, 4).toISOString(), expectedVersion: b.version }, f.admin, idem());
        expect(none.status).toBe(400);
        expect(JSON.stringify(none.json)).toContain('code_required');
        const ok = await checkIn(b, plus(t0, 4));
        expect(ok.status, JSON.stringify(ok.json)).toBe(200);
        expect(await q(`select shift_count from bookings where id = $1`, [b.id])).toEqual([{ shift_count: 0 }]);
      } finally {
        clock.freeze(null);
      }
    });
  });

  describe('walk-in create + start', () => {
    it('the server stamps the start: a stale client start is replaced by the server time', async () => {
      const s = await f.createStation('Walk1');
      const stale = plus(new Date(), -4); // inside the old 5 minute tolerance
      const qt = await f.quote({ stationId: s, startAt: stale, walkIn: true });
      const created = await f.book(qt.json.quoteId, qt.json.total.amountMinor, 'cash', true);
      expect(created.status, JSON.stringify(created.json)).toBe(201);
      const startMs = new Date(created.json.booking.current.startAt).getTime();
      expect(Math.abs(startMs - Date.now())).toBeLessThan(60_000);
      expect(created.json.booking.current.endAt).toBe(new Date(startMs + 60 * 60_000).toISOString());
      const s2 = await f.createStation('Walk1b');
      const way = await f.bookAt({ stationId: s2, startAt: plus(new Date(), -120), walkIn: true }); // older than the tolerance: stamped, not refused
      expect(way.status, JSON.stringify(way.json)).toBe(201);
      expect(Math.abs(new Date(way.json.booking.current.startAt).getTime() - Date.now())).toBeLessThan(60_000);
    });

    it.each<[string, { method: 'cash'; paid?: string }]>([
      ['cash paid in full', { method: 'cash' }],
      ['pay at end (nothing paid)', { method: 'cash', paid: '0' }],
      ['part paid', { method: 'cash', paid: '5000' }],
    ])('%s: started at once, no attention case while it runs', async (_n, o) => {
      const s = await f.createStation(`Walk-${_n}`);
      const { b, started } = await walkInStart(s, o);
      expect(started.json.booking.state).toBe('live');
      expect(started.json.booking.requiresCheckinCode).toBe(false);
      expect(await q(`select state from attention_cases where booking_id = $1`, [b.id])).toEqual([]);
      if (o.paid !== undefined) {
        // the running session shows what is unpaid (badge + Mark collected) instead of an attention case
        expect(started.json.booking.permittedActions).toContain('collect_payment');
        expect(started.json.booking.due.amountMinor).toBe(String(Number(b.total.amountMinor) - Number(o.paid)));
        const row = (await f.get(`/sessions?status=live`)).json.items.find((x: any) => x.bookingId === b.id);
        expect(row.due.amountMinor).toBe(started.json.booking.due.amountMinor);
      } else {
        expect(started.json.booking.due).toBeNull();
      }
    });

    it('UPI with the UTR entered at create is confirmed at create: no payment_confirmation, started at once', async () => {
      const s = await f.createStation('Walk-upi');
      const { b, started } = await walkInStart(s, { method: 'upi', utr: 'WALKUTR0001' });
      expect(started.json.booking.state).toBe('live');
      expect(started.json.booking.payment.confirmed).toBe(true);
      expect(await q(`select state from attention_cases where booking_id = $1`, [b.id])).toEqual([]);
      expect(await q(`select method, state, utr from payments where booking_id = $1`, [b.id])).toEqual([{ method: 'upi', state: 'captured', utr: 'WALKUTR0001' }]);
      // the same reference cannot be reused
      const s2 = await f.createStation('Walk-upi2');
      const qt = await f.quote({ stationId: s2, startAt: new Date(), walkIn: true });
      const dup = await f.post('/bookings', { quoteId: qt.json.quoteId, paymentMethod: 'upi', expectedQuoteTotal: qt.json.total, walkIn: true, utr: 'walkutr0001' }, f.admin, idem());
      expect(dup.status).toBe(409);
      expect(dup.json.code).toBe('DUPLICATE_UTR');
    });

    it('a walk-in is never missed: no missed_checkin case, an old unstarted one can still be started', async () => {
      const s = await f.createStation('Walk-missed');
      const qt = await f.quote({ stationId: s, startAt: new Date(), walkIn: true });
      const created = await f.book(qt.json.quoteId, qt.json.total.amountMinor, 'cash', true);
      expect(created.status).toBe(201);
      const b = created.json.booking;
      clock.freeze(plus(new Date(), 40)); // far beyond the show-up grace
      try {
        expect(await h.app.get(BookingChangesService).sweepShowups()).toBeGreaterThanOrEqual(0);
        expect(await q(`select 1 from attention_cases where booking_id = $1 and kind = 'missed_checkin'`, [b.id])).toEqual([]);
        expect((await f.get(`/bookings/${b.id}`)).json.state).toBe('confirmed');
        const ok = await checkIn(b, new Date(Date.now() + 40 * 60_000));
        expect(ok.status, JSON.stringify(ok.json)).toBe(200);
        expect(ok.json.booking.state).toBe('live');
        expect(ok.json.booking.current.endAt).toBe(new Date(new Date(ok.json.booking.current.startAt).getTime() + 60 * 60_000).toISOString());
      } finally {
        clock.freeze(null);
      }
    });
  });

  describe('Attention Needed holds exceptions only', () => {
    it('an outstanding_dues case opens when the session completes with money owed (not while it runs)', async () => {
      const s = await f.createStation('Dues1');
      const { b, started } = await walkInStart(s, { method: 'cash', paid: '5000' });
      expect(await cases(b.id)).toHaveLength(0);
      const done = await complete(started);
      expect(done.status, JSON.stringify(done.json)).toBe(200);
      expect((await cases(b.id)).map((c) => c.kind)).toEqual(['outstanding_dues']);
      const pay = await f.post(`/bookings/${b.id}/payments/cash`, {}, f.admin, idem());
      expect(pay.status, JSON.stringify(pay.json)).toBe(201);
      expect(await cases(b.id)).toHaveLength(0);
    });

    it('a paid-in-full session completes without any case', async () => {
      const s = await f.createStation('Dues2');
      const { b, started } = await walkInStart(s, { method: 'cash' });
      expect((await complete(started)).status).toBe(200);
      expect(await q(`select 1 from attention_cases where booking_id = $1 and kind = 'outstanding_dues'`, [b.id])).toEqual([]);
    });

    it('a customer UPI booking still opens payment_confirmation; a staff walk-in UPI does not', async () => {
      const s = await f.createStation('Cust-upi');
      const start = slot(50);
      const call = (method: string, path: string, body?: unknown) =>
        fetch(capi(path), { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }).then(async (r) => ({ status: r.status, json: (await r.json().catch(() => null)) as any }));
      const qt = await call('POST', `/venues/${f.v}/quotes`, { stationId: s, players: 2, startAt: start.toISOString(), durationMinutes: 60 });
      expect(qt.status, JSON.stringify(qt.json)).toBe(201);
      const bk = await call('POST', `/venues/${f.v}/bookings`, { quoteId: qt.json.quoteId, expectedQuoteTotal: qt.json.total, paymentMethod: 'upi', utr: 'CUSTUTR0001' });
      expect(bk.status, JSON.stringify(bk.json)).toBe(201);
      expect((await cases(bk.json.id)).map((c) => c.kind)).toEqual(['payment_confirmation']);
    });

    it('existing open dues cases of a running session are not listed and are closed when the booking is next touched', async () => {
      const s = await f.createStation('Dues3');
      const { b } = await walkInStart(s, { method: 'cash', paid: '5000' });
      // what the old "payment reminder" left behind
      await q(`insert into attention_cases (venue_id, booking_id, kind, dedupe_key, reason) values ($1, $2, 'outstanding_dues', $3, 'Session is running with unpaid')`, [f.v, b.id, `outstanding_dues:${b.id}`]);
      const list = await f.get('/attention?state=open&kind=outstanding_dues');
      expect(list.json.items.filter((x: any) => x.bookingId === b.id)).toHaveLength(0);
      const part = await f.post(`/bookings/${b.id}/payments/cash`, { amountMinor: '1000' }, f.admin, idem());
      expect(part.status, JSON.stringify(part.json)).toBe(201);
      expect(await cases(b.id)).toHaveLength(0);
      expect(await cases(b.id, 'resolved')).toEqual([{ kind: 'outstanding_dues', state: 'resolved', resolution: 'moved to the session badge' }]);
    });
  });
});
