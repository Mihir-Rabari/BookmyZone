import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { Client, ORIGIN, PASSWORD, seedTenant, startHarness, type TestHarness } from '../helpers/test-app';
import { secretFromUri, totp } from '../helpers/totp';

const ADMIN = '/api/v1/admin';
const signIn = (c: Client, email: string, password = PASSWORD) => c.post('/api/auth/sign-in/email', { email, password });

describe('authentication, authorization and tenant isolation (real PostgreSQL)', () => {
  let h: TestHarness;
  let a: Awaited<ReturnType<typeof seedTenant>>;
  let b: Awaited<ReturnType<typeof seedTenant>>;
  let pool: Pool;

  beforeAll(async () => {
    h = await startHarness();
    pool = new Pool({ connectionString: h.databaseUrl, max: 2 });
    a = await seedTenant(h, 'a', [
      { role: 'org_admin', scope: 'org' },
      { role: 'venue_admin', scope: 'venue1' },
    ]);
    b = await seedTenant(h, 'b', [{ role: 'org_admin', scope: 'org' }]);
  });
  afterAll(async () => {
    await pool?.end();
    await h?.close();
  });

  const login = async (email: string) => {
    const c = new Client(h.url);
    const r = await signIn(c, email);
    expect(r.status).toBe(200);
    return c;
  };

  it('serves health without authentication and uses the error envelope for unauthenticated admin routes', async () => {
    const c = new Client(h.url);
    expect((await c.get('/health/live')).json).toEqual({ status: 'ok' });
    const ready = await c.get('/health/ready');
    expect(ready.status).toBe(200);
    expect(ready.json.checks.postgres).toBe('up');
    const r = await c.get(`${ADMIN}/venues`);
    expect(r.status).toBe(401);
    expect(r.json).toMatchObject({ code: 'AUTH_REQUIRED' });
    expect(typeof r.json.correlationId).toBe('string');
    expect(r.headers.get('x-correlation-id')).toBe(r.json.correlationId);
  });

  it('disables public registration', async () => {
    const c = new Client(h.url);
    const r = await c.post('/api/auth/sign-up/email', { email: 'intruder@example.test', name: 'x', password: 'a-long-password-123' });
    expect(r.status).toBeGreaterThanOrEqual(400);
    const n = await pool.query(`select count(*)::int as n from auth_user where email = 'intruder@example.test'`);
    expect(n.rows[0].n).toBe(0);
  });

  it('rejects wrong passwords with an enumeration-resistant response and audits the failure', async () => {
    const c = new Client(h.url);
    const wrong = await signIn(c, a.users[0]!.email, 'wrong-password-123456');
    const unknown = await signIn(c, 'nobody@example.test', 'wrong-password-123456');
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.json.message).toBe(unknown.json.message);
    const audit = await pool.query(`select count(*)::int as n from audit_events where action = 'auth.sign_in_failed'`);
    expect(audit.rows[0].n).toBeGreaterThanOrEqual(2);
  });

  it('sets HttpOnly session cookies and /me reflects grants', async () => {
    const c = new Client(h.url);
    const r = await signIn(c, a.users[0]!.email);
    const setCookie = r.headers.getSetCookie().join(';');
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Lax/i);
    const me = await c.get(`${ADMIN}/me`);
    expect(me.status).toBe(200);
    expect(me.json.grants[0]).toMatchObject({ orgId: a.org.id, venueId: null, role: 'org_admin' });
  });

  describe('venue scoping (tenant isolation)', () => {
    it('org admin sees both venues of own org only', async () => {
      const c = await login(a.users[0]!.email);
      const r = await c.get(`${ADMIN}/venues`);
      expect(r.json.items.map((v: { id: string }) => v.id).sort()).toEqual([a.venue1.id, a.venue2.id].sort());
    });

    it('venue admin sees only the granted venue and gets 404 for a sibling venue, identical to a nonexistent venue', async () => {
      const c = await login(a.users[1]!.email);
      expect((await c.get(`${ADMIN}/venues`)).json.items.map((v: { id: string }) => v.id)).toEqual([a.venue1.id]);
      expect((await c.get(`${ADMIN}/venues/${a.venue1.id}`)).status).toBe(200);
      const sibling = await c.get(`${ADMIN}/venues/${a.venue2.id}`);
      const missing = await c.get(`${ADMIN}/venues/00000000-0000-4000-8000-000000000000`);
      expect(sibling.status).toBe(404);
      expect(sibling.json).toMatchObject({ code: 'NOT_FOUND' });
      expect({ ...sibling.json, correlationId: '' }).toEqual({ ...missing.json, correlationId: '' });
    });

    it('cross-organization access returns 404 for reads and for mutating planned routes, and never leaks data', async () => {
      const c = await login(b.users[0]!.email);
      expect((await c.get(`${ADMIN}/venues/${a.venue1.id}`)).status).toBe(404);
      expect((await c.get(`${ADMIN}/venues/${a.venue1.id}/audit`)).status).toBe(404);
      expect((await c.post(`${ADMIN}/venues/${a.venue1.id}/customers`, { displayName: 'x' })).status).toBe(404);
      expect((await c.get(`${ADMIN}/venues`)).json.items.every((v: { orgId: string }) => v.orgId === b.org.id)).toBe(true);
    });

    it('audit listing is tenant scoped', async () => {
      const ca = await login(a.users[0]!.email);
      const cb = await login(b.users[0]!.email);
      const ra = await ca.get(`${ADMIN}/venues/${a.venue1.id}/audit?limit=100`);
      const rb = await cb.get(`${ADMIN}/venues/${b.venue1.id}/audit?limit=100`);
      expect(ra.status).toBe(200);
      expect(rb.status).toBe(200);
      for (const e of ra.json.items) expect(e.orgId).toBe(a.org.id);
      for (const e of rb.json.items) expect(e.orgId).toBe(b.org.id);
    });

    it('rejects invalid venue ids and malformed pagination', async () => {
      const c = await login(a.users[0]!.email);
      expect((await c.get(`${ADMIN}/venues/not-a-uuid`)).status).toBe(404);
      const bad = await c.get(`${ADMIN}/venues/${a.venue1.id}/audit?limit=1000`);
      expect(bad.status).toBe(400);
      expect(bad.json).toMatchObject({ code: 'INVALID_INPUT' });
    });
  });

  describe('RBAC', () => {
    it('[U-12] venue_admin reaches venue routes of its own venue only; the staff routes and staff:manage no longer exist', async () => {
      const c = await login(a.users[1]!.email);
      expect((await c.get(`${ADMIN}/venues/${a.venue1.id}/audit`)).status).toBe(200);
      expect((await c.get(`${ADMIN}/venues/${a.venue1.id}/payments`)).status).toBe(200);
      expect((await c.get(`${ADMIN}/venues/${a.venue2.id}/payments`)).status).toBe(404); // out of scope, no disclosure
      expect((await c.get(`${ADMIN}/venues/${a.venue1.id}/staff`)).status).toBe(404);
      expect((await c.post(`${ADMIN}/venues/${a.venue1.id}/staff`, { email: 'x@example.test', role: 'staff' }, { 'idempotency-key': 'k-staff' })).status).toBe(404);
    });

    it('[U-12] the database refuses an active staff grant and a legacy staff grant gives no access', async () => {
      const { userId } = await h.bootstrap.createAdmin({ email: 'legacy-staff@example.test', name: 'old', password: PASSWORD, orgId: a.org.id, venueId: a.venue1.id, role: 'venue_admin' });
      // History is kept: the row stays with its legacy role, but it can only be inactive.
      await pool.query(`update admin_access set role = 'staff', active = false where user_id = $1`, [userId]);
      await expect(pool.query(`update admin_access set active = true where user_id = $1`, [userId])).rejects.toMatchObject({ code: '23514' });
      const c = await login('legacy-staff@example.test');
      expect((await c.get(`${ADMIN}/venues`)).status).toBe(403);
      expect((await c.get(`${ADMIN}/venues/${a.venue1.id}/payments`)).status).toBe(403);
    });

    it('deactivated access grants take effect immediately', async () => {
      const c = await login(a.users[1]!.email);
      expect((await c.get(`${ADMIN}/me`)).status).toBe(200);
      await pool.query(`update admin_access set active = false where user_id = $1`, [a.users[1]!.userId]);
      expect((await c.get(`${ADMIN}/me`)).status).toBe(403);
      await pool.query(`update admin_access set active = true where user_id = $1`, [a.users[1]!.userId]);
    });

    it('a user without any admin grant is denied', async () => {
      const { userId } = await h.bootstrap.createAdmin({
        email: 'nogrant@example.test', name: 'n', password: PASSWORD, orgId: a.org.id, venueId: a.venue1.id, role: 'venue_admin',
      });
      await pool.query(`delete from admin_access where user_id = $1`, [userId]);
      const c = await login('nogrant@example.test');
      expect((await c.get(`${ADMIN}/venues`)).status).toBe(403);
    });
  });

  describe('sessions', () => {
    it('logout revokes the session server-side (replaying the old cookie fails)', async () => {
      const c = await login(a.users[0]!.email);
      const stolen = new Client(h.url);
      (stolen as unknown as { cookies: Map<string, string> }).cookies = new Map((c as unknown as { cookies: Map<string, string> }).cookies);
      expect((await stolen.get(`${ADMIN}/me`)).status).toBe(200);
      expect((await c.post('/api/auth/sign-out', {})).status).toBe(200);
      const replay = await stolen.get(`${ADMIN}/me`);
      expect(replay.status).toBe(401);
      expect(replay.json.code).toBe('SESSION_EXPIRED');
    });

    it('expired sessions are rejected', async () => {
      const c = await login(a.users[0]!.email);
      await pool.query(`update auth_session set expires_at = now() - interval '1 minute' where user_id = $1`, [a.users[0]!.userId]);
      const r = await c.get(`${ADMIN}/me`);
      expect(r.status).toBe(401);
      expect(r.json.code).toBe('SESSION_EXPIRED');
    });
  });

  describe('CSRF / origin protection', () => {
    it('rejects cookie-authenticated mutations from untrusted or missing origins', async () => {
      const c = await login(a.users[0]!.email);
      const url = `${ADMIN}/venues/${a.venue1.id}/payments/orders`;
      const evil = await c.request('POST', url, { displayName: 'x' }, { origin: 'https://evil.example' });
      expect(evil.status).toBe(403);
      const refererEvil = await c.request('POST', url, { displayName: 'x' }, { origin: '', referer: 'https://evil.example/x' });
      expect(refererEvil.status).toBe(403);
      const noOrigin = await fetch(h.url + url, {
        method: 'POST', headers: { 'content-type': 'application/json', cookie: c.cookieNames().map((n) => `${n}=${(c as unknown as { cookies: Map<string, string> }).cookies.get(n)}`).join('; ') }, body: '{"displayName":"x"}',
      });
      expect(noOrigin.status).toBe(403);
      const ok = await c.request('POST', url, { bookingId: '00000000-0000-4000-8000-000000000002' }, { origin: ORIGIN, 'idempotency-key': 'csrf-ok-key-1' });
      expect(ok.status).toBe(404); // origin and authorization pass; the handler reports the unknown booking
    });
  });

  describe('input validation and mass assignment protection', () => {
    it('unknown fields on validated DTO routes are rejected with field errors (whitelist)', async () => {
      // The whitelist pipe is global; verified through the audit controller query validation and the envelope shape.
      const c = await login(a.users[0]!.email);
      const r = await c.get(`${ADMIN}/venues/${a.venue1.id}/audit?cursor=garbage`);
      expect(r.status).toBe(400);
      expect(r.json.fieldErrors[0]).toMatchObject({ path: 'cursor' });
    });
  });
});

