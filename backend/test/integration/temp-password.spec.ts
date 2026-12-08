import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { login } from '../helpers/fixture';
import { Client, PASSWORD, seedTenant, startHarness, type TestHarness } from '../helpers/test-app';

const ADMIN = '/api/v1/admin';
const NEW_PASSWORD = 'my-own-new-password-42';

describe('admin-issued temporary password: expiry, gate and forced change (real PostgreSQL)', () => {
  let h: TestHarness;
  let pool: Pool;

  beforeAll(async () => {
    h = await startHarness({ TEMP_PASSWORD_TTL_HOURS: '2' });
    pool = new Pool({ connectionString: h.databaseUrl, max: 2 });
  });
  afterAll(async () => {
    await pool?.end();
    await h?.close();
  });

  const issue = async (label: string) => {
    const t = await seedTenant(h, label, [{ role: 'org_admin', scope: 'org' }, { role: 'venue_admin', scope: 'venue1' }]);
    const admin = await login(h, t.users[0]!.email);
    const target = t.users[1]!;
    const r = await admin.post(`${ADMIN}/venues/${t.venue1.id}/admins/${target.userId}/password-reset`, { reason: 'Locked out, verified in person' });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    return { t, admin, target, temp: r.json.temporaryPassword as string, res: r.json };
  };
  const signIn = (email: string, password: string) => {
    const c = new Client(h.url);
    return c.post('/api/auth/sign-in/email', { email, password }).then((r) => ({ c, r }));
  };

  it('returns expiresAt from TEMP_PASSWORD_TTL_HOURS and stores the flags', async () => {
    const before = Date.now();
    const { target, res } = await issue('tp-ttl');
    const ms = new Date(res.expiresAt).getTime() - before;
    expect(ms).toBeGreaterThan(2 * 3_600_000 - 60_000);
    expect(ms).toBeLessThan(2 * 3_600_000 + 60_000);
    const row = (await pool.query('select must_change_password, temp_password_expires_at from auth_user where id = $1', [target.userId])).rows[0];
    expect(row.must_change_password).toBe(true);
    expect(new Date(row.temp_password_expires_at).toISOString()).toBe(res.expiresAt);
  });

  it('gates every admin route except /me until the password is changed, then lifts the gate and revokes other sessions', async () => {
    const { t, target, temp } = await issue('tp-gate');
    const { c, r } = await signIn(target.email, temp);
    expect(r.status).toBe(200);
    const me = await c.get(`${ADMIN}/me`);
    expect(me.status).toBe(200);
    expect(me.json.mustChangePassword).toBe(true);
    for (const url of [`${ADMIN}/venues`, `${ADMIN}/venues/${t.venue1.id}`]) {
      const blocked = await c.get(url);
      expect(blocked.status).toBe(403);
      expect(blocked.json.code).toBe('PASSWORD_CHANGE_REQUIRED');
    }
    const other = (await signIn(target.email, temp)).c; // second device
    expect((await other.get(`${ADMIN}/me`)).status).toBe(200);

    // wrong current password, same password and too-short password are refused and keep the gate
    expect((await c.post('/api/auth/change-password', { currentPassword: 'wrong-wrong-wrong-1', newPassword: NEW_PASSWORD })).status).toBeGreaterThanOrEqual(400);
    expect((await c.post('/api/auth/change-password', { currentPassword: temp, newPassword: temp })).status).toBe(400);
    expect((await c.post('/api/auth/change-password', { currentPassword: temp, newPassword: 'short' })).status).toBeGreaterThanOrEqual(400);
    expect((await c.get(`${ADMIN}/venues`)).status).toBe(403);

    const ok = await c.post('/api/auth/change-password', { currentPassword: temp, newPassword: NEW_PASSWORD });
    expect(ok.status, ok.text).toBe(200);
    expect((await c.get(`${ADMIN}/me`)).json.mustChangePassword).toBe(false);
    expect((await c.get(`${ADMIN}/venues`)).status).toBe(200);
    expect((await other.get(`${ADMIN}/me`)).status).toBe(401); // other sessions revoked
    expect((await signIn(target.email, temp)).r.status).toBeGreaterThanOrEqual(400);
    expect((await signIn(target.email, NEW_PASSWORD)).r.status).toBe(200);
    const audit = await pool.query(`select 1 from audit_events where action = 'auth.password_changed' and entity_id = $1`, [target.userId]);
    expect(audit.rowCount).toBeGreaterThan(0);
  });

  it('throttles guessing of a pending temporary password per account, across any number of clients, and leaves normal accounts alone', async () => {
    const { t, target, temp } = await issue('tp-throttle');
    for (let i = 0; i < 10; i++) expect((await signIn(target.email, `wrong-guess-${i}-xxxxxxxx`)).r.status).toBe(401);
    // Eleventh attempt is refused even with the right password.
    const blocked = await signIn(target.email, temp);
    expect(blocked.r.status).toBe(429);
    // An account without a pending temporary password is never counted.
    for (let i = 0; i < 12; i++) expect((await signIn(t.users[0]!.email, `wrong-guess-${i}-xxxxxxxx`)).r.status).toBe(401);
    expect((await signIn(t.users[0]!.email, PASSWORD)).r.status).toBe(200);
  });

  it('clears the per-account attempt counter when an administrator issues a new temporary password', async () => {
    const { t, admin, target, temp } = await issue('tp-reissue');
    for (let i = 0; i < 10; i++) expect((await signIn(target.email, `wrong-guess-${i}-xxxxxxxx`)).r.status).toBe(401);
    expect((await signIn(target.email, temp)).r.status).toBe(429);
    const again = await admin.post(`${ADMIN}/venues/${t.venue1.id}/admins/${target.userId}/password-reset`, { reason: 'Locked out again, verified in person' });
    expect(again.status, JSON.stringify(again.json)).toBe(201);
    expect((await signIn(target.email, again.json.temporaryPassword as string)).r.status).toBe(200);
  });

  it('rejects sign-in with an expired temporary password and leaves no usable session', async () => {
    const { target, temp } = await issue('tp-exp');
    await pool.query(`update auth_user set temp_password_expires_at = now() - interval '1 minute' where id = $1`, [target.userId]);
    const { c, r } = await signIn(target.email, temp);
    expect(r.status).toBe(403);
    expect(r.json.code).toBe('TEMP_PASSWORD_EXPIRED');
    expect((await c.get(`${ADMIN}/me`)).status).toBeGreaterThanOrEqual(401);
    expect((await pool.query('select 1 from auth_session where user_id = $1', [target.userId])).rowCount).toBe(0);
  });

  it('blocks a session that outlives the temporary password and refuses change-password with the expired one', async () => {
    const { target, temp } = await issue('tp-exp2');
    const { c } = await signIn(target.email, temp);
    expect((await c.get(`${ADMIN}/me`)).status).toBe(200);
    await pool.query(`update auth_user set temp_password_expires_at = now() - interval '1 minute' where id = $1`, [target.userId]);
    const me = await c.get(`${ADMIN}/me`);
    expect(me.status).toBe(403);
    expect(me.json.code).toBe('TEMP_PASSWORD_EXPIRED');
    const ch = await c.post('/api/auth/change-password', { currentPassword: temp, newPassword: NEW_PASSWORD });
    expect(ch.status).toBe(403);
  });

  it('does not affect normal users', async () => {
    const t = await seedTenant(h, 'tp-normal', [{ role: 'org_admin', scope: 'org' }]);
    const c = await login(h, t.users[0]!.email);
    const me = await c.get(`${ADMIN}/me`);
    expect(me.json.mustChangePassword).toBe(false);
    expect((await c.get(`${ADMIN}/venues`)).status).toBe(200);
    const ok = await c.post('/api/auth/change-password', { currentPassword: PASSWORD, newPassword: NEW_PASSWORD });
    expect(ok.status).toBe(200);
    expect((await c.get(`${ADMIN}/venues`)).status).toBe(200);
  });
});
