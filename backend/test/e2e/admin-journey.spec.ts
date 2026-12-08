import { createHash, createHmac, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, request, test, type APIRequestContext, type APIResponse } from '@playwright/test';
import { secretFromUri, totp } from '../helpers/totp';

/**
 * Black-box journey against the compiled server (dist/main.js) with MFA required, a mock gateway and the job
 * scheduler on. Acceptance IDs are tagged in test titles as [ID]. Run with `npm run test:e2e`.
 */
const BASE = process.env.E2E_BASE_URL!;
const PASSWORD = process.env.E2E_PASSWORD!;
const V = process.env.E2E_VENUE_ID!;
const V2 = process.env.E2E_VENUE2_ID!;
const WEBHOOK_SECRET = 'e2e-webhook-secret';
const ADMIN = `/api/v1/admin/venues/${V}`;
const ORIGIN = 'http://localhost:3000';

const idem = () => ({ 'idempotency-key': `e2e-${randomUUID()}` });
const plus = (d: Date, minutes: number) => new Date(d.getTime() + minutes * 60_000);
const slot = (hoursAhead: number) => new Date(Math.ceil((Date.now() + hoursAhead * 3_600_000) / 900_000) * 900_000);
const money = (n: string | number) => ({ amountMinor: String(n), currency: 'INR' });
const json = async (r: APIResponse) => { const t = await r.text(); try { return t ? JSON.parse(t) : undefined; } catch { return t; } };

async function newClient(): Promise<APIRequestContext> {
  return request.newContext({ baseURL: BASE, extraHTTPHeaders: { origin: ORIGIN } });
}

async function call(c: APIRequestContext, method: 'get' | 'post' | 'patch', path: string, body?: unknown, headers: Record<string, string> = {}) {
  const r = await c[method](path, { ...(body !== undefined ? { data: body } : {}), headers });
  return { status: r.status(), json: await json(r), headers: r.headers() };
}

const signIn = (c: APIRequestContext, email: string, password = PASSWORD) => call(c, 'post', '/api/auth/sign-in/email', { email, password });

let admin: APIRequestContext;
let staff: APIRequestContext;
let totpSecret: string;
const ids: Record<string, string> = {};

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  admin = await newClient();
  staff = await newClient();
});
test.afterAll(async () => { await admin.dispose(); await staff.dispose(); });