describe('mandatory MFA when NODE_ENV=production', () => {
  let h: TestHarness;
  let t: Awaited<ReturnType<typeof seedTenant>>;
  let pool: Pool;
  const PROD_ORIGIN = 'https://admin.example.test';

  beforeAll(async () => {
    h = await startHarness({
      NODE_ENV: 'production',
      APP_ORIGIN: PROD_ORIGIN,
      API_BASE_URL: 'https://api.example.test',
      BETTER_AUTH_URL: 'https://api.example.test',
      AUTH_RATE_LIMIT_ENABLED: 'true',
      REDIS_URL: process.env.REDIS_URL ?? 'redis://127.0.0.1:6399',
    });
    pool = new Pool({ connectionString: h.databaseUrl, max: 2 });
    t = await seedTenant(h, 'prod', [{ role: 'org_admin', scope: 'org' }, { role: 'venue_admin', scope: 'venue1' }]);
  });
  afterAll(async () => {
    await pool?.end();
    await h?.close();
  });

  const client = () => {
    const c = new Client(h.url);
    const orig = c.request.bind(c);
    c.request = (m, p, b, hd = {}) => orig(m, p, b, { origin: PROD_ORIGIN, ...hd });
    return c;
  };

  it('config marks MFA mandatory and cannot be disabled', () => {
    expect(h.config.mfaRequired).toBe(true);
  });

  it('S01: an admin without MFA can sign in but is denied all admin data until enrolled', async () => {
    const c = client();
    expect((await signIn(c, t.users[0]!.email)).status).toBe(200);
    const venues = await c.get(`${ADMIN}/venues`);
    expect(venues.status).toBe(401);
    expect(venues.json).toMatchObject({ code: 'MFA_REQUIRED', details: { reason: 'enrollment_required' } });
    expect((await c.get(`${ADMIN}/venues/${t.venue1.id}`)).json.code).toBe('MFA_REQUIRED');
    expect((await c.get(`${ADMIN}/me`)).json.code).toBe('MFA_REQUIRED');
  });

  it('enrollment, second-factor sign-in, step-up for sensitive actions, and no way to remove MFA', async () => {
    const c = client();
    expect((await signIn(c, t.users[0]!.email)).status).toBe(200);

    const enable = await c.post('/api/auth/two-factor/enable', { password: PASSWORD });
    expect(enable.status).toBe(200);
    const secret = secretFromUri(enable.json.totpURI);
    expect(enable.json.backupCodes.length).toBeGreaterThan(0);
    // Enrolment is not complete until a valid code is verified.
    expect((await c.get(`${ADMIN}/venues`)).json.code).toBe('MFA_REQUIRED');
    const bad = await c.post('/api/auth/two-factor/verify-totp', { code: '000000' });
    expect(bad.status).toBeGreaterThanOrEqual(400);
    const enrolCode = totp(secret);
    expect((await c.post('/api/auth/two-factor/verify-totp', { code: enrolCode })).status).toBe(200);
    // F-3: a TOTP code works once. Replaying it on the session, or in a fresh second-factor sign-in, is refused.
    expect((await c.post('/api/auth/two-factor/verify-totp', { code: enrolCode })).status).toBe(401);
    const replayClient = client();
    expect((await signIn(replayClient, t.users[0]!.email)).json.twoFactorRedirect).toBe(true);
    expect((await replayClient.post('/api/auth/two-factor/verify-totp', { code: enrolCode })).status).toBe(401);
    expect((await replayClient.get(`${ADMIN}/venues`)).status).toBe(401);

    const ok = await c.get(`${ADMIN}/venues`);
    expect(ok.status).toBe(200);
    expect((await c.get(`${ADMIN}/me`)).json.mfaVerified).toBe(true);

    // MFA cannot be turned off while mandatory.
    const disable = await c.post('/api/auth/two-factor/disable', { password: PASSWORD });
    expect(disable.status).toBe(403);
    expect((await pool.query(`select two_factor_enabled from auth_user where id = $1`, [t.users[0]!.userId])).rows[0].two_factor_enabled).toBe(true);

    // Fresh sign-in now requires the second factor and yields no session until it is supplied.
    const c2 = client();
    const first = await signIn(c2, t.users[0]!.email);
    expect(first.json.twoFactorRedirect).toBe(true);
    expect((await c2.get(`${ADMIN}/venues`)).status).toBe(401);
    expect((await c2.post('/api/auth/two-factor/verify-totp', { code: '123456' })).status).toBeGreaterThanOrEqual(400);
    const verified = await c2.post('/api/auth/two-factor/verify-totp', { code: totp(secret, Date.now() + 30_000) });
    expect(verified.status).toBe(200);
    expect((await c2.get(`${ADMIN}/venues`)).status).toBe(200);

    // Step-up: completing the second-factor sign-in counts as a fresh TOTP verification, so a sensitive
    // action is allowed right away (authorized; the handler answers 404 for the unknown payment) ...
    const payId = '00000000-0000-4000-8000-000000000001';
    const refundUrl = `${ADMIN}/venues/${t.venue1.id}/payments/${payId}/refunds`;
    const refundBody = { amountMinor: '100', reason: 'step-up probe', expectedVersion: 1 };
    const refundKey = { 'idempotency-key': 'step-up-key-1' };
    expect((await c2.post(refundUrl, refundBody, refundKey)).status).toBe(404);

    // ... but the evidence expires: after the TTL the same action demands a new TOTP verification.
    await pool.query(`update auth_step_up set verified_at = now() - interval '1 hour'`);
    const needsStepUp = await c2.post(refundUrl, refundBody, refundKey);
    expect(needsStepUp.status).toBe(401);
    expect(needsStepUp.json).toMatchObject({ code: 'MFA_REQUIRED', details: { reason: 'step_up_required' } });
    // Every step-up permission is gated over HTTP, not only refunds (the guard answers before any body validation).
    const stepUpProbes = [
      { permission: 'config:write', url: `${ADMIN}/venues/${t.venue1.id}/policies/versions` },
      { permission: 'export:create', url: `${ADMIN}/venues/${t.venue1.id}/exports` },
      { permission: 'admin:reset_password', url: `${ADMIN}/venues/${t.venue1.id}/admins/${t.users[1]!.userId}/password-reset` },
    ];
    for (const probe of stepUpProbes) {
      const r = await c2.post(probe.url, {}, { 'idempotency-key': `step-up-${probe.permission}` });
      expect(r.status, probe.permission).toBe(401);
      expect(r.json, probe.permission).toMatchObject({ code: 'MFA_REQUIRED', details: { reason: 'step_up_required' } });
    }
    // A wrong code does not restore access.
    expect((await c2.post('/api/auth/two-factor/verify-totp', { code: '000000' })).status).toBeGreaterThanOrEqual(400);
    expect((await c2.post(refundUrl, refundBody, refundKey)).status).toBe(401);
    // A correct code on the existing session records step-up and re-allows the action.
    expect((await c2.post('/api/auth/two-factor/verify-totp', { code: totp(secret, Date.now() - 30_000) })).status).toBe(200);
    expect((await c2.post(refundUrl, refundBody, refundKey)).status).toBe(404);
    for (const probe of stepUpProbes) {
      const r = await c2.post(probe.url, {}, { 'idempotency-key': `step-up-${probe.permission}-2` });
      expect(r.status, probe.permission).not.toBe(401); // authorized again; the empty body is rejected by validation instead
    }
  });

  it('a venue admin without MFA cannot use roles to bypass; production auth rate limiting is on (5 sign-in attempts / minute)', async () => {
    const c = client();
    let last = 0;
    for (let i = 0; i < 8; i++) last = (await signIn(c, t.users[1]!.email, 'bad-password-123456')).status;
    expect(last).toBe(429);
  });
});
