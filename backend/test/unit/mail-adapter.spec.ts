import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config/validation';
import { MailError } from '../../src/integrations/mail/mail-sender';
import { createMailSender } from '../../src/integrations/mail/mail.module';
import { DisabledMailSender, SmtpMailSender } from '../../src/integrations/mail/smtp-mail-sender';
import { SmtpCapture } from '../helpers/smtp-capture';

const plain = new SmtpCapture();
const authed = new SmtpCapture({ user: 'mailer', pass: 'p@ss/word' });
beforeAll(async () => { await plain.start(); await authed.start(); });
afterAll(async () => { await plain.stop(); await authed.stop(); });

describe('SMTP mail adapter against a local capture server', () => {
  it('delivers a message with sender, recipients, subject, text and html', async () => {
    const m = new SmtpMailSender({ url: plain.url, from: 'BookMyZone <no-reply@bmz.test>' });
    const r = await m.send({ to: ['admin@example.test', 'second@example.test'], subject: 'Reset your password', text: 'Link: https://admin.example.test/reset?t=abc', html: '<p>Link</p>' });
    expect(r.accepted).toEqual(['admin@example.test', 'second@example.test']);
    const got = plain.mails.at(-1)!;
    expect(got.from).toBe('no-reply@bmz.test');
    expect(got.to).toEqual(['admin@example.test', 'second@example.test']);
    expect(got.parsed.subject).toBe('Reset your password');
    expect(got.parsed.text).toContain('https://admin.example.test/reset?t=abc');
    expect(got.parsed.html).toContain('<p>Link</p>');
    expect(got.parsed.messageId).toBe(r.messageId);
  });

  it('authenticates with credentials from the URL (percent-decoded)', async () => {
    const m = new SmtpMailSender({ url: authed.url, from: 'no-reply@bmz.test' });
    await m.send({ to: 'a@example.test', subject: 'hi', text: 'x' });
    expect(authed.mails.at(-1)!.authUser).toBe('mailer');
  });

  it('wrong credentials fail with a redacted delivery error', async () => {
    const m = new SmtpMailSender({ url: `smtp://mailer:wrong@127.0.0.1:${authed.port}`, from: 'no-reply@bmz.test' });
    const e = await m.send({ to: 'a@example.test', subject: 'hi', text: 'x' }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(MailError);
    expect((e as MailError).code).toBe('delivery_failed');
    expect((e as MailError).message).not.toContain('wrong');
  });

  it('an unreachable server is a delivery error that does not echo the URL', async () => {
    const m = new SmtpMailSender({ url: 'smtp://user:secretpw@127.0.0.1:1', from: 'no-reply@bmz.test' });
    const e = await m.send({ to: 'a@example.test', subject: 'hi', text: 'x' }).catch((x: unknown) => x);
    expect((e as MailError).code).toBe('delivery_failed');
    expect((e as MailError).message).not.toContain('secretpw');
  });

  it.each([['recipient', { to: 'a@example.test\r\nBcc: evil@example.test', subject: 's' }], ['recipient 2', { to: 'not-an-address', subject: 's' }], ['subject', { to: 'a@example.test', subject: 'x\r\nBcc: evil@example.test' }]])('rejects header injection or malformed %s before connecting', async (_n, msg) => {
    const m = new SmtpMailSender({ url: plain.url, from: 'no-reply@bmz.test' });
    const before = plain.mails.length;
    await expect(m.send({ ...msg, text: 'x' })).rejects.toMatchObject({ code: 'invalid_message' });
    expect(plain.mails.length).toBe(before);
  });
});

describe('mail configuration', () => {
  const base = { APP_ORIGIN: 'https://admin.example.com', API_BASE_URL: 'https://api.example.com', BETTER_AUTH_URL: 'https://api.example.com', BETTER_AUTH_SECRET: 'x'.repeat(32), DATABASE_URL: 'postgres://u:p@localhost:5432/db', NODE_ENV: 'production', REDIS_URL: 'redis://redis:6379' };

  it('production does not need SMTP unless password reset is enabled', () => {
    expect(() => loadConfig({ ...base } as NodeJS.ProcessEnv)).not.toThrow();
    expect(() => loadConfig({ ...base, PASSWORD_RESET_ENABLED: 'true' } as NodeJS.ProcessEnv)).toThrow(/SMTP_URL/);
    expect(() => loadConfig({ ...base, PASSWORD_RESET_ENABLED: 'true', SMTP_URL: 'smtp://h:25' } as NodeJS.ProcessEnv)).toThrow(/MAIL_FROM/);
    const c = loadConfig({ ...base, PASSWORD_RESET_ENABLED: 'true', SMTP_URL: 'smtps://u:p@smtp.example.com:465', MAIL_FROM: 'no-reply@example.com' } as NodeJS.ProcessEnv);
    expect(c.mail).toEqual({ smtpUrl: 'smtps://u:p@smtp.example.com:465', from: 'no-reply@example.com', passwordResetEnabled: true, providerVerified: false, dailyReportEmailEnabled: false });
  });

  it('rejects a non-SMTP URL without echoing it', () => {
    expect(() => loadConfig({ ...base, SMTP_URL: 'http://u:hunter2@h' } as NodeJS.ProcessEnv)).toThrow(/smtp:\/\//);
    try { loadConfig({ ...base, SMTP_URL: 'http://u:hunter2@h' } as NodeJS.ProcessEnv); } catch (e) { expect(String(e)).not.toContain('hunter2'); }
  });

  it('builds an SMTP sender when configured and a failing disabled sender otherwise', async () => {
    expect(createMailSender(loadConfig({ ...base, SMTP_URL: 'smtp://h:25', MAIL_FROM: 'a@example.com' } as NodeJS.ProcessEnv)).kind).toBe('smtp');
    const off = createMailSender(loadConfig({ ...base } as NodeJS.ProcessEnv));
    expect(off).toBeInstanceOf(DisabledMailSender);
    await expect(off.send({ to: 'a@example.test', subject: 's', text: 'x' })).rejects.toMatchObject({ code: 'not_configured' });
  });
});

describe('storage configuration', () => {
  const base = { APP_ORIGIN: 'http://localhost:3000', API_BASE_URL: 'http://localhost:3001', BETTER_AUTH_URL: 'http://localhost:3001', BETTER_AUTH_SECRET: 'x'.repeat(32), DATABASE_URL: 'postgres://u:p@localhost:5432/db' };
  it('maps S3 settings and defaults', () => {
    const c = loadConfig({ ...base, BACKUP_S3_BUCKET: 'my-bucket', S3_ENDPOINT: 'http://minio:9000', S3_FORCE_PATH_STYLE: 'true', S3_SSE_KMS_KEY_ID: 'alias/bmz' } as NodeJS.ProcessEnv);
    expect(c.backupS3Bucket).toBe('my-bucket');
    expect(c.s3).toMatchObject({ endpoint: 'http://minio:9000', forcePathStyle: true, kmsKeyId: 'alias/bmz', region: 'us-east-1' });
    expect(c.backupJobEnabled).toBe(true);
    expect(c.backupStaleAfterHours).toBe(26);
    expect(loadConfig({ ...base, BACKUP_JOB_ENABLED: 'false' } as NodeJS.ProcessEnv).backupJobEnabled).toBe(false);
  });
  it('requires access key id and secret together', () => {
    expect(() => loadConfig({ ...base, S3_ACCESS_KEY_ID: 'a' } as NodeJS.ProcessEnv)).toThrow(/together/);
  });
});
