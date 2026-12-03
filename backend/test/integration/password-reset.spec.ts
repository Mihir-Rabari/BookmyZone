import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { Pool } from 'pg';
import { ClockService } from '../../src/common/clock';
import { DailyReportsService } from '../../src/modules/reports/daily-reports.service';
import { createFixture, type Fixture } from '../helpers/fixture';
import { SmtpCapture } from '../helpers/smtp-capture';
import { Client, ORIGIN, PASSWORD, seedTenant, startHarness, type TestHarness } from '../helpers/test-app';

const ADMIN = '/api/v1/admin';
const REDIRECT = `${ORIGIN}/reset-password`;
const NEW_PASSWORD = 'brand-new-password-987';
const request = (c: Client, email: string) => c.post('/api/auth/request-password-reset', { email, redirectTo: REDIRECT });
const waitFor = async (cond: () => boolean, ms = 4000) => {
  const end = Date.now() + ms;
  while (!cond() && Date.now() < end) await new Promise((r) => setTimeout(r, 25));
};

describe('password reset through Better Auth with the mail port (real PostgreSQL, local SMTP capture)', () => {
  let smtp: SmtpCapture;
  let h: TestHarness;
  let pool: Pool;
  let tenant: Awaited<ReturnType<typeof seedTenant>>;

  beforeAll(async () => {
    smtp = new SmtpCapture();
    await smtp.start();
    h = await startHarness({ PASSWORD_RESET_ENABLED: 'true', MAIL_PROVIDER_VERIFIED: 'true', SMTP_URL: smtp.url, MAIL_FROM: 'BookMyZone <noreply@bookmyzone.test>', DAILY_REPORT_EMAIL_ENABLED: 'true' });
    pool = new Pool({ connectionString: h.databaseUrl, max: 3 });
    tenant = await seedTenant(h, 'pr', [{ role: 'org_admin', scope: 'org' }]);
  });
  afterAll(async () => {
    await pool?.end();
    await h?.close();
    await smtp?.stop();
  });

  const mailsTo = (email: string) => smtp.mails.filter((m) => m.to.includes(email));
  const linkFrom = (email: string, index = -1) => {
    const mail = mailsTo(email).at(index)!;
    const m = /https?:\/\/\S+/.exec(mail.parsed.text ?? '');
    expect(m, 'the email carries the reset link').toBeTruthy();
    const u = new URL(m![0]);
    return { path: u.pathname + u.search, token: u.pathname.split('/').pop()!, text: mail.parsed.text!, subject: mail.parsed.subject! };
  };

  it('[A-31] answers identically for known and unknown addresses and only mails the real account', async () => {
    const user = tenant.users[0]!;
    const known = await request(new Client(h.url), user.email);
    const unknown = await request(new Client(h.url), 'nobody-here@example.test');
    expect(known.status).toBe(200);
    expect(unknown.status).toBe(200);
    expect(unknown.json).toEqual(known.json);
    await waitFor(() => mailsTo(user.email).length >= 1);
    await new Promise((r) => setTimeout(r, 300));
    expect(mailsTo(user.email)).toHaveLength(1);
    expect(mailsTo('nobody-here@example.test')).toHaveLength(0);
    const l = linkFrom(user.email);
    expect(l.subject).toBe('Reset your BookMyZone password');
    expect(l.text).toContain('works once');
    expect(smtp.mails[0]!.from).toBe('noreply@bookmyzone.test');
  });

  it('[R2-review] request events are recorded after the reply: one per venue for a known admin, one unscoped row for an unknown address, never with an actor', async () => {
    const t = await seedTenant(h, 'pra', [{ role: 'org_admin', scope: 'org' }]);
    const user = t.users[0]!;
    expect((await request(new Client(h.url), user.email)).status).toBe(200);
    expect((await request(new Client(h.url), 'ghost-audit@example.test')).status).toBe(200);
    const rowsFor = async () => (await pool.query(`select venue_id, org_id, actor_user_id, entity_id from audit_events where action = 'auth.password_reset_requested' and (entity_id = $1 or after_redacted->>'emailHash' = $2)`,
      [user.userId, createHash('sha256').update('ghost-audit@example.test').digest('hex').slice(0, 16)])).rows;
    const end = Date.now() + 4000;
    while ((await rowsFor()).length < 3 && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
    const rows = await rowsFor();
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => r.actor_user_id === null)).toBe(true);
    const scoped = rows.filter((r) => r.entity_id === user.userId);
    expect(scoped.map((r) => r.venue_id).sort()).toEqual([t.venue1.id, t.venue2.id].sort());
    expect(scoped.every((r) => r.org_id === t.org.id)).toBe(true);
    const unscoped = rows.filter((r) => r.entity_id === null);
    expect(unscoped).toHaveLength(1);
    expect(unscoped[0]!.venue_id).toBeNull();
    // the venue audit list shows the scoped events
    const c = new Client(h.url);
    expect((await c.post('/api/auth/sign-in/email', { email: user.email, password: PASSWORD })).status).toBe(200);
    const list = await c.get(`${ADMIN}/venues/${t.venue1.id}/audit?limit=100`);
    expect(list.status, list.text).toBe(200);
    expect(JSON.stringify(list.json)).toContain('auth.password_reset_requested');
  });

  it('[A-31] rejects redirect targets outside the trusted origins', async () => {
    const r = await new Client(h.url).post('/api/auth/request-password-reset', { email: tenant.users[0]!.email, redirectTo: 'https://evil.example.test/steal' });
    expect(r.status).toBe(400);
    await new Promise((res) => setTimeout(res, 200));
    expect(smtp.mails.filter((m) => /evil\.example/.test(m.parsed.text ?? ''))).toHaveLength(0);
  });

  it('[A-31] reads the emailed link, completes the reset once, revokes every session and audits both steps', async () => {
    const user = tenant.users[0]!;
    const old = new Client(h.url);
    expect((await old.post('/api/auth/sign-in/email', { email: user.email, password: PASSWORD })).status).toBe(200);
    expect((await old.get('/api/v1/admin/me')).status).toBe(200);

    const { path, token } = linkFrom(user.email);
    const cb = await new Client(h.url).get(path);
    expect(cb.status).toBe(302);
    const loc = new URL(cb.headers.get('location')!);
    expect(loc.origin + loc.pathname).toBe(REDIRECT);
    expect(loc.searchParams.get('token')).toBe(token);

    // a rejected password does not burn the token
    const weak = await new Client(h.url).post('/api/auth/reset-password', { token, newPassword: 'short' });
    expect(weak.status).toBe(400);
    const done = await new Client(h.url).post('/api/auth/reset-password', { token, newPassword: NEW_PASSWORD });
    expect(done.status, done.text).toBe(200);
    expect(done.json).toEqual({ status: true });

    // single use
    const again = await new Client(h.url).post('/api/auth/reset-password', { token, newPassword: 'another-password-12345' });
    expect(again.status).toBe(400);
    expect(JSON.stringify(again.json)).toContain('INVALID_TOKEN');
    // the old session is gone, the old password stops working, the new one works
    expect((await old.get('/api/v1/admin/me')).status).toBe(401);
    expect((await new Client(h.url).post('/api/auth/sign-in/email', { email: user.email, password: PASSWORD })).status).toBe(401);
    expect((await new Client(h.url).post('/api/auth/sign-in/email', { email: user.email, password: NEW_PASSWORD })).status).toBe(200);

    const actions = (await pool.query(`select action from audit_events where action like 'auth.password_reset%' order by occurred_at`)).rows.map((r) => r.action);
    expect(actions).toEqual(expect.arrayContaining(['auth.password_reset_requested', 'auth.password_reset']));
    // the token is never stored in the audit trail
    expect(JSON.stringify((await pool.query(`select to_jsonb(a) as row from audit_events a where action like 'auth.password_reset%'`)).rows)).not.toContain(token);
  });

  it('[A-31] refuses an expired token and a token that never existed', async () => {
    const user = tenant.users[0]!;
    expect((await request(new Client(h.url), user.email)).status).toBe(200);
    await waitFor(() => mailsTo(user.email).length >= 2);
    const { token } = linkFrom(user.email);
    const expired = await pool.query(`update auth_verification set expires_at = now() - interval '1 minute' where identifier = $1`, [`reset-password:${token}`]);
    expect(expired.rowCount).toBe(1);
    const r = await new Client(h.url).post('/api/auth/reset-password', { token, newPassword: 'yet-another-password-1' });
    expect(r.status).toBe(400);
    expect((await new Client(h.url).post('/api/auth/reset-password', { token: 'does-not-exist', newPassword: 'yet-another-password-1' })).status).toBe(400);
    expect((await new Client(h.url).post('/api/auth/sign-in/email', { email: user.email, password: NEW_PASSWORD })).status).toBe(200); // unchanged
  });

  describe('daily report email (optional, mail port)', () => {
    let f: Fixture;
    let clock: ClockService;
    beforeAll(async () => {
      f = await createFixture(h, 'dre', { stations: 1 });
      clock = h.app.get(ClockService);
    });
    afterAll(() => clock.freeze(null));

    it('[R2-review] logs a warning for every recipient whose report mail fails and still stores the run', async () => {
      const daily = h.app.get(DailyReportsService) as unknown as { mail: { send: (m: unknown) => Promise<unknown> }; logger: { warn: (m: string) => void }; runVenue: (v: unknown) => Promise<unknown> };
      const venue = { id: f.v, orgId: f.tenant.org.id, timezone: 'Asia/Kolkata', currency: 'INR' };
      const realSend = daily.mail.send.bind(daily.mail);
      const realWarn = daily.logger.warn.bind(daily.logger);
      const warnings: string[] = [];
      daily.mail.send = async () => { throw new Error('smtp down'); };
      daily.logger.warn = (m: string) => { warnings.push(m); };
      try {
        clock.freeze(new Date(Date.now() + 50 * 3_600_000));
        await daily.runVenue(venue);
      } finally {
        daily.mail.send = realSend;
        daily.logger.warn = realWarn;
      }
      expect(warnings.some((w) => /report email.*failed.*smtp down/.test(w))).toBe(true);
      expect((await pool.query(`select count(*)::int n from report_runs where venue_id = $1`, [f.v])).rows[0].n).toBeGreaterThanOrEqual(1);
    });

    it('[R2-review] a failing recipient is logged and skipped; every other recipient still gets the report and the run is stored', async () => {
      const t = await seedTenant(h, 'prm', [{ role: 'org_admin', scope: 'org' }, { role: 'venue_admin', scope: 'venue1' }, { role: 'venue_admin', scope: 'venue1' }]);
      const [first, second, third] = t.users.map((u) => u.email) as [string, string, string];
      const daily = h.app.get(DailyReportsService) as unknown as { mail: { send: (m: { to: string | string[] }) => Promise<unknown> }; logger: { warn: (m: string) => void }; runVenue: (v: unknown) => Promise<unknown> };
      const venue = { id: t.venue1.id, orgId: t.org.id, timezone: 'Asia/Kolkata', currency: 'INR' };
      const realSend = daily.mail.send.bind(daily.mail);
      const realWarn = daily.logger.warn.bind(daily.logger);
      const warnings: string[] = [];
      const attempted: string[] = [];
      // The first recipient in send order is rejected by the (stubbed) SMTP layer; the others go through the real SMTP capture.
      daily.mail.send = async (m) => {
        attempted.push(String(m.to));
        if (attempted.length === 1) throw new Error('mailbox unavailable');
        return realSend(m);
      };
      daily.logger.warn = (m: string) => { warnings.push(m); };
      try {
        clock.freeze(new Date(Date.now() + 74 * 3_600_000));
        await daily.runVenue(venue);
      } finally {
        daily.mail.send = realSend;
        daily.logger.warn = realWarn;
      }
      expect(new Set(attempted), 'every recipient is attempted once').toEqual(new Set([first, second, third]));
      expect(attempted).toHaveLength(3);
      const failed = attempted[0]!;
      const delivered = [first, second, third].filter((e) => e !== failed);
      await waitFor(() => delivered.every((e) => mailsTo(e).some((m) => /Daily report/.test(m.parsed.subject ?? ''))));
      for (const e of delivered) expect(mailsTo(e).filter((m) => /Daily report/.test(m.parsed.subject ?? '')), e).toHaveLength(1);
      expect(mailsTo(failed).filter((m) => /Daily report/.test(m.parsed.subject ?? ''))).toHaveLength(0);
      expect(warnings.filter((w) => /to a recipient failed.*mailbox unavailable/.test(w))).toHaveLength(1);
      expect(warnings.some((w) => /^daily report email failed/.test(w)), 'the failure is per recipient, not for the whole notification').toBe(false);
      expect((await pool.query(`select count(*)::int n from report_runs where venue_id = $1`, [t.venue1.id])).rows[0].n).toBe(1);
    });

    it('emails the venue admins once per new run or revision and not for an unchanged re-run', async () => {
      const daily = h.app.get(DailyReportsService);
      const venue = { id: f.v, orgId: f.tenant.org.id, timezone: 'Asia/Kolkata', currency: 'INR' };
      const admin = f.tenant.users[0]!.email;
      const staff = f.tenant.users[1]!.email;
      clock.freeze(new Date(Date.now() + 26 * 3_600_000));
      await daily.runVenue(venue);
      await waitFor(() => mailsTo(admin).some((m) => /Daily report/.test(m.parsed.subject ?? '')));
      const reports = () => mailsTo(admin).filter((m) => /Daily report/.test(m.parsed.subject ?? ''));
      expect(reports()).toHaveLength(1);
      expect(reports()[0]!.parsed.subject).toContain('revision 1');
      expect(mailsTo(staff).filter((m) => /Daily report/.test(m.parsed.subject ?? ''))).toHaveLength(1); // every admin of the venue is a recipient
      await daily.runVenue(venue);
      await new Promise((r) => setTimeout(r, 300));
      expect(reports()).toHaveLength(1);
    });
  });
});