test.describe('authentication and MFA', () => {
  test('[S03][AU-02] unauthenticated and cross-origin requests are rejected, errors carry a correlation id', async () => {
    const anon = await newClient();
    // Every assertion carries the response, so an intermittent failure leaves its status, body and headers in the report.
    const why = (label: string, x: { status: number; json: unknown; headers: Record<string, string> }) => `${label}: ${x.status} ${JSON.stringify(x.json)} ${JSON.stringify(x.headers)}`;
    const r = await call(anon, 'get', `${ADMIN}/stations`);
    expect(r.status, why('anonymous stations', r)).toBe(401);
    expect(r.json?.code, why('anonymous stations', r)).toBe('AUTH_REQUIRED');
    expect(r.headers['x-correlation-id'], why('anonymous stations', r)).toBe(r.json?.correlationId);
    const wrong = await signIn(anon, 'owner@e2e.test', 'definitely-wrong-password');
    const unknown = await signIn(anon, 'nobody@e2e.test', 'definitely-wrong-password');
    expect(wrong.status, why('wrong password', wrong)).toBe(401);
    expect(unknown.status, why('unknown user', unknown)).toBe(401);
    expect(wrong.json?.message, `${why('wrong password', wrong)} | ${why('unknown user', unknown)}`).toBe(unknown.json?.message);
    const signup = await call(anon, 'post', '/api/auth/sign-up/email', { email: 'x@e2e.test', password: PASSWORD, name: 'x' });
    expect(signup.status, why('sign-up', signup)).toBeGreaterThanOrEqual(400);
    await anon.dispose();
  });

  test('[A-01][MFA] admin without TOTP is blocked, enrolls, and a new sign-in needs the second factor', async () => {
    expect((await signIn(admin, 'owner@e2e.test')).status).toBe(200);
    const blocked = await call(admin, 'get', '/api/v1/admin/venues');
    expect(blocked.json.code).toBe('MFA_REQUIRED');
    const enable = await call(admin, 'post', '/api/auth/two-factor/enable', { password: PASSWORD });
    expect(enable.status).toBe(200);
    totpSecret = secretFromUri(enable.json.totpURI);
    expect((await call(admin, 'post', '/api/auth/two-factor/verify-totp', { code: '000000' })).status).toBeGreaterThanOrEqual(400);
    expect((await call(admin, 'post', '/api/auth/two-factor/verify-totp', { code: totp(totpSecret) })).status).toBe(200);
    expect((await call(admin, 'get', '/api/v1/admin/venues')).status).toBe(200);
    expect((await call(admin, 'post', '/api/auth/two-factor/disable', { password: PASSWORD })).status).toBe(403);

    await admin.dispose();
    admin = await newClient();
    const first = await signIn(admin, 'owner@e2e.test');
    expect(first.json.twoFactorRedirect).toBe(true);
    expect((await call(admin, 'get', '/api/v1/admin/venues')).status).toBe(401);
    expect((await call(admin, 'post', '/api/auth/two-factor/verify-totp', { code: totp(totpSecret, Date.now() + 30_000) })).status).toBe(200);
    const me = await call(admin, 'get', '/api/v1/admin/me');
    expect(me.status).toBe(200);
    expect(me.json.mfaVerified).toBe(true);
  });

  test('[S03] cookie-authenticated mutation from an untrusted origin is refused', async () => {
    const r = await admin.post(`${ADMIN}/station-types`, { data: { name: 'Evil' }, headers: { origin: 'https://evil.example', ...idem() } });
    expect(r.status()).toBe(403);
  });

  test('a venue admin signs in and enrolls MFA as well', async () => {
    expect((await signIn(staff, 'desk@e2e.test')).status).toBe(200);
    const enable = await call(staff, 'post', '/api/auth/two-factor/enable', { password: PASSWORD });
    const secret = secretFromUri(enable.json.totpURI);
    expect((await call(staff, 'post', '/api/auth/two-factor/verify-totp', { code: totp(secret) })).status).toBe(200);
    expect((await call(staff, 'get', `${ADMIN}/stations`)).status).toBe(200);
  });
});

