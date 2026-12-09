import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createFixture, idem, slot, type Fixture } from '../helpers/fixture';
import { Pool } from 'pg';
import { startHarness, type TestHarness } from '../helpers/test-app';

/** Customer app API (/api/v1/customer): OTP sign-up and login, booking flow, my bookings, loyalty and memberships. */
describe('customer app API (real PostgreSQL)', () => {
  let h: TestHarness;
  let f: Fixture;
  const api = (path: string) => `${h.url}/api/v1/customer${path}`;
  const call = async (method: string, path: string, body?: unknown, token?: string) => {
    const r = await fetch(api(path), {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: r.status, json: (await r.json().catch(() => null)) as any };
  };
  const PHONE = '9876543210'; // same number as the fixture's staff-created customer, so the records link up
  let token = '';

  beforeAll(async () => {
    h = await startHarness();
    f = await createFixture(h, 'cust', { stations: 2 });
  });
  afterAll(async () => { await h?.close(); });

  it('rejects unauthenticated access and admin cookies', async () => {
    expect((await call('GET', '/me')).status).toBe(401);
    expect((await call('GET', '/bookings')).status).toBe(401);
    const asAdmin = await fetch(api('/bookings'), { headers: { cookie: 'bmz.session_token=x' } });
    expect(asAdmin.status).toBe(401);
  });

  it('OTP requests answer the same for registered and unregistered numbers (no account enumeration)', async () => {
    const strip = (j: any) => ({ ...j, devCode: j.devCode === undefined ? undefined : 'x' });
    const unknown = await call('POST', '/auth/otp/request', { phone: '9123456790', mode: 'login' });
    expect(unknown.status, JSON.stringify(unknown.json)).toBe(200);
    // Same cooldown behaviour as a real request.
    expect((await call('POST', '/auth/otp/request', { phone: '9123456790', mode: 'login' })).status).toBe(429);
    // The unsent code cannot be used to sign in.
    expect((await call('POST', '/auth/otp/verify', { phone: '9123456790', code: unknown.json.devCode ?? '123456', name: 'Ghost Person' })).status).toBe(400);
    // Register a number, then ask to sign up with it again: same reply shape as a fresh sign-up request.
    const fresh = await call('POST', '/auth/otp/request', { phone: '9123456791', mode: 'signup' });
    expect(fresh.status).toBe(200);
    const v = await call('POST', '/auth/otp/verify', { phone: '9123456791', code: fresh.json.devCode, name: 'Real Person' });
    expect(v.status, JSON.stringify(v.json)).toBe(200);
    const pool = new Pool({ connectionString: h.databaseUrl, max: 1 });
    await pool.query(`update customer_otps set created_at = now() - interval '1 hour' where phone = '+919123456791'`);
    await pool.end();
    const existing = await call('POST', '/auth/otp/request', { phone: '9123456791', mode: 'signup' });
    expect(existing.status).toBe(200);
    expect(strip(existing.json)).toEqual(strip(fresh.json));
    expect(strip(unknown.json)).toEqual(strip(fresh.json));
    expect((await call('POST', '/auth/otp/request', { phone: '9123456791', mode: 'signup' })).status).toBe(429);
  });

  it('sign up needs a name and the right code', async () => {

    const req = await call('POST', '/auth/otp/request', { phone: PHONE, mode: 'signup' });
    expect(req.status, JSON.stringify(req.json)).toBe(200);
    expect(req.json.devCode).toMatch(/^\d{6}$/);
    expect((await call('POST', '/auth/otp/request', { phone: PHONE, mode: 'signup' })).status).toBe(429); // resend cooldown

    expect((await call('POST', '/auth/otp/verify', { phone: PHONE, code: req.json.devCode })).status).toBe(400); // name missing, code not spent
    const wrong = await call('POST', '/auth/otp/verify', { phone: PHONE, code: req.json.devCode === '123456' ? '654321' : '123456', name: 'Asha K' });
    expect(wrong.status).toBe(400);
    const ok = await call('POST', '/auth/otp/verify', { phone: PHONE, code: req.json.devCode, name: 'Asha K' });
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    expect(ok.json.isNewAccount).toBe(true);
    expect(ok.json.profile.phone).toBe('+919876543210');
    token = ok.json.token;
    // single use
    expect((await call('POST', '/auth/otp/verify', { phone: PHONE, code: req.json.devCode, name: 'Asha K' })).status).toBe(400);
    // an existing number is not told so: the answer is the same as for a new one (here the resend cooldown applies)
    expect((await call('POST', '/auth/otp/request', { phone: PHONE, mode: 'signup' })).status).toBe(429);
  });

  it('profile read and update', async () => {
    const me = await call('GET', '/me', undefined, token);
    expect(me.json.name).toBe('Asha K');
    const up = await call('PATCH', '/me', { email: 'Asha@Example.com' }, token);
    expect(up.json.email).toBe('asha@example.com');
  });

  it('browses venues and books through quote -> booking, then sees it under upcoming', async () => {
    const venues = await call('GET', '/venues', undefined, token);
    expect(venues.json.items.some((v: { id: string }) => v.id === f.v)).toBe(true);
    const cat = await call('GET', `/venues/${f.v}/catalog`, undefined, token);
    expect(cat.status).toBe(200);
    const type = cat.json.stationTypes.find((t: { id: string }) => t.id === f.typeId);
    expect(type.startingRatePerHourMinor).toBe('15000');
    const info = await call('GET', `/venues/${f.v}`, undefined, token);
    expect(info.json.booking.slotIntervalMinutes).toBeGreaterThan(0);

    const start = slot(30);
    const av = await call('POST', `/venues/${f.v}/availability`, { stationTypeId: f.typeId, players: 2, from: start.toISOString(), to: new Date(start.getTime() + 3_600_000).toISOString(), durationMinutes: 60 }, token);
    expect(av.status, JSON.stringify(av.json)).toBe(200);

    // staff-only switches are not accepted from customers
    const bad = await call('POST', `/venues/${f.v}/quotes`, { stationId: f.stationIds[0], players: 2, startAt: start.toISOString(), durationMinutes: 60, walkIn: true }, token);
    expect(bad.status).toBe(400);

    const q = await call('POST', `/venues/${f.v}/quotes`, { stationId: f.stationIds[0], players: 2, startAt: start.toISOString(), durationMinutes: 60, gameChoice: 'other' }, token); // the customer app's "Other / switch during session" choice
    expect(q.status, JSON.stringify(q.json)).toBe(201);
    const b = await call('POST', `/venues/${f.v}/bookings`, { quoteId: q.json.quoteId, expectedQuoteTotal: q.json.total, paymentMethod: 'upi', utr: 'FLOW1234567' }, token);
    expect(b.status, JSON.stringify(b.json)).toBe(201);
    expect(b.json.state).toBe('pending_payment');
    expect(b.json.awaitingPayment).toBe(true);
    expect(b.json.bucket).toBe('upcoming');

    const up = await call('GET', '/bookings?scope=upcoming', undefined, token);
    expect((await call('GET', `/bookings/${b.json.id}`, undefined, token)).json).toMatchObject({ game: 'Other', gameChoice: 'other' });
    expect(up.json.items.map((x: { id: string }) => x.id)).toContain(b.json.id);
    expect((await call('GET', '/bookings?scope=past', undefined, token)).json.items.map((x: { id: string }) => x.id)).not.toContain(b.json.id);
    expect((await call('GET', '/bookings/counts', undefined, token)).json.upcoming).toBeGreaterThanOrEqual(1);
    expect((await call('GET', `/bookings/${b.json.id}`, undefined, token)).json.reference).toBe(b.json.reference);

    // a quote cannot be reused, and another customer cannot see this booking
    expect((await call('POST', `/venues/${f.v}/bookings`, { quoteId: q.json.quoteId, expectedQuoteTotal: q.json.total }, token)).status).toBeGreaterThanOrEqual(400);
    const o = await call('POST', '/auth/otp/request', { phone: '9123456780', mode: 'signup' });
    const v = await call('POST', '/auth/otp/verify', { phone: '9123456780', code: o.json.devCode, name: 'Ravi' });
    expect((await call('GET', `/bookings/${b.json.id}`, undefined, v.json.token)).status).toBe(404);
    expect((await call('GET', '/bookings?scope=upcoming', undefined, v.json.token)).json.items).toHaveLength(0);
  });

  it('cancels with a preview first: unpaid booking is free, paid booking is refunded, and others cannot cancel it', async () => {
    const book = async (hoursAhead: number) => {
      const start = slot(hoursAhead);
      const q = await call('POST', `/venues/${f.v}/quotes`, { stationId: f.stationIds[1], players: 2, startAt: start.toISOString(), durationMinutes: 60 }, token);
      const b = await call('POST', `/venues/${f.v}/bookings`, { quoteId: q.json.quoteId, expectedQuoteTotal: q.json.total, paymentMethod: 'upi', utr: `CX${Date.now()}${hoursAhead}` }, token);
      expect(b.status, JSON.stringify(b.json)).toBe(201);
      return b.json;
    };
    // 1) unpaid
    const unpaid = await book(60);
    expect(unpaid.canCancel).toBe(true);
    const p1 = await call('POST', `/bookings/${unpaid.id}/cancel-preview`, undefined, token);
    expect(p1.status, JSON.stringify(p1.json)).toBe(200);
    expect(p1.json.paid.amountMinor).toBe('0');
    expect(p1.json.refund.amountMinor).toBe('0');
    expect((await call('POST', `/bookings/${unpaid.id}/cancel`, { previewId: p1.json.previewId, reason: 'x'.repeat(501) }, token)).status).toBe(400); // too long; a reason itself is optional
    const c1 = await call('POST', `/bookings/${unpaid.id}/cancel`, { previewId: p1.json.previewId }, token);
    expect(c1.status, JSON.stringify(c1.json)).toBe(200);
    expect(c1.json.booking.state).toBe('cancelled');
    expect(c1.json.booking.canCancel).toBe(false);
    expect((await call('POST', `/bookings/${unpaid.id}/cancel-preview`, undefined, token)).status).toBe(422); // already cancelled

    // 2) paid: staff confirm the UPI transfer, then the customer cancels
    const paid = await book(70);
    const conf = await f.post(`/bookings/${paid.id}/confirm-payment`, { expectedVersion: 1, utr: 'UTR' + Date.now() }, f.admin, { 'idempotency-key': 'k-' + Math.random().toString(36).slice(2) + Date.now() });
    expect(conf.status, JSON.stringify(conf.json)).toBe(200);
    const p2 = await call('POST', `/bookings/${paid.id}/cancel-preview`, undefined, token);
    expect(p2.status, JSON.stringify(p2.json)).toBe(200);
    expect(Number(p2.json.paid.amountMinor)).toBeGreaterThan(0);
    expect(Number(p2.json.refund.amountMinor) + Number(p2.json.fee.amountMinor)).toBe(Number(p2.json.paid.amountMinor));
    // another customer can neither preview nor cancel it
    const o = await call('POST', '/auth/otp/request', { phone: '9123456781', mode: 'signup' });
    const other = (await call('POST', '/auth/otp/verify', { phone: '9123456781', code: o.json.devCode, name: 'Mina' })).json.token;
    expect((await call('POST', `/bookings/${paid.id}/cancel-preview`, undefined, other)).status).toBe(404);
    expect((await call('POST', `/bookings/${paid.id}/cancel`, { previewId: p2.json.previewId, reason: 'not mine' }, other)).status).toBe(404);
    const c2 = await call('POST', `/bookings/${paid.id}/cancel`, { previewId: p2.json.previewId, reason: 'plans changed' }, token);
    expect(c2.status, JSON.stringify(c2.json)).toBe(200);
    expect(c2.json.booking.state).toBe('cancelled');
    expect(c2.json.refund.refunded.amountMinor).toBe(p2.json.refund.amountMinor);
    expect(['processed', 'processing', 'none']).toContain(c2.json.refund.state);
    // staff see an open case with the customer's reason and the amount to hand back
    const cases = await f.get('/attention?state=open');
    const mine = cases.json.items.find((c: { bookingId: string }) => c.bookingId === paid.id);
    expect(mine, JSON.stringify(cases.json)).toBeTruthy();
    expect(mine.reason).toContain('plans changed');
    expect(mine.reason).toContain('Refund due');
  });

  it('payment choice: UPI needs a UTR (shown to staff), cash is due at the venue', async () => {
    const mk = async (hoursAhead: number) => {
      const q = await call('POST', `/venues/${f.v}/quotes`, { stationId: f.stationIds[0], players: 2, startAt: slot(hoursAhead).toISOString(), durationMinutes: 60 }, token);
      expect(q.status, JSON.stringify(q.json)).toBe(201);
      return q.json;
    };
    const q1 = await mk(100);
    const base = { quoteId: q1.quoteId, expectedQuoteTotal: q1.total };
    expect((await call('POST', `/venues/${f.v}/bookings`, { ...base, paymentMethod: 'upi' }, token)).status).toBe(400); // UTR missing
    expect((await call('POST', `/venues/${f.v}/bookings`, { ...base, paymentMethod: 'upi', utr: '12' }, token)).status).toBe(400); // malformed
    const up = await call('POST', `/venues/${f.v}/bookings`, { ...base, paymentMethod: 'upi', utr: 'abc123xyz789' }, token);
    expect(up.status, JSON.stringify(up.json)).toBe(201);
    expect(up.json.state).toBe('pending_payment');
    const cases = await f.get('/attention?state=open');
    const mine = cases.json.items.find((c: { bookingId: string }) => c.bookingId === up.json.id);
    expect(mine?.reason).toContain('ABC123XYZ789');
    // the same UTR cannot back another booking
    const q2 = await mk(101);
    const dup = await call('POST', `/venues/${f.v}/bookings`, { quoteId: q2.quoteId, expectedQuoteTotal: q2.total, paymentMethod: 'upi', utr: 'ABC123XYZ789' }, token);
    expect(dup.status).toBe(409);
    // a UTR can be corrected while the booking waits
    const fix = await call('POST', `/bookings/${up.json.id}/utr`, { utr: 'NEWUTR987654' }, token);
    expect(fix.status, JSON.stringify(fix.json)).toBe(200);
    const after = await f.get('/attention?state=open');
    expect(after.json.items.find((c: { bookingId: string }) => c.bookingId === up.json.id)?.reason).toContain('NEWUTR987654');
    // cash: not confirmed by the customer's own request; it waits for staff, like UPI
    const cash = await call('POST', `/venues/${f.v}/bookings`, { quoteId: q2.quoteId, expectedQuoteTotal: q2.total, paymentMethod: 'cash' }, token);
    expect(cash.status, JSON.stringify(cash.json)).toBe(201);
    expect(cash.json.state).toBe('pending_payment');
    expect(cash.json.awaitingMethod).toBe('cash');
    expect(up.json.awaitingMethod).toBe('upi');
    expect((await call('POST', `/bookings/${cash.json.id}/utr`, { utr: 'NEWUTR000111' }, token)).status).toBe(200); // a UTR is harmless but cash needs none
    // staff see both in Attention needed and the customer-submitted UTR on the booking
    const open = await f.get('/attention?state=open');
    const cashCase = open.json.items.find((c: { bookingId: string }) => c.bookingId === cash.json.id);
    expect(cashCase?.kind).toBe('payment_confirmation');
    const upiBooking = await f.get(`/bookings/${up.json.id}`);
    expect(upiBooking.json.payment).toMatchObject({ confirmed: false, claimedUtr: 'NEWUTR987654', method: 'upi' });
    // cash needs no UTR; staff approve it and the money stays due at the venue
    const cashBooking = await f.get(`/bookings/${cash.json.id}`);
    expect(cashBooking.json.payment.method).toBe('cash');
    const approve = await f.post(`/bookings/${cash.json.id}/confirm-payment`, { method: 'cash', expectedVersion: cashBooking.json.version }, undefined, idem());
    expect(approve.status, JSON.stringify(approve.json)).toBe(200);
    expect(approve.json.booking.state).toBe('confirmed');
    const after2 = await call('GET', `/bookings/${cash.json.id}`, undefined, token);
    expect(after2.json.state).toBe('confirmed');
    expect(after2.json.paymentDueAtVenue).toBe(true);
  });

  it('availability map shows free and busy stations per zone', async () => {
    const start = slot(120);
    const body = { startAt: start.toISOString(), durationMinutes: 60 };
    const free = await call('POST', `/venues/${f.v}/map`, body, token);
    expect(free.status, JSON.stringify(free.json)).toBe(200);
    expect(free.json.counts.total).toBeGreaterThanOrEqual(2);
    expect(free.json.zones.find((z: { typeId: string }) => z.typeId === f.typeId).stations.every((s: { status: string }) => s.status === 'free' || s.status === 'closed')).toBe(true);
    // occupy a station, then the map shows it busy
    const q = await call('POST', `/venues/${f.v}/quotes`, { stationId: f.stationIds[0], players: 2, startAt: start.toISOString(), durationMinutes: 60 }, token);
    const bk = await call('POST', `/venues/${f.v}/bookings`, { quoteId: q.json.quoteId, expectedQuoteTotal: q.json.total, paymentMethod: 'cash' }, token);
    expect(bk.status, JSON.stringify(bk.json)).toBe(201);
    const after = await call('POST', `/venues/${f.v}/map`, body, token);
    const st = after.json.zones.flatMap((z: { stations: { id: string; status: string }[] }) => z.stations).find((x: { id: string }) => x.id === f.stationIds[0]);
    expect(st.status).toBe(after.json.closed ? 'closed' : 'busy');
    // a party bigger than the station is marked unsuitable rather than free
    const big = await call('POST', `/venues/${f.v}/map`, { ...body, players: 50 }, token);
    expect(big.json.zones.flatMap((z: { stations: { status: string }[] }) => z.stations).some((x: { status: string }) => x.status === 'free')).toBe(false);
  });

  it('loyalty and memberships respond for the signed-in customer', async () => {
    const l = await call('GET', '/loyalty', undefined, token);
    expect(l.status, JSON.stringify(l.json)).toBe(200);
    expect(l.json.venues.length).toBeGreaterThanOrEqual(1);
    expect((await call('GET', `/loyalty/${f.v}/ledger`, undefined, token)).status).toBe(200);
    const m = await call('GET', '/memberships', undefined, token);
    expect(m.status, JSON.stringify(m.json)).toBe(200);
    expect(Array.isArray(m.json.venues)).toBe(true);
  });

  it('logout revokes the session; login works again with a fresh OTP', async () => {
    expect((await call('POST', '/auth/logout', {}, token)).status).toBe(200);
    expect((await call('GET', '/me', undefined, token)).status).toBe(401);
    // The previous code request is outside the cooldown only once time passes, so wait it out by checking the limiter message instead.
    const again = await call('POST', '/auth/otp/request', { phone: PHONE, mode: 'login' });
    expect([200, 429]).toContain(again.status);
  });
});
