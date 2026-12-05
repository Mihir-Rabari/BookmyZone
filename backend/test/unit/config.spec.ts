import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config/validation';

const base = {
  APP_ORIGIN: 'http://localhost:3000',
  API_BASE_URL: 'http://localhost:3001',
  BETTER_AUTH_URL: 'http://localhost:3001',
  BETTER_AUTH_SECRET: 'x'.repeat(32),
  DATABASE_URL: 'postgres://u:p@localhost:5432/db',
} as const;
const prod = {
  ...base,
  NODE_ENV: 'production',
  APP_ORIGIN: 'https://admin.example.com',
  API_BASE_URL: 'https://api.example.com',
  BETTER_AUTH_URL: 'https://api.example.com',
  REDIS_URL: 'redis://redis:6379',
} as const;

describe('config validation', () => {
  it('TEMP_PASSWORD_TTL_HOURS defaults to 24, accepts 1-168 and rejects anything else', () => {
    expect(loadConfig({ ...base } as NodeJS.ProcessEnv).tempPasswordTtlHours).toBe(24);
    expect(loadConfig({ ...base, TEMP_PASSWORD_TTL_HOURS: '48' } as NodeJS.ProcessEnv).tempPasswordTtlHours).toBe(48);
    expect(() => loadConfig({ ...base, TEMP_PASSWORD_TTL_HOURS: '0' } as NodeJS.ProcessEnv)).toThrow();
    expect(() => loadConfig({ ...base, TEMP_PASSWORD_TTL_HOURS: '169' } as NodeJS.ProcessEnv)).toThrow();
  });

  it('accepts a valid development configuration with defaults', () => {
    const c = loadConfig({ ...base } as NodeJS.ProcessEnv);
    expect(c.nodeEnv).toBe('development');
    expect(c.mfaRequired).toBe(false);
    expect(c.trustedOrigins).toEqual(['http://localhost:3000']);
  });

  it('[U-10] backup retention defaults to 30 days, is configurable and bounded; mail self-service reset needs an explicit verified attestation (U-13)', () => {
    expect(loadConfig({ ...base } as NodeJS.ProcessEnv).backupRetentionDays).toBe(30);
    expect(loadConfig({ ...base, BACKUP_RETENTION_DAYS: '90' } as NodeJS.ProcessEnv).backupRetentionDays).toBe(90);
    for (const bad of ['0', '-1', '3651', 'abc', '1.5']) expect(() => loadConfig({ ...base, BACKUP_RETENTION_DAYS: bad } as NodeJS.ProcessEnv), bad).toThrow(/BACKUP_RETENTION_DAYS/);
    expect(loadConfig({ ...base } as NodeJS.ProcessEnv).mail).toMatchObject({ passwordResetEnabled: false, providerVerified: false });
    expect(loadConfig({ ...base, MAIL_PROVIDER_VERIFIED: 'true' } as NodeJS.ProcessEnv).mail.providerVerified).toBe(true);
  });

  it('fails fast and names the invalid variables without echoing secrets', () => {
    expect(() => loadConfig({ ...base, BETTER_AUTH_SECRET: 'short-secret' } as NodeJS.ProcessEnv)).toThrow(/BETTER_AUTH_SECRET/);
    try {
      loadConfig({ ...base, BETTER_AUTH_SECRET: 'short-secret' } as NodeJS.ProcessEnv);
    } catch (e) {
      expect(String(e)).not.toContain('short-secret');
    }
    expect(() => loadConfig({ ...base, DATABASE_URL: undefined } as unknown as NodeJS.ProcessEnv)).toThrow(/DATABASE_URL/);
  });

  it('forces MFA on in production and allows opting in elsewhere', () => {
    expect(loadConfig({ ...prod } as NodeJS.ProcessEnv).mfaRequired).toBe(true);
    expect(loadConfig({ ...prod, REQUIRE_ADMIN_MFA: 'false' } as NodeJS.ProcessEnv).mfaRequired).toBe(true);
    expect(loadConfig({ ...base, REQUIRE_ADMIN_MFA: 'true' } as NodeJS.ProcessEnv).mfaRequired).toBe(true);
  });

  it('enforces production hardening: https, redis, auth rate limiting', () => {
    expect(() => loadConfig({ ...prod, APP_ORIGIN: 'http://admin.example.com' } as NodeJS.ProcessEnv)).toThrow(/https/);
    expect(() => loadConfig({ ...prod, REDIS_URL: undefined } as unknown as NodeJS.ProcessEnv)).toThrow(/REDIS_URL/);
    expect(() => loadConfig({ ...prod, AUTH_RATE_LIMIT_ENABLED: 'false' } as NodeJS.ProcessEnv)).toThrow(/AUTH_RATE_LIMIT_ENABLED/);
    expect(() => loadConfig({ ...prod, PAYMENT_PROVIDER: 'razorpay' } as NodeJS.ProcessEnv)).toThrow(/razorpay/);
  });

  it('requires SSE-KMS and an https endpoint in production once an S3 bucket is set', () => {
    const withBucket = { ...prod, BACKUP_S3_BUCKET: 'bmz-backups' } as NodeJS.ProcessEnv;
    expect(() => loadConfig(withBucket)).toThrow(/S3_SSE_KMS_KEY_ID/);
    expect(() => loadConfig({ ...withBucket, S3_SSE_KMS_KEY_ID: 'k', S3_ENDPOINT: 'http://minio:9000' } as NodeJS.ProcessEnv)).toThrow(/S3_ENDPOINT/);
    expect(() => loadConfig({ ...withBucket, S3_SSE_KMS_KEY_ID: 'k', S3_ENDPOINT: 'https://s3.example.com' } as NodeJS.ProcessEnv)).not.toThrow(/S3_/);
    expect(() => loadConfig({ ...base, BACKUP_S3_BUCKET: 'bmz-backups', S3_ENDPOINT: 'http://localhost:9000' } as NodeJS.ProcessEnv)).not.toThrow();
  });

  it('rejects wildcard trusted origins (no credentialed wildcard CORS)', () => {
    expect(() => loadConfig({ ...base, TRUSTED_ORIGINS: 'https://*.example.com' } as NodeJS.ProcessEnv)).toThrow(/wildcard/);
    expect(() => loadConfig({ ...base, TRUSTED_ORIGINS: '*' } as NodeJS.ProcessEnv)).toThrow();
  });
});

describe('config defaults for the go-live flags', () => {
  it('Razorpay and autopay are off and the expiry reminder window is today', () => {
    const c = loadConfig({ ...base } as NodeJS.ProcessEnv);
    expect(c.razorpayEnabled).toBe(false);
    expect(c.autopayEnabled).toBe(false);
    expect(c.membershipExpiryReminderDays).toBe(0);
    expect(loadConfig({ ...base, AUTOPAY_ENABLED: 'true', MEMBERSHIP_EXPIRY_REMINDER_DAYS: '3' } as NodeJS.ProcessEnv)).toMatchObject({ autopayEnabled: true, membershipExpiryReminderDays: 3 });
  });
});