test.describe('setup, booking, payment, session, cancellation, refund, finance, reports', () => {
  test('configure station type, stations, customer and pricing', async () => {
    const type = await call(admin, 'post', `${ADMIN}/station-types`, { name: 'PS5' });
    expect(type.status).toBe(201);
    ids.typeId = type.json.id;
    for (let i = 1; i <= 6; i++) {
      const s = await call(admin, 'post', `${ADMIN}/stations`, { typeId: ids.typeId, label: `S${i}`, maxPlayers: 4 });
      expect(s.status, JSON.stringify(s.json)).toBe(201);
      ids[`s${i}`] = s.json.id;
    }
    const c = await call(admin, 'post', `${ADMIN}/customers`, { displayName: 'Asha', phone: '+91 98765 43210' });
    expect(c.status).toBe(201);
    ids.customer = c.json.id;
    const lines = [30, 60, 90, 120].map((m) => ({ targetKind: 'station_type', targetId: ids.typeId, durationMinutes: m, amountMinor: String(m * 250), mode: 'base' }));
    const p = await call(admin, 'post', `${ADMIN}/pricing/versions`, { expectedVersion: 0, payload: { lines } }, idem());
    expect(p.status, JSON.stringify(p.json)).toBe(201);
    // The journey books without choosing games; the game rule (on by default) has its own integration spec.
    const rule = await call(admin, 'post', `${ADMIN}/policies/versions`, { expectedVersion: 0, payload: { kind: 'booking_rules', requireGame: false } }, idem());
    expect(rule.status, JSON.stringify(rule.json)).toBe(201);
  });

  const quote = (stationId: string, startAt: Date, o: { minutes?: number; walkIn?: boolean } = {}) =>
    call(admin, 'post', `${ADMIN}/quotes`, { customerId: ids.customer, stationId, players: 2, startAt: startAt.toISOString(), durationMinutes: o.minutes ?? 60, ...(o.walkIn ? { walkIn: true } : {}) });
  const book = async (stationId: string, startAt: Date, method: 'cash' | 'razorpay' | 'upi', o: { minutes?: number; walkIn?: boolean } = {}) => {
    const q = await quote(stationId, startAt, o);
    expect(q.status, JSON.stringify(q.json)).toBe(201);
    return call(admin, 'post', `${ADMIN}/bookings`, { quoteId: q.json.quoteId, paymentMethod: method, expectedQuoteTotal: q.json.total, ...(o.walkIn ? { walkIn: true } : {}) }, idem());
  };

  test('[BK-01][BK-02] cash booking is confirmed, idempotent on replay, and an overlapping reservation is rejected', async () => {
    const start = slot(30);
    const q = await quote(ids.s1!, start);
    expect(q.json.total.amountMinor).toBe('15000');
    const key = idem();
    const body = { quoteId: q.json.quoteId, paymentMethod: 'cash', expectedQuoteTotal: q.json.total };
    const a = await call(admin, 'post', `${ADMIN}/bookings`, body, key);
    expect(a.status, JSON.stringify(a.json)).toBe(201);
    expect(a.json.booking.state).toBe('confirmed');
    ids.cashBooking = a.json.booking.id;
    const replay = await call(admin, 'post', `${ADMIN}/bookings`, body, key);
    expect(replay.headers['idempotency-replayed']).toBe('true');
    expect(replay.json.booking.id).toBe(a.json.booking.id);
    // The clash is caught at the quote (checkout) step: an interval that is really taken is refused before any booking is attempted.
    const clash = await quote(ids.s1!, plus(start, 30));
    expect(clash.status).toBe(409);
    expect(clash.json.code).toBe('STATION_CONFLICT');
  });

  test('[BK-03] a quote holds nothing; the checkout hold blocks others, is replaced by a newer one and released on request', async () => {
    const other = await call(admin, 'post', `${ADMIN}/customers`, { displayName: 'Other', phone: '+91 98765 43211' });
    expect(other.status).toBe(201);
    const t = slot(200);
    const mine = await quote(ids.s6!, t);
    const rival = await call(admin, 'post', `${ADMIN}/quotes`, { customerId: other.json.id, stationId: ids.s6, players: 2, startAt: t.toISOString(), durationMinutes: 60 });
    expect(rival.status, JSON.stringify(rival.json)).toBe(201); // a price check blocks nobody
    const held = await call(admin, 'post', `${ADMIN}/quotes/${mine.json.quoteId}/hold`, {});
    expect(held.status, JSON.stringify(held.json)).toBe(200);
    expect(held.json.expiresAt).toBeTruthy();
    const blocked = await call(admin, 'post', `${ADMIN}/quotes`, { customerId: other.json.id, stationId: ids.s6, players: 2, startAt: t.toISOString(), durationMinutes: 60 });
    expect(blocked.status).toBe(409);
    expect(blocked.json.details.reason).toBe('checkout_hold');
    // the same customer holding another quote replaces the first hold and frees its slot
    const elsewhere = await quote(ids.s5!, slot(201));
    expect((await call(admin, 'post', `${ADMIN}/quotes/${elsewhere.json.quoteId}/hold`, {})).status).toBe(200);
    expect((await call(admin, 'post', `${ADMIN}/quotes`, { customerId: other.json.id, stationId: ids.s6, players: 2, startAt: t.toISOString(), durationMinutes: 60 })).status).toBe(201);
    const rel = await call(admin, 'post', `${ADMIN}/quotes/${elsewhere.json.quoteId}/release-hold`, {});
    expect(rel.status).toBe(200);
    expect(rel.json.released).toBe(true);
  });

  test('[SH-01][SH-09] one shift is allowed, a second is rejected', async () => {
    const b = (await call(admin, 'get', `${ADMIN}/bookings/${ids.cashBooking}`)).json;
    const shifted = await call(admin, 'post', `${ADMIN}/bookings/${b.id}/shift`, { startAt: slot(32).toISOString(), expectedVersion: b.version, reason: 'customer asked' }, idem());
    expect(shifted.status, JSON.stringify(shifted.json)).toBe(200);
    const second = await call(admin, 'post', `${ADMIN}/bookings/${b.id}/shift`, { startAt: slot(34).toISOString(), expectedVersion: shifted.json.booking.version, reason: 'again' }, idem());
    expect(second.status).toBeGreaterThanOrEqual(400);
    expect(second.json.code).toBe('SHIFT_LIMIT');
  });

  test('[cancellation policy] cancel previews the fee, cancels with the preview and is idempotent', async () => {
    const b = (await call(admin, 'get', `${ADMIN}/bookings/${ids.cashBooking}`)).json;
    const prev = await call(admin, 'post', `${ADMIN}/bookings/${b.id}/cancel-preview`, { reason: 'plans changed' });
    expect(prev.status, JSON.stringify(prev.json)).toBeLessThan(300);
    const key = idem();
    const body = { expectedVersion: b.version, previewId: prev.json.previewId, reason: 'plans changed' };
    const c = await call(admin, 'post', `${ADMIN}/bookings/${b.id}/cancel`, body, key);
    expect(c.status, JSON.stringify(c.json)).toBe(200);
    expect((await call(admin, 'get', `${ADMIN}/bookings/${b.id}`)).json.state).toBe('cancelled');
    expect((await call(admin, 'post', `${ADMIN}/bookings/${b.id}/cancel`, body, key)).headers['idempotency-replayed']).toBe('true');
  });

  test('[P01][A-13] gateway booking confirms on a signed webhook, a bad signature is refused, repeated events leave one payment', async () => {
    const r = await book(ids.s2!, slot(36), 'razorpay');
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    expect(r.json.booking.state).toBe('pending_payment');
    ids.gwBooking = r.json.booking.id;
    const order = await call(admin, 'post', `${ADMIN}/payments/orders`, { bookingId: ids.gwBooking }, idem());
    expect(order.status, JSON.stringify(order.json)).toBe(201);
    const event = { event: 'payment.captured', payload: { payment: { entity: { id: `pay_e2e_${randomUUID().slice(0, 8)}`, order_id: order.json.providerOrderId, amount: Number(r.json.booking.total.amountMinor), currency: 'INR', status: 'captured', method: 'upi' } } } };
    const raw = JSON.stringify(event);
    const post = (sig: string, eventId: string) => admin.post('/api/v1/webhooks/razorpay', { data: raw, headers: { 'content-type': 'application/json', 'x-razorpay-signature': sig, 'x-razorpay-event-id': eventId } });
    expect((await post('0'.repeat(64), `evt_${randomUUID()}`)).status()).toBe(403);
    expect((await call(admin, 'get', `${ADMIN}/bookings/${ids.gwBooking}`)).json.state).toBe('pending_payment');
    const sig = createHmac('sha256', WEBHOOK_SECRET).update(raw).digest('hex');
    const evtId = `evt_${randomUUID()}`;
    const first = await post(sig, evtId);
    expect(first.status(), JSON.stringify(await json(first))).toBe(200);
    expect((await call(admin, 'get', `${ADMIN}/bookings/${ids.gwBooking}`)).json.state).toBe('confirmed');
    const dup = await post(sig, evtId); // same event id delivered again
    expect(dup.status()).toBe(200);
    const sameAgain = await post(sig, `evt_${randomUUID()}`); // same payment under a new event id
    expect(sameAgain.status()).toBe(200);
    const pays = await call(admin, 'get', `${ADMIN}/payments?bookingId=${ids.gwBooking}`);
    const mine = pays.json.items.filter((p: { bookingId: string }) => p.bookingId === ids.gwBooking);
    test.info().annotations.push({ type: 'measured', description: `webhook x3 (one duplicate event id, one repeated payment): ${mine.length} payment row(s) for the booking` });
    expect(mine).toHaveLength(1);
    expect(mine[0].state).toBe('captured');
  });

  test('[SU-01] walk-in booking, check-in, session completion', async () => {
        const start = new Date(Math.floor(Date.now() / 60_000) * 60_000);
    const r = await book(ids.s3!, start, 'cash', { walkIn: true });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    const b = r.json.booking;
    await new Promise((res) => setTimeout(res, Math.max(0, start.getTime() - Date.now() + 500))); // check-in opens at the scheduled start
    const ci = await call(admin, 'post', `${ADMIN}/bookings/${b.id}/check-in`, { actualArrivalAt: new Date().toISOString(), expectedVersion: b.version }, idem());
    expect(ci.status, JSON.stringify(ci.json)).toBe(200);
    expect(ci.json.booking.state).toBe('live');
    const live = await call(admin, 'get', `${ADMIN}/live-floor`);
    expect(live.status).toBe(200);
    const done = await call(admin, 'post', `${ADMIN}/sessions/${ci.json.session.id}/complete`, { actualEndAt: new Date().toISOString(), expectedVersion: ci.json.session.version }, idem());
    expect(done.status, JSON.stringify(done.json)).toBe(200);
    expect(done.json.session.state).toBe('completed');
  });

  test('[A-13] refund needs the reason and is bounded by the paid amount', async () => {
    const pays = await call(admin, 'get', `${ADMIN}/payments`);
    const cash = pays.json.items.find((p: { method: string; state: string; amount: { amountMinor: string } }) => p.method === 'cash' && p.state === 'captured');
    expect(cash).toBeTruthy();
    const url = `${ADMIN}/payments/${cash.id}/refunds`;
    expect((await call(admin, 'post', url, { amountMinor: '100', expectedVersion: cash.version }, idem())).status).toBe(400);
    const over = await call(admin, 'post', url, { amountMinor: String(Number(cash.amount.amountMinor) + 1), reason: 'too much', expectedVersion: cash.version }, idem());
    expect(over.status).toBeGreaterThanOrEqual(400);
    const ok = await call(admin, 'post', url, { amountMinor: '1000', reason: 'goodwill', expectedVersion: cash.version }, idem());
    expect(ok.status, JSON.stringify(ok.json)).toBe(201);
    const refunds = await call(admin, 'get', `${ADMIN}/refunds`);
    expect(refunds.json.items.some((r: { paymentId: string }) => r.paymentId === cash.id)).toBe(true);
  });

  test('[A-23] expense, daily closing preview and append-only closing revisions', async () => {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
    expect((await call(admin, 'post', `${ADMIN}/expenses`, { category: 'Snacks', businessDate: today, amount: money('2000'), method: 'cash' })).status).toBe(201);
    const prev = await call(admin, 'get', `${ADMIN}/daily-closing/${today}/preview`);
    expect(prev.status, JSON.stringify(prev.json)).toBe(200);
    const expected = Number(prev.json.expectedCashSignedMinor);
    const close = await call(admin, 'post', `${ADMIN}/daily-closing/${today}`, { actualCash: money(String(expected - 300)), expectedVersion: 1 }, idem());
    expect(close.status, JSON.stringify(close.json)).toBe(201);
    expect(close.json.differenceSignedMinor).toBe('-300');
    const stale = await call(admin, 'post', `${ADMIN}/daily-closing/${today}`, { actualCash: money(String(expected)), expectedVersion: 1 }, idem());
    expect(stale.status).toBe(409);
  });

  test('[O06][O07][A-24] reports respond, export runs as a job, checksum matches, CSV is formula-safe', async () => {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
    const q = `from=${today}&to=${today}`;
    for (const type of ['sales', 'bookings', 'occupancy', 'loyalty', 'cash']) {
      const r = await call(admin, 'get', `${ADMIN}/reports?${q}&type=${type}`);
      expect(r.status, `${type}: ${JSON.stringify(r.json)}`).toBe(200);
    }
    const evil = await call(admin, 'post', `${ADMIN}/customers`, { displayName: '=HYPERLINK("http://evil.example","x")', phone: '+91 91111 22222' });
    expect(evil.status).toBe(201);
    const created = await call(admin, 'post', `${ADMIN}/exports`, { type: 'customers', format: 'csv' }, idem());
    expect(created.status, JSON.stringify(created.json)).toBe(202);
    let status: { status: string; checksumSha256?: string; sha256?: string };
    const deadline = Date.now() + 30_000;
    for (;;) {
      status = (await call(admin, 'get', `${ADMIN}/exports/${created.json.id}`)).json;
      if (status.status === 'succeeded' || status.status === 'failed' || Date.now() > deadline) break;
      await new Promise((r) => setTimeout(r, 500));
    }
    expect(status.status).toBe('succeeded');
    const dl = await call(admin, 'get', `${ADMIN}/exports/${created.json.id}/download`);
    expect(dl.status).toBe(200);
    const bytes = Buffer.from(dl.json.contentBase64, 'base64');
    const digest = createHash('sha256').update(bytes).digest('hex');
    expect([status.checksumSha256, status.sha256, dl.json.checksumSha256, dl.json.sha256]).toContain(digest);
    const text = bytes.toString('utf8');
    expect(text).toContain('Asha');
    expect(text).not.toMatch(/(^|,|\n)"?=HYPERLINK/);
  });

  test('[O04] calendar returns events in range and rejects ranges over 366 days', async () => {
    const from = new Date().toISOString();
    const to = plus(new Date(), 60 * 24 * 3).toISOString();
    const r = await call(admin, 'get', `${ADMIN}/calendar?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const huge = await call(admin, 'get', `${ADMIN}/calendar?from=${encodeURIComponent(from)}&to=${encodeURIComponent(plus(new Date(), 60 * 24 * 400).toISOString())}`);
    expect(huge.status).toBe(400);
  });
});

test.describe('admin-only access, password reset, isolation and injection', () => {
  test('[U-12] the staff endpoints no longer exist', async () => {
    expect((await call(admin, 'get', `${ADMIN}/staff`)).status).toBe(404);
    expect((await call(admin, 'post', `${ADMIN}/staff`, { email: 'x@e2e.test', role: 'staff' }, idem())).status).toBe(404);
  });

  test('[U-13] an admin resets another admin\'s password: old password and sessions die, the temporary password works, the audit has the reason', async () => {
    const live = await newClient();
    expect((await signIn(live, 'newhire@e2e.test')).status).toBe(200);
    const session = await call(live, 'get', '/api/auth/get-session');
    const userId = session.json.user.id as string;
    const r = await call(admin, 'post', `/api/v1/admin/venues/${V2}/admins/${userId}/password-reset`, { reason: 'e2e reset' });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    expect((await call(live, 'get', '/api/auth/get-session')).json).toBeNull(); // the old session was revoked
    const fresh = await newClient();
    expect((await signIn(fresh, 'newhire@e2e.test')).status).toBeGreaterThanOrEqual(400); // old password
    expect((await signIn(fresh, 'newhire@e2e.test', r.json.temporaryPassword)).status).toBe(200);
    const audit = await call(admin, 'get', `/api/v1/admin/venues/${V2}/audit?action=admin.password_reset`);
    expect(audit.status, JSON.stringify(audit.json)).toBe(200);
    expect(audit.json.items).toHaveLength(1);
    expect(audit.json.items[0].reason).toBe('e2e reset');
    expect(JSON.stringify(audit.json)).not.toContain(r.json.temporaryPassword);
    await live.dispose();
    await fresh.dispose();
  });

  test('[AU-02] a venue-scoped admin cannot read the sibling venue and unknown venues look identical', async () => {
    const other = await call(staff, 'get', `/api/v1/admin/venues/${V2}/stations`);
    expect(other.status).toBe(404);
    const fake = await call(staff, 'get', `/api/v1/admin/venues/${randomUUID()}/stations`);
    expect(fake.status).toBe(404);
    expect(fake.json.code).toBe(other.json.code);
  });

  test('[S03] SQL and script payloads are stored and returned as data; unknown fields are rejected', async () => {
    const payload = `Robert'); DROP TABLE customers;-- <script>alert(1)</script>`;
    const c = await call(admin, 'post', `${ADMIN}/customers`, { displayName: payload, phone: '+91 90000 11111' });
    expect(c.status, JSON.stringify(c.json)).toBe(201);
    const got = await call(admin, 'get', `${ADMIN}/customers/${c.json.id}`);
    expect(got.json.displayName).toBe(payload);
    const search = await call(admin, 'get', `${ADMIN}/customers?q=${encodeURIComponent("' OR 1=1 --")}`);
    expect(search.status).toBe(200);
    expect(search.json.items.length).toBe(0);
    const mass = await call(admin, 'post', `${ADMIN}/customers`, { displayName: 'x', phone: '+91 90000 22222', orgId: randomUUID() });
    expect(mass.status).toBe(400);
    expect((await call(admin, 'get', `${ADMIN}/customers?limit=1`)).json.items.length).toBe(1);
    expect((await call(admin, 'get', `${ADMIN}/customers?limit=-1`)).status).toBe(400);
  });
});

test.describe('concurrency over real HTTP against the compiled build', () => {
  test('[B01] 20 simultaneous bookings for one station and interval produce exactly one booking', async () => {
    const start = slot(60);
    const quotes = await Promise.all(Array.from({ length: 20 }, async () => {
      // quotes do not hold the slot; one quote per request so each booking is an independent attempt
      const q = await call(admin, 'post', `${ADMIN}/quotes`, { customerId: ids.customer, stationId: ids.s4, players: 2, startAt: start.toISOString(), durationMinutes: 60 });
      return q;
    }));
    const usable = quotes.filter((q) => q.status === 201);
    expect(usable.length).toBeGreaterThan(0);
    // All quotes were taken before any booking exists, so each can attempt to book.
    const paymentCount = async () => {
      let n = 0;
      let cursor = '';
      for (;;) {
        const page = (await call(admin, 'get', `${ADMIN}/payments?limit=50${cursor}`)).json;
        n += page.items.length;
        if (!page.nextCursor) return n;
        cursor = `&cursor=${page.nextCursor}`;
      }
    };
    const paymentsBefore = await paymentCount();
    const t0 = Date.now();
    const results = await Promise.all(usable.map((q) => call(admin, 'post', `${ADMIN}/bookings`, { quoteId: q.json.quoteId, paymentMethod: 'cash', expectedQuoteTotal: q.json.total }, idem())));
    const elapsed = Date.now() - t0;
    const created = results.filter((r) => r.status === 201).length;
    const conflicts = results.filter((r) => r.status === 409 && r.json.code === 'STATION_CONFLICT').length;
    test.info().annotations.push({ type: 'measured', description: `${usable.length} requests, ${created} x 201, ${conflicts} x 409 STATION_CONFLICT, ${elapsed} ms` });
    const paymentsAfter = await paymentCount();
    test.info().annotations.push({ type: 'measured', description: `payment rows before ${paymentsBefore}, after ${paymentsAfter}` });
    expect(paymentsAfter - paymentsBefore).toBe(1); // no duplicate payment
    expect(created).toBe(1);
    expect(created + conflicts).toBe(usable.length);
    const list = await call(admin, 'get', `${ADMIN}/bookings?stationId=${ids.s4}&limit=100`);
    expect(list.status).toBe(200);
  });
});

test.describe('contract', () => {
  test('every operation in contracts/openapi.json is routed by the running app', async () => {
    const doc = JSON.parse(readFileSync(resolve(__dirname, '../../../contracts/openapi.json'), 'utf8'));
    const anon = await newClient();
    const unrouted: string[] = [];
    let count = 0;
    for (const [path, ops] of Object.entries<Record<string, unknown>>(doc.paths)) {
      for (const method of Object.keys(ops)) {
        if (!['get', 'post', 'patch', 'put', 'delete'].includes(method)) continue;
        count++;
        const url = path.replace(/\{[^}]+\}/g, () => '00000000-0000-4000-8000-000000000000');
        const r = await anon.fetch(url, { method: method.toUpperCase(), headers: { origin: ORIGIN }, ...(method === 'get' ? {} : { data: {} }) });
        const body = await json(r);
        // Anonymous callers get 401/403/400; only a router miss yields NOT_FOUND from the framework fallback.
        if (r.status() === 404 && !(body && typeof body === 'object' && body.code)) unrouted.push(`${method.toUpperCase()} ${path}`);
        if (r.status() === 404 && body?.message && /Cannot (GET|POST|PATCH|PUT|DELETE)/.test(String(body.message))) unrouted.push(`${method.toUpperCase()} ${path}`);
      }
    }
    const outside = Object.keys(doc.paths).filter((p) => !/^\/(api\/v1\/admin\/|api\/v1\/webhooks\/|health)/.test(p));
    test.info().annotations.push({ type: 'measured', description: `paths outside admin/webhook/health: ${JSON.stringify(outside)}` });
    expect(outside).toEqual([]); // no customer-facing routes exist
    test.info().annotations.push({ type: 'measured', description: `${count} operations probed, ${unrouted.length} unrouted` });
    expect(unrouted).toEqual([]);
    // 122 round-1 operations plus 15 round-2 operations (invoices, receipts, dues, lists, autopay, included usage, password reset).
    // Round 3: minus 3 staff routes (U-12), plus password reset and customer dues collection.
    // Round 4: plus bundles (6), loyalty pools (3) and membership UPI confirmation (1).
    // Later rounds added more routes (customer app, categories, accessories); the count follows the contract.
    expect(count).toBe(164);
    await anon.dispose();
  });
});