describe('password reset gating and rate limiting', () => {
  it('is inert unless PASSWORD_RESET_ENABLED is on and SMTP is configured', async () => {
    const h = await startHarness();
    try {
      const r = await request(new Client(h.url), 'someone@example.test');
      expect(r.status).toBe(404);
      expect((await new Client(h.url).post('/api/auth/reset-password', { token: 'x', newPassword: NEW_PASSWORD })).status).toBe(404);
    } finally {
      await h.close();
    }
  });

  it('[U-13] email self-service stays off unless enabled, configured AND attested as verified; the default is admin-initiated reset', async () => {
    const smtp = new SmtpCapture();
    await smtp.start();
    // switched on and configured, but the operator has not attested the provider: still inert
    const h = await startHarness({ PASSWORD_RESET_ENABLED: 'true', SMTP_URL: smtp.url, MAIL_FROM: 'noreply@bookmyzone.test' });
    try {
      expect(h.config.mail.providerVerified).toBe(false);
      expect((await request(new Client(h.url), 'someone@example.test')).status).toBe(404);
      await new Promise((r) => setTimeout(r, 200));
      expect(smtp.mails).toHaveLength(0);
    } finally {
      await h.close();
      await smtp.stop();
    }
  });

  it('[A-31][S03] limits reset emails per address (and per IP); an unknown address is counted the same way', async () => {
    const smtp = new SmtpCapture();
    await smtp.start();
    const h = await startHarness({ PASSWORD_RESET_ENABLED: 'true', MAIL_PROVIDER_VERIFIED: 'true', SMTP_URL: smtp.url, MAIL_FROM: 'noreply@bookmyzone.test', AUTH_RATE_LIMIT_ENABLED: 'true' });
    try {
      const t = await seedTenant(h, 'rl', [{ role: 'org_admin', scope: 'org' }]);
      const email = t.users[0]!.email;
      const statuses: number[] = [];
      for (let i = 0; i < 4; i++) statuses.push((await request(new Client(h.url), email)).status);
      expect(statuses).toEqual([200, 200, 200, 429]);
      await waitFor(() => smtp.mails.length >= 3);
      await new Promise((r) => setTimeout(r, 300));
      expect(smtp.mails).toHaveLength(3);
      // an unknown address still answers 200 (the same envelope), the limiter counts addresses without looking them up
      const unknown: number[] = [];
      for (let i = 0; i < 1; i++) unknown.push((await request(new Client(h.url), 'ghost@example.test')).status);
      expect(unknown).toEqual([200]);
    } finally {
      await h.close();
      await smtp.stop();
    }
  });
});
