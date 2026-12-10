import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { ClockService } from '../../src/common/clock';
import { BookingChangesService } from '../../src/modules/bookings/booking-changes.service';
import { createFixture, idem, slot, type Fixture } from '../helpers/fixture';
import { startHarness, type TestHarness } from '../helpers/test-app';

const plus = (d: Date, min: number) => new Date(d.getTime() + min * 60_000);

describe('manual shift, late arrival, check-in, sessions, show-up expiry, cancellation and no-show (real PostgreSQL)', () => {
  let h: TestHarness;
  let f: Fixture;
  let pool: Pool;
  let clock: ClockService;
  beforeAll(async () => {
    h = await startHarness();
    f = await createFixture(h, 'lc', { stations: 3 });
    pool = new Pool({ connectionString: h.databaseUrl, max: 2 });
    clock = h.app.get(ClockService);
  });
  afterAll(async () => {
    clock.freeze(null);
    await pool?.end();
    await h?.close();
  });

  const book = async (stationId: string, startAt: Date, minutes = 60) => {
    const r = await f.bookAt({ stationId, startAt, minutes });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    return r.json.booking as any;
  };
  const checkIn = (b: any, at: Date, extra: object = {}, key = idem()) =>
    f.post(`/bookings/${b.id}/check-in`, { actualArrivalAt: at.toISOString(), expectedVersion: b.version, ...extra }, f.admin, key);

  describe('shift', () => {
    it('allows exactly one full-duration shift, keeps price and duration, logs the event, rejects a second', async () => {
      const s = f.stationIds[0]!;
      const t0 = slot(2);
      const b = await book(s, t0);
      const search = await f.post(`/bookings/${b.id}/shift-search`, { from: t0.toISOString(), to: plus(t0, 240).toISOString() });
      expect(search.status).toBe(200);
      expect(search.json.originalDurationMinutes).toBe(60);
      expect(search.json.slots.some((x: any) => x.status === 'full')).toBe(true);
      const newStart = plus(t0, 120);
      const r = await f.post(`/bookings/${b.id}/shift`, { startAt: newStart.toISOString(), expectedVersion: b.version, reason: 'customer asked' }, f.admin, idem());
      expect(r.status, JSON.stringify(r.json)).toBe(200);
      expect(r.json.shiftUid).toBeTruthy();
      expect(r.json.booking).toMatchObject({ shiftCount: 1, reservedMinutes: 60, state: 'confirmed' });
      expect(r.json.booking.current.startAt).toBe(newStart.toISOString());
      expect(r.json.booking.current.endAt).toBe(plus(newStart, 60).toISOString());
      expect(r.json.booking.original.startAt).toBe(t0.toISOString());
      expect(r.json.booking.total.amountMinor).toBe(b.total.amountMinor);
      expect(r.json.booking.permittedActions).not.toContain('shift');
      expect(r.json.booking.shifts).toHaveLength(1);
      const second = await f.post(`/bookings/${b.id}/shift`, { startAt: plus(newStart, 120).toISOString(), expectedVersion: r.json.booking.version, reason: 'again' }, f.admin, idem());
      expect(second.status).toBe(409);
      expect(second.json.code).toBe('SHIFT_LIMIT');
      // old slot is free again, new slot is taken
      expect((await f.bookAt({ stationId: s, startAt: t0 })).status).toBe(201);
      expect((await f.bookAt({ stationId: s, startAt: newStart })).json.code).toBe('STATION_CONFLICT');
      const ev = await pool.query(`select count(*)::int n from booking_shifts where booking_id = $1`, [b.id]);
      expect(ev.rows[0].n).toBe(1);
      const audit = await pool.query(`select count(*)::int n from audit_events where entity_id = $1 and action = 'booking.shifted'`, [b.id]);
      expect(audit.rows[0].n).toBe(1);
    });

    it('rejects partial-only slots (SHIFT_PARTIAL_ONLY), busy slots, earlier starts, stale versions', async () => {
      const s = f.stationIds[1]!;
      const t0 = slot(6);
      const b = await book(s, t0);
      await book(s, plus(t0, 150)); // blocks 150..210
      const partial = await f.post(`/bookings/${b.id}/shift`, { startAt: plus(t0, 120).toISOString(), expectedVersion: b.version, reason: 'try' }, f.admin, idem());
      expect(partial.status).toBe(422);
      expect(partial.json.code).toBe('SHIFT_PARTIAL_ONLY');
      expect(partial.json.details).toMatchObject({ availableMinutes: 30, requiredMinutes: 60 });
      const busy = await f.post(`/bookings/${b.id}/shift`, { startAt: plus(t0, 180).toISOString(), expectedVersion: b.version, reason: 'try' }, f.admin, idem());
      expect(busy.json.code).toBe('STATION_CONFLICT');
      const earlier = await f.post(`/bookings/${b.id}/shift`, { startAt: plus(t0, -30).toISOString(), expectedVersion: b.version, reason: 'try' }, f.admin, idem());
      expect(earlier.status).toBe(400);
      const stale = await f.post(`/bookings/${b.id}/shift`, { startAt: plus(t0, 240).toISOString(), expectedVersion: b.version + 5, reason: 'try' }, f.admin, idem());
      expect(stale.json.code).toBe('VERSION_CONFLICT');
      const still = await f.get(`/bookings/${b.id}`);
      expect(still.json.shiftCount).toBe(0); // failed attempts never consume the allowance
    });

    it('late-arrival adjustment grants the full original duration from arrival and does not consume the shift', async () => {
      const s = f.stationIds[2]!;
      const t0 = slot(10);
      const b = await book(s, t0, 90);
      const arrival = plus(t0, 40);
      clock.freeze(plus(arrival, 1));
      const adj = await f.post(`/bookings/${b.id}/adjust-arrival`, { actualArrivalAt: arrival.toISOString(), expectedVersion: b.version, reason: 'traffic' }, f.admin, idem());
      clock.freeze(null);
      expect(adj.status, JSON.stringify(adj.json)).toBe(200);
      expect(adj.json).toMatchObject({ shiftCount: 0, reservedMinutes: 90, state: 'confirmed' });
      expect(adj.json.current.startAt).toBe(arrival.toISOString());
      expect(adj.json.current.endAt).toBe(plus(arrival, 90).toISOString());
      expect(adj.json.total.amountMinor).toBe(b.total.amountMinor); // original quote, no repricing
      expect(adj.json.adjustments).toHaveLength(1);
      expect(adj.json.permittedActions).toContain('shift');
      const shifted = await f.post(`/bookings/${b.id}/shift`, { startAt: plus(t0, 240).toISOString(), expectedVersion: adj.json.version, reason: 'still allowed' }, f.admin, idem());
      expect(shifted.status, JSON.stringify(shifted.json)).toBe(200);
      expect(shifted.json.booking.shiftCount).toBe(1);
    });

    it('adjustment fails (no shortening, no overlap) when the extended interval collides with the next booking', async () => {
      const s = await f.createStation('Adj');
      const t0 = slot(14);
      const b = await book(s, t0);
      await book(s, plus(t0, 60));
      clock.freeze(plus(t0, 31));
      const r = await f.post(`/bookings/${b.id}/adjust-arrival`, { actualArrivalAt: plus(t0, 30).toISOString(), expectedVersion: b.version, reason: 'late' }, f.admin, idem());
      clock.freeze(null);
      expect(r.status).toBe(409);
      expect(r.json.code).toBe('STATION_CONFLICT');
      const same = await f.get(`/bookings/${b.id}`);
      expect(same.json.current.startAt).toBe(t0.toISOString()); // unchanged: the whole change rolled back
    });
  });

  describe('check-in, sessions, show-up expiry', () => {
    describe('early start moves the booking', () => {
      it('is refused while the previous booking still holds the station', async () => {
        const s = await f.createStation('Early1');
        const t0 = slot(17);
        await book(s, plus(t0, -60));
        const b = await book(s, t0);
        clock.freeze(plus(t0, -30)); // inside the previous booking
        const busy = await checkIn(b, plus(t0, -30));
        clock.freeze(null);
        expect(busy.status).toBe(409);
        expect(busy.json.code).toBe('STATION_CONFLICT');
        expect(busy.json.message).toMatch(/previous session/);
        const same = await f.get(`/bookings/${b.id}`);
        expect(same.json).toMatchObject({ state: 'confirmed', shiftCount: 0 });
        expect(same.json.current.startAt).toBe(t0.toISOString()); // nothing changed
      });

      it('is refused when the next booking starts inside the new window, and changes nothing', async () => {
        const s = await f.createStation('Early2');
        const t0 = slot(20);
        const b = await book(s, t0);
        await book(s, plus(t0, -60)); // runs t0-60..t0 and starts inside the new window [t0-90, t0-30]
        clock.freeze(plus(t0, -90));
        const r = await checkIn(b, plus(t0, -90));
        clock.freeze(null);
        expect(r.status).toBe(409);
        expect(r.json.code).toBe('STATION_CONFLICT');
        expect(r.json.message).toMatch(/booked from/);
        const same = await f.get(`/bookings/${b.id}`);
        expect(same.json.state).toBe('confirmed');
        expect(same.json.current.endAt).toBe(plus(t0, 60).toISOString());
        const n = await pool.query(`select count(*)::int n from sessions where booking_id = $1`, [b.id]);
        expect(n.rows[0].n).toBe(0);
      });

      it('another customer\'s live checkout hold inside the new window refuses the early start until the hold is released', async () => {
        const s = await f.createStation('Early6');
        const t0 = slot(26);
        const b = await book(s, t0);
        const other = await f.createCustomer('Hold Holly');
        const now = plus(t0, -45);
        try {
          clock.freeze(now);
          const q = await f.quote({ stationId: s, startAt: plus(t0, -35), minutes: 30, customerId: other, walkIn: true });
          expect(q.status, JSON.stringify(q.json)).toBe(201); // a bare quote holds nothing
          const held = await f.post(`/quotes/${q.json.quoteId}/hold`);
          expect(held.status, JSON.stringify(held.json)).toBe(200);
          const refused = await checkIn(b, now);
          expect(refused.status).toBe(409);
          expect(refused.json.details?.reason).toBe('checkout_hold');
          expect((await f.get(`/bookings/${b.id}`)).json.current.startAt).toBe(t0.toISOString()); // nothing moved
          expect((await f.post(`/quotes/${q.json.quoteId}/release-hold`)).json.released).toBe(true);
          const ok = await checkIn(b, now);
          expect(ok.status, JSON.stringify(ok.json)).toBe(200);
          expect(ok.json.booking.current.startAt).toBe(now.toISOString());
        } finally {
          clock.freeze(null);
        }
      });

      it('moves the booking to [now, now + paid minutes], frees the old slot, keeps price, shiftCount and history, and replays idempotently', async () => {
        const s = await f.createStation('Early3');
        const t0 = slot(23);
        const b = await book(s, t0);
        const now = plus(t0, -45);
        clock.freeze(now);
        const key = idem();
        const ok = await checkIn(b, now, {}, key);
        expect(ok.status, JSON.stringify(ok.json)).toBe(200);
        expect(ok.json.booking.state).toBe('live');
        expect(ok.json.booking.current.startAt).toBe(now.toISOString());
        expect(ok.json.booking.current.endAt).toBe(plus(now, 60).toISOString());
        expect(ok.json.booking.original.startAt).toBe(t0.toISOString());
        expect(ok.json.booking.original.endAt).toBe(plus(t0, 60).toISOString());
        expect(ok.json.booking.total.amountMinor).toBe(b.total.amountMinor); // never repriced
        expect(ok.json.booking.shiftCount).toBe(0);
        expect(ok.json.booking.shifts).toHaveLength(0);
        expect(ok.json.session).toMatchObject({ state: 'live', actualStartAt: now.toISOString(), earlyStartMinutes: 45 });
        expect(ok.json.booking.session.earlyStartMinutes).toBe(45);

        const audit = await pool.query(`select before_redacted, after_redacted, reason from audit_events where entity_id = $1 and action = 'booking.early_start'`, [b.id]);
        expect(audit.rows).toHaveLength(1);
        expect(audit.rows[0].reason).toBe('early start');
        expect(new Date(audit.rows[0].before_redacted.endAt).toISOString()).toBe(plus(t0, 60).toISOString());
        expect(audit.rows[0].after_redacted.earlyStartMinutes).toBe(45);
        const shifts = await pool.query(`select count(*)::int n from booking_shifts where booking_id = $1`, [b.id]);
        expect(shifts.rows[0].n).toBe(0);
        const alloc = await pool.query(`select start_at, end_at from station_allocations where booking_id = $1 and active`, [b.id]);
        expect(alloc.rows).toHaveLength(1);
        expect(new Date(alloc.rows[0].start_at).toISOString()).toBe(now.toISOString());
        expect(new Date(alloc.rows[0].end_at).toISOString()).toBe(plus(now, 60).toISOString());

        // replay with the same key and with a new key: same session, no second move
        const again = await checkIn(b, now, {}, key);
        expect(again.json.session.id).toBe(ok.json.session.id);
        const other = await checkIn(b, now);
        expect(other.status).toBe(200);
        expect(other.json.booking.current.startAt).toBe(now.toISOString());
        const events = await pool.query(`select count(*)::int n from audit_events where entity_id = $1 and action = 'booking.early_start'`, [b.id]);
        expect(events.rows[0].n).toBe(1);

        clock.freeze(null);
        // the old, later slot is free again for someone else; the moved window is taken
        expect((await f.bookAt({ stationId: s, startAt: plus(t0, 15) })).status).toBe(201);
        expect((await f.bookAt({ stationId: s, startAt: plus(t0, -30) })).json.code).toBe('STATION_CONFLICT');
      });

      it('ends at the moved end: no overrun at the new end, an overrun case when the session runs past it', async () => {
        const s = await f.createStation('Early4');
        const t0 = slot(26);
        const b = await book(s, t0);
        const now = plus(t0, -120);
        clock.freeze(now);
        const ok = await checkIn(b, now);
        expect(ok.status, JSON.stringify(ok.json)).toBe(200);
        clock.freeze(plus(now, 75)); // 15 min past the MOVED end, still before the old booked end
        const done = await f.post(`/sessions/${ok.json.session.id}/complete`, { actualEndAt: plus(now, 75).toISOString(), expectedVersion: ok.json.session.version }, f.admin, idem());
        clock.freeze(null);
        expect(done.status, JSON.stringify(done.json)).toBe(200);
        const cases = await pool.query(`select reason from attention_cases where booking_id = $1 and kind = 'overrun'`, [b.id]);
        expect(cases.rows).toHaveLength(1);
        expect(cases.rows[0].reason).toMatch(/15 min past the booked end/);
      });

      it('a 9 minute overrun opens no attention case, an 11 minute overrun does (issue #49)', async () => {
        const s = await f.createStation('Tol1');
        const t0 = slot(52);
        const b = await book(s, t0);
        clock.freeze(t0);
        const ok = await checkIn(b, t0);
        expect(ok.status, JSON.stringify(ok.json)).toBe(200);
        const endAt = plus(t0, 69); // booked 60 minutes: 9 over
        clock.freeze(endAt);
        const done = await f.post(`/sessions/${ok.json.session.id}/complete`, { actualEndAt: endAt.toISOString(), expectedVersion: ok.json.session.version }, f.admin, idem());
        expect(done.status, JSON.stringify(done.json)).toBe(200);
        const none = await pool.query(`select id from attention_cases where booking_id = $1 and kind = 'overrun'`, [b.id]);
        expect(none.rows).toHaveLength(0);
        const s2 = await f.createStation('Tol2');
        const t1 = slot(54);
        const b2 = await book(s2, t1);
        clock.freeze(t1);
        const ok2 = await checkIn(b2, t1);
        expect(ok2.status, JSON.stringify(ok2.json)).toBe(200);
        const end2 = plus(t1, 71); // 11 over
        clock.freeze(end2);
        const done2 = await f.post(`/sessions/${ok2.json.session.id}/complete`, { actualEndAt: end2.toISOString(), expectedVersion: ok2.json.session.version }, f.admin, idem());
        clock.freeze(null);
        expect(done2.status, JSON.stringify(done2.json)).toBe(200);
        const one = await pool.query(`select reason from attention_cases where booking_id = $1 and kind = 'overrun'`, [b2.id]);
        expect(one.rows).toHaveLength(1);
      });

      it('a late start runs the full purchased minutes from the actual start and records no early minutes', async () => {
        const s = await f.createStation('Early5');
        const t0 = slot(29);
        const b = await book(s, t0);
        clock.freeze(plus(t0, 5));
        const ok = await checkIn(b, plus(t0, 5));
        clock.freeze(null);
        expect(ok.status, JSON.stringify(ok.json)).toBe(200);
        expect(ok.json.booking.current.startAt).toBe(plus(t0, 5).toISOString());
        expect(ok.json.booking.current.endAt).toBe(plus(t0, 65).toISOString());
        expect(ok.json.lostMinutes).toBe(0);
        expect(ok.json.session.earlyStartMinutes).toBeNull();
      });
    });

    it('a live booking offers the session actions itself, so every screen can show them (issue 31)', async () => {
      const s = await f.createStation('PA-live');
      const t0 = slot(18);
      const b = await book(s, t0);
      expect(b.permittedActions).not.toContain('complete_session');
      clock.freeze(plus(t0, 5));
      const ok = await checkIn(b, plus(t0, 5));
      expect(ok.status, JSON.stringify(ok.json)).toBe(200);
      expect(ok.json.booking.permittedActions).toEqual(expect.arrayContaining(['complete_session', 'add_bar_order']));
      expect(ok.json.booking.permittedActions).not.toContain('collect_payment'); // paid in full
      const got = await f.get(`/bookings/${b.id}`);
      expect(got.json.permittedActions).toEqual(expect.arrayContaining(['complete_session', 'add_bar_order']));
      const fl = await f.get('/live-floor');
      expect(typeof fl.json.showupGraceMinutes).toBe('number');
      clock.freeze(null);
    });

    it('check-in is idempotent, and completion is idempotent without overtime billing', async () => {
      const s = await f.createStation('C1');
      const t0 = slot(16);
      const b = await book(s, t0);
      clock.freeze(plus(t0, 5));
      const key = idem();
      const ok = await checkIn(b, plus(t0, 5), {}, key);
      expect(ok.status, JSON.stringify(ok.json)).toBe(200);
      expect(ok.json.booking.state).toBe('live');
      expect(ok.json.session).toMatchObject({ state: 'live', actualArrivalAt: plus(t0, 5).toISOString() });
      expect(ok.json.session.actualStartAt).toBe(plus(t0, 5).toISOString());
      const again = await checkIn(b, plus(t0, 5), {}, key);
      expect(again.json.session.id).toBe(ok.json.session.id);
      const otherKey = await checkIn(b, plus(t0, 5));
      expect(otherKey.status).toBe(200);
      expect(otherKey.json.session.id).toBe(ok.json.session.id);
      const n = await pool.query(`select count(*)::int n from sessions where booking_id = $1`, [b.id]);
      expect(n.rows[0].n).toBe(1);

      clock.freeze(plus(t0, 80)); // 15 minutes past the paid end (the late start ran 5 past to 65)
      const done = await f.post(`/sessions/${ok.json.session.id}/complete`, { actualEndAt: plus(t0, 80).toISOString(), expectedVersion: ok.json.session.version }, f.admin, idem());
      expect(done.status, JSON.stringify(done.json)).toBe(200);
      expect(done.json.session).toMatchObject({ state: 'completed', actualEndAt: plus(t0, 80).toISOString() });
      expect(done.json.booking.state).toBe('completed');
      expect(done.json.booking.current.endAt).toBe(plus(t0, 65).toISOString()); // a late start ran the full 60 minutes from 5 past; the interval is otherwise untouched
      expect(done.json.booking.total.amountMinor).toBe(b.total.amountMinor); // no overtime charge
      const done2 = await f.post(`/sessions/${ok.json.session.id}/complete`, { actualEndAt: plus(t0, 80).toISOString(), expectedVersion: ok.json.session.version }, f.admin, idem());
      expect(done2.status).toBe(200);
      expect(done2.json.session.state).toBe('completed');
      const att = await f.get('/attention?kind=overrun');
      expect(att.json.items.filter((x: any) => x.bookingId === b.id)).toHaveLength(1);
      clock.freeze(null);
    });

    it('ending a session early frees the station at once for live floor, availability and a new booking (issue #4)', async () => {
      const s = await f.createStation('C1b');
      const t0 = slot(30);
      const b = await book(s, t0, 120);
      clock.freeze(plus(t0, 5));
      const ci = await checkIn(b, plus(t0, 5));
      expect(ci.status, JSON.stringify(ci.json)).toBe(200);
      clock.freeze(plus(t0, 30));
      const done = await f.post(`/sessions/${ci.json.session.id}/complete`, { actualEndAt: plus(t0, 30).toISOString(), expectedVersion: ci.json.session.version }, f.admin, idem());
      expect(done.status, JSON.stringify(done.json)).toBe(200);
      const active = await pool.query(`select count(*)::int n from station_allocations where booking_id = $1 and active`, [b.id]);
      expect(active.rows[0].n).toBe(0);
      const fl = await f.get(`/live-floor?at=${plus(t0, 31).toISOString()}`);
      expect(fl.status).toBe(200);
      expect(fl.json.stations.find((x: any) => x.stationId === s).allocation).toBeNull();
      const again = await f.bookAt({ stationId: s, startAt: plus(t0, 60), minutes: 30 });
      expect(again.status, JSON.stringify(again.json)).toBe(201);
      clock.freeze(null);
    });

    it('after the show-up deadline the booking is released to attention, its slot is free, and recovery is audited', async () => {
      const s = await f.createStation('C2');
      const t0 = slot(18);
      const b = await book(s, t0);
      clock.freeze(plus(t0, 16)); // default grace 10
      const late = await checkIn(b, plus(t0, 16));
      expect(late.status).toBe(422);
      expect(late.json.code).toBe('SHOWUP_EXPIRED');
      const rel = await f.get(`/bookings/${b.id}`);
      expect(rel.json.state).toBe('released_attention');
      expect(rel.json.shiftCount).toBe(0); // no automatic shift
      const alloc = await pool.query(`select count(*)::int n from station_allocations where booking_id = $1 and active`, [b.id]);
      expect(alloc.rows[0].n).toBe(0); // released booking holds no allocation
      const cases = await f.get('/attention?state=open&kind=missed_checkin');
      const mine = cases.json.items.filter((c: any) => c.bookingId === b.id);
      expect(mine).toHaveLength(1);
      // station is bookable by someone else now
      clock.freeze(null);
      const live = await f.get('/live-floor');
      expect(live.json.attention.map((x: any) => x.bookingId)).toContain(b.id);

      // recovery takes an optional reason (never mandatory); this one gives none
      clock.freeze(plus(t0, 20));
      const rec = await checkIn(rel.json, plus(t0, 20));
      expect(rec.status, JSON.stringify(rec.json)).toBe(200);
      expect(rec.json.booking.state).toBe('live');
      const resolved = await f.get('/attention?state=resolved');
      expect(resolved.json.items.map((c: any) => c.bookingId)).toContain(b.id);
      const aud = await pool.query(`select count(*)::int n from audit_events where entity_id = $1 and action = 'booking.checkin_recovered'`, [b.id]);
      expect(aud.rows[0].n).toBe(1);
      clock.freeze(null);
    });

    it('recovery fails with STATION_CONFLICT if someone else took the released slot', async () => {
      const s = await f.createStation('C3');
      const t0 = slot(20);
      const b = await book(s, t0);
      clock.freeze(plus(t0, 20));
      await checkIn(b, plus(t0, 20)); // expires it
      const taken = await f.bookAt({ stationId: s, startAt: plus(t0, 20), walkIn: true });
      expect(taken.status, JSON.stringify(taken.json)).toBe(201);
      const cur = (await f.get(`/bookings/${b.id}`)).json;
      const rec = await checkIn(cur, plus(t0, 20), { reason: 'oops' });
      expect(rec.status).toBe(409);
      expect(rec.json.code).toBe('STATION_CONFLICT');
      expect((await f.get(`/bookings/${b.id}`)).json.state).toBe('released_attention');
      clock.freeze(null);
    });

    it('zero grace allows check-in only at the start instant and sweeps expire due bookings', async () => {
      const s = await f.createStation('C4');
      // New venues start with show-up version 1 (graceMinutes 10, seeded at venue creation).
      const pub = await f.post('/policies/versions', { expectedVersion: 1, payload: { kind: 'showup', graceMinutes: 0 } }, f.admin, idem());
      expect(pub.status).toBe(201);
      const t0 = slot(22);
      const b = await book(s, t0);
      clock.freeze(plus(t0, 1));
      const changes = h.app.get(BookingChangesService);
      expect(await changes.sweepShowups()).toBeGreaterThanOrEqual(1);
      expect((await f.get(`/bookings/${b.id}`)).json.state).toBe('released_attention');
      expect(await changes.sweepShowups()).toBe(0); // idempotent
      const cases = await pool.query(`select count(*)::int n from attention_cases where booking_id = $1`, [b.id]);
      expect(cases.rows[0].n).toBe(1);
      clock.freeze(null);
      const back = await f.post('/policies/versions', { expectedVersion: 2, payload: { kind: 'showup', graceMinutes: 10 } }, f.admin, idem());
      expect(back.status).toBe(201);
    });
  });

  describe('cancellation and no-show', () => {
    it('previews fee/refund from policy, cancels once with a fresh preview, releases the slot', async () => {
      const pol = await f.post('/policies/versions', { expectedVersion: 0, payload: { kind: 'cancellation', mode: 'percent', percent: 10 } }, f.admin, idem());
      expect(pol.status, JSON.stringify(pol.json)).toBe(201);
      const s = await f.createStation('X1');
      const t0 = slot(24);
      const b = await book(s, t0);
      const prev = await f.post(`/bookings/${b.id}/cancel-preview`, { reason: 'plans changed' });
      expect(prev.status).toBe(200);
      // the cash booking captured 60 min x 250 = 15000 paise; 10% fee (half-up) = 1500, refund = 13500
      expect(prev.json.captured.amountMinor).toBe('15000');
      expect(prev.json.fee.amountMinor).toBe('1500');
      expect(prev.json.refund.amountMinor).toBe('13500');
      const noPreview = await f.post(`/bookings/${b.id}/cancel`, { expectedVersion: b.version, previewId: '00000000-0000-4000-8000-000000000000', reason: 'x' }, f.admin, idem());
      expect(noPreview.status).toBe(404);
      const stale = await f.post(`/bookings/${b.id}/cancel`, { expectedVersion: b.version + 3, previewId: prev.json.previewId, reason: 'x' }, f.admin, idem());
      expect(stale.json.code).toBe('VERSION_CONFLICT');
      const key = idem();
      const c = await f.post(`/bookings/${b.id}/cancel`, { expectedVersion: b.version, previewId: prev.json.previewId, reason: 'plans changed' }, f.admin, key);
      expect(c.status, JSON.stringify(c.json)).toBe(200);
      expect(c.json.booking.state).toBe('cancelled');
      expect(c.json.refund).toMatchObject({ requiredMinor: '13500', feeMinor: '1500', state: 'processed' });
      expect(c.json.refund.refunds).toHaveLength(1);
      expect((await f.get('/refunds')).json.items.map((r: { amount: { amountMinor: string } }) => r.amount.amountMinor)).toEqual(['13500']);
      expect((await f.post(`/bookings/${b.id}/cancel`, { expectedVersion: b.version, previewId: prev.json.previewId, reason: 'plans changed' }, f.admin, key)).json.booking.id).toBe(b.id);
      expect((await f.bookAt({ stationId: s, startAt: t0 })).status).toBe(201);
      const again = await f.post(`/bookings/${b.id}/cancel-preview`, {});
      expect(again.status).toBe(422);
      expect(again.json.code).toBe('INVALID_TRANSITION');
    });

    it('a cancellation preview goes stale when the booking changes', async () => {
      const s = await f.createStation('X2');
      const b = await book(s, slot(26));
      const prev = await f.post(`/bookings/${b.id}/cancel-preview`, {});
      const sh = await f.post(`/bookings/${b.id}/shift`, { startAt: plus(slot(26), 120).toISOString(), expectedVersion: b.version, reason: 'move' }, f.admin, idem());
      expect(sh.status).toBe(200);
      const r = await f.post(`/bookings/${b.id}/cancel`, { expectedVersion: sh.json.booking.version, previewId: prev.json.previewId, reason: 'x' }, f.admin, idem());
      expect(r.status).toBe(409);
      expect(r.json.code).toBe('VERSION_CONFLICT');
    });

    it('no-show requires the show-up deadline to have passed, then forfeits and releases', async () => {
      const s = await f.createStation('N1');
      const t0 = slot(28);
      const b = await book(s, t0);
      const early = await f.post(`/bookings/${b.id}/no-show`, { expectedVersion: b.version, reason: 'did not come' }, f.admin, idem());
      expect(early.status).toBe(422);
      expect(early.json.code).toBe('INVALID_TRANSITION');
      clock.freeze(plus(t0, 20));
      const ok = await f.post(`/bookings/${b.id}/no-show`, { expectedVersion: b.version, reason: 'did not come' }, f.admin, idem());
      clock.freeze(null);
      expect(ok.status, JSON.stringify(ok.json)).toBe(200);
      expect(ok.json.booking.state).toBe('no_show');
      expect(ok.json.forfeiture.payment).toBe('forfeited');
      // forfeiture is real: the captured payment is kept and no refund is created automatically
      const money = await pool.query(`select (select count(*)::int from payments where booking_id = $1 and state = 'captured') p, (select count(*)::int from refunds r join payments x on x.id = r.payment_id where x.booking_id = $1) r`, [b.id]);
      expect(money.rows[0]).toEqual({ p: 1, r: 0 });
      const alloc = await pool.query(`select count(*)::int n from station_allocations where booking_id = $1 and active`, [b.id]);
      expect(alloc.rows[0].n).toBe(0);
      const live = await f.post(`/bookings/${b.id}/cancel-preview`, {});
      expect(live.json.code).toBe('INVALID_TRANSITION');
    });

    it('attention resolution runs the chosen explicit action', async () => {
      const s = await f.createStation('R1');
      const t0 = slot(30);
      const b = await book(s, t0);
      clock.freeze(plus(t0, 20));
      await changesExpire(b.id);
      const cases = await f.get('/attention?state=open&kind=missed_checkin');
      const c = cases.json.items.find((x: any) => x.bookingId === b.id);
      const cur = (await f.get(`/bookings/${b.id}`)).json;
      const wait = await f.post(`/attention/${c.id}/resolve`, { action: 'wait', reason: 'wait for customer', expectedVersion: c.version }, f.admin, idem());
      expect(wait.json.case.state).toBe('open');
      const done = await f.post(`/attention/${c.id}/resolve`, { action: 'confirm_no_show', reason: 'customer never came', expectedVersion: c.version, actionPayload: { bookingVersion: cur.version } }, f.admin, idem());
      clock.freeze(null);
      expect(done.status, JSON.stringify(done.json)).toBe(200);
      expect(done.json.case.state).toBe('resolved');
      expect(done.json.entity.booking.state).toBe('no_show');
    });

    async function changesExpire(id: string) {
      expect(await h.app.get(BookingChangesService).expireShowupIfDue(f.v, id)).toBe(true);
    }
  });
  describe('additional shift and recovery scenarios', () => {
    it('search changes nothing; a shift may overlap its own original interval; an accessory shortage at the target start rejects the shift and preserves the booking', async () => {
      const s = await f.createStation('E1');
      const t0 = slot(40);
      const b = await book(s, t0);
      const search = await f.post(`/bookings/${b.id}/shift-search`, { from: t0.toISOString(), to: plus(t0, 180).toISOString() });
      expect(search.status).toBe(200);
      const same = (await f.get(`/bookings/${b.id}`)).json;
      expect(same.version).toBe(b.version);
      expect(same.shiftCount).toBe(0);
      const own = await f.post(`/bookings/${b.id}/shift`, { startAt: plus(t0, 30).toISOString(), expectedVersion: b.version, reason: 'overlaps own original' }, f.admin, idem());
      expect(own.status, JSON.stringify(own.json)).toBe(200);
      expect(own.json.booking.current.startAt).toBe(plus(t0, 30).toISOString());

      const a = await f.createStation('E2');
      const c = await f.createStation('E3');
      const acc = await f.post('/accessories', { name: 'Single pad', totalQty: 1, compatibleStationIds: [a, c] });
      const t1 = slot(44);
      const bA = (await f.bookAt({ stationId: a, startAt: t1, accessoryId: acc.json.id })).json.booking;
      expect((await f.bookAt({ stationId: c, startAt: plus(t1, 120), accessoryId: acc.json.id })).status).toBe(201);
      const blocked = await f.post(`/bookings/${bA.id}/shift`, { startAt: plus(t1, 120).toISOString(), expectedVersion: bA.version, reason: 'try' }, f.admin, idem());
      expect(blocked.status).toBe(409);
      expect(blocked.json.code).toBe('ACCESSORY_STOCK_EXHAUSTED');
      const kept = (await f.get(`/bookings/${bA.id}`)).json;
      expect(kept).toMatchObject({ shiftCount: 0, state: 'confirmed', version: bA.version });
      expect(kept.current.startAt).toBe(t1.toISOString());
      const active = await pool.query(`select count(*)::int n from station_allocations where booking_id = $1 and active`, [bA.id]);
      const accActive = await pool.query(`select count(*)::int n from accessory_allocations where booking_id = $1 and active`, [bA.id]);
      expect(active.rows[0].n).toBe(1);
      expect(accActive.rows[0].n).toBe(1);
    });

    it('a released booking is shifted through attention resolution: same booking id, one shift event, original quote kept after a tariff change', async () => {
      const s = await f.createStation('E4');
      const t2 = slot(48);
      const b = await book(s, t2);
      clock.freeze(plus(t2, 20));
      expect(await h.app.get(BookingChangesService).expireShowupIfDue(f.v, b.id)).toBe(true);
      const released = (await f.get(`/bookings/${b.id}`)).json;
      expect(released.state).toBe('released_attention');
      const lines = [30, 60, 90, 120].map((m) => ({ targetKind: 'station_type', targetId: f.typeId, durationMinutes: m, amountMinor: String(m * 900) }));
      expect((await f.post('/pricing/versions', { expectedVersion: 1, payload: { lines } }, f.admin, idem())).status).toBe(201);
      const c = (await f.get('/attention?state=open&kind=missed_checkin')).json.items.find((x: any) => x.bookingId === b.id);
      const r = await f.post(`/attention/${c.id}/resolve`, { action: 'shift', reason: 'customer wants a later slot', expectedVersion: c.version, actionPayload: { bookingVersion: released.version, startAt: plus(t2, 120).toISOString() } }, f.admin, idem());
      clock.freeze(null);
      expect(r.status, JSON.stringify(r.json)).toBe(200);
      expect(r.json.case.state).toBe('resolved');
      expect(r.json.entity.booking).toMatchObject({ id: b.id, reference: b.reference, state: 'confirmed', shiftCount: 1 });
      expect(r.json.entity.booking.total.amountMinor).toBe(b.total.amountMinor); // quote unchanged by the new tariff
      expect(r.json.entity.booking.shifts).toHaveLength(1);
      const ev = await pool.query(`select count(*)::int n from booking_shifts where booking_id = $1`, [b.id]);
      expect(ev.rows[0].n).toBe(1);
    });
  });
});
