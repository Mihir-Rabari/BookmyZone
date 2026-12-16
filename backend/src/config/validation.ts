import { z } from 'zod';

const bool = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1');

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3001),
    APP_ORIGIN: z.string().url(),
    API_BASE_URL: z.string().url(),
    TRUSTED_ORIGINS: z.string().optional(),
    DATABASE_URL: z.string().url(),
    /** ARN of the Secrets Manager secret holding the database password (production). When set, the password is read from it and follows rotation. */
    DB_SECRET_ARN: z.string().optional(),
    AWS_REGION: z.string().optional(),
    REDIS_URL: z.string().url().optional(),
    BETTER_AUTH_SECRET: z.string().min(32, 'BETTER_AUTH_SECRET must be at least 32 characters'),
    BETTER_AUTH_URL: z.string().url(),
    REQUIRE_ADMIN_MFA: bool.default(false),
    STEP_UP_TTL_SECONDS: z.coerce.number().int().min(30).max(3600).default(300),
    TEMP_PASSWORD_TTL_HOURS: z.coerce.number().int().min(1).max(168).default(24),
    AUTH_RATE_LIMIT_ENABLED: bool.default(true),
    SESSION_TTL_SECONDS: z.coerce.number().int().min(300).max(2_592_000).default(28_800),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
    /** Razorpay is off by default: the venue collects UPI manually and an admin confirms it with the UTR. The provider code stays. */
    RAZORPAY_ENABLED: bool.default(false),
    PAYMENT_PROVIDER: z.enum(['mock', 'razorpay']).default('mock'),
    /** Automatic membership renewal (autopay) is off by default: renewals are reminders in Attention Needed. The code stays. */
    AUTOPAY_ENABLED: bool.default(false),
    /** Memberships ending within this many days (0 = today) get a 'membership_expiring' attention case. */
    MEMBERSHIP_EXPIRY_REMINDER_DAYS: z.coerce.number().int().min(0).max(30).default(0),
    RAZORPAY_KEY_ID: z.string().optional(),
    RAZORPAY_KEY_SECRET: z.string().optional(),
    RAZORPAY_WEBHOOK_SECRET: z.string().optional(),
    API_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).default(600),
    JOBS_ENABLED: bool.default(true),
    JOB_TICK_SECONDS: z.coerce.number().int().min(1).max(3600).default(30),
    EXPORT_DIR: z.string().min(1).optional(),
    EXPORT_TTL_HOURS: z.coerce.number().int().min(1).max(720).default(24),
    BACKUP_DIR: z.string().min(1).optional(),
    BACKUP_RETENTION_DAYS: z.coerce.number().int().min(1).max(3650).default(30),
    BACKUP_JOB_ENABLED: bool.default(true),
    BACKUP_STALE_AFTER_HOURS: z.coerce.number().int().min(1).max(720).default(26),
    PG_BIN_DIR: z.string().min(1).optional(),
    BACKUP_S3_BUCKET: z.string().min(3).optional(),
    BACKUP_S3_PREFIX: z.string().default('backups/'),
    EXPORT_S3_BUCKET: z.string().min(3).optional(),
    EXPORT_S3_PREFIX: z.string().default('exports/'),
    S3_REGION: z.string().min(1).default('us-east-1'),
    S3_ENDPOINT: z.string().url().optional(),
    S3_FORCE_PATH_STYLE: bool.default(false),
    S3_SSE_KMS_KEY_ID: z.string().min(1).optional(),
    S3_ACCESS_KEY_ID: z.string().min(1).optional(),
    S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
    SMTP_URL: z.string().url().optional(),
    MAIL_FROM: z.string().min(3).optional(),
    PASSWORD_RESET_ENABLED: bool.default(false),
    /** Operator attestation that the mail provider was verified end to end (U-13). Email self-service reset stays off without it; admin-initiated reset needs no provider. */
    MAIL_PROVIDER_VERIFIED: bool.default(false),
    /** Email a summary to venue admins when a daily report run or revision is stored (needs SMTP_URL and MAIL_FROM). */
    DAILY_REPORT_EMAIL_ENABLED: bool.default(false),
    /** Customer app: ConnectOTP (https://docs.connectotp.com) texts the sign-in OTP. sk_live_ keys send SMS; sk_test_ keys send nothing and, outside production, the code is returned in the response. Without a key the same dev echo applies outside production. */
    CONNECTOTP_SECRET_KEY: z.string().min(1).optional(),
    /** Development only: with no key or a test key, return the OTP in the API response. Ignored (never echoes) in production, and off unless set, so the customer app behaves like production by default. */
    CUSTOMER_OTP_DEV_ECHO: bool.default(false),
    /** Origins (comma separated) of the standalone customer web app, allowed to call /api/v1/customer cross-origin. */
    CUSTOMER_APP_ORIGINS: z.string().optional(),
    CUSTOMER_SESSION_TTL_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production') {
      if (!env.REDIS_URL) ctx.addIssue({ code: 'custom', path: ['REDIS_URL'], message: 'required in production' });
      for (const key of ['APP_ORIGIN', 'API_BASE_URL', 'BETTER_AUTH_URL'] as const) {
        if (!env[key].startsWith('https://')) {
          ctx.addIssue({ code: 'custom', path: [key], message: 'must be https in production' });
        }
      }
      if (!env.AUTH_RATE_LIMIT_ENABLED) {
        ctx.addIssue({ code: 'custom', path: ['AUTH_RATE_LIMIT_ENABLED'], message: 'cannot be disabled in production' });
      }
      if (env.PAYMENT_PROVIDER === 'razorpay' && !(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET && env.RAZORPAY_WEBHOOK_SECRET)) {
        ctx.addIssue({ code: 'custom', path: ['PAYMENT_PROVIDER'], message: 'razorpay credentials missing' });
      }
    }
    if (env.PASSWORD_RESET_ENABLED && env.NODE_ENV === 'production' && !(env.SMTP_URL && env.MAIL_FROM)) {
      ctx.addIssue({ code: 'custom', path: ['SMTP_URL'], message: 'SMTP_URL and MAIL_FROM are required in production when PASSWORD_RESET_ENABLED is true' });
    }
    if (env.SMTP_URL && !/^smtps?:\/\//.test(env.SMTP_URL)) ctx.addIssue({ code: 'custom', path: ['SMTP_URL'], message: 'must start with smtp:// or smtps://' });
    if (env.NODE_ENV === 'production' && (env.BACKUP_S3_BUCKET || env.EXPORT_S3_BUCKET)) {
      if (!env.S3_SSE_KMS_KEY_ID) ctx.addIssue({ code: 'custom', path: ['S3_SSE_KMS_KEY_ID'], message: 'required in production when an S3 bucket is set (backups and exports must be encrypted with KMS)' });
      if (env.S3_ENDPOINT && !env.S3_ENDPOINT.startsWith('https://')) ctx.addIssue({ code: 'custom', path: ['S3_ENDPOINT'], message: 'must be https in production' });
    }
    if ((env.S3_ACCESS_KEY_ID === undefined) !== (env.S3_SECRET_ACCESS_KEY === undefined)) {
      ctx.addIssue({ code: 'custom', path: ['S3_ACCESS_KEY_ID'], message: 'S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY must be set together' });
    }
    if (env.PAYMENT_PROVIDER === 'razorpay' && env.RAZORPAY_KEY_ID && !env.RAZORPAY_KEY_ID.startsWith('rzp_test_')) {
      ctx.addIssue({ code: 'custom', path: ['RAZORPAY_KEY_ID'], message: 'only Razorpay test-mode keys (rzp_test_...) are accepted; this build never moves real money' });
    }
    const origins = [env.APP_ORIGIN, ...(env.TRUSTED_ORIGINS?.split(',') ?? [])].map((o) => o.trim()).filter(Boolean);
    for (const origin of origins) {
      if (origin.includes('*')) ctx.addIssue({ code: 'custom', path: ['TRUSTED_ORIGINS'], message: 'wildcard origins are forbidden' });
      else if (!z.string().url().safeParse(origin).success) {
        ctx.addIssue({ code: 'custom', path: ['TRUSTED_ORIGINS'], message: `invalid origin ${origin}` });
      }
    }
  });

export interface AppConfig {
  nodeEnv: 'development' | 'test' | 'production';
  port: number;
  appOrigin: string;
  apiBaseUrl: string;
  trustedOrigins: string[];
  databaseUrl: string;
  dbSecretArn: string | undefined;
  awsRegion: string | undefined;
  redisUrl: string | undefined;
  betterAuthSecret: string;
  betterAuthUrl: string;
  /** Always true in production; cannot be turned off there. */
  mfaRequired: boolean;
  stepUpTtlSeconds: number;
  /** Lifetime of an admin-issued temporary password; it must be replaced by the user before it expires. */
  tempPasswordTtlHours: number;
  authRateLimitEnabled: boolean;
  sessionTtlSeconds: number;
  logLevel: string;
  /** When false, paymentMethod 'razorpay' is rejected with PAYMENT_METHOD_DISABLED and gateway order routes are closed. */
  razorpayEnabled: boolean;
  autopayEnabled: boolean;
  membershipExpiryReminderDays: number;
  paymentProvider: 'mock' | 'razorpay';
  razorpayKeyId: string | undefined;
  razorpayKeySecret: string | undefined;
  razorpayWebhookSecret: string | undefined;
  apiRateLimitPerMinute: number;
  /** Starts the in-process job worker. The queue is durable in PostgreSQL either way. */
  jobsEnabled: boolean;
  jobTickSeconds: number;
  /** Private directory for generated export files (an S3 adapter replaces it in production). */
  exportDir: string | undefined;
  exportTtlHours: number;
  /** Local backup directory (used when backupS3Bucket is unset). */
  backupDir: string | undefined;
  backupRetentionDays: number;
  /** Schedules the daily backup in the in-app job scheduler. */
  backupJobEnabled: boolean;
  backupStaleAfterHours: number;
  pgBinDir: string | undefined;
  s3: S3Config;
  /** Bucket for backups; unset means the local filesystem adapter. */
  backupS3Bucket: string | undefined;
  backupS3Prefix: string;
  exportS3Bucket: string | undefined;
  exportS3Prefix: string;
  mail: { smtpUrl: string | undefined; from: string | undefined; passwordResetEnabled: boolean; providerVerified: boolean; dailyReportEmailEnabled: boolean };
  customer: { connectOtpSecretKey: string | undefined; otpDevEcho: boolean; appOrigins: string[]; sessionTtlDays: number };
}

export interface S3Config {
  region: string;
  /** Endpoint override for S3-compatible stores (MinIO, local stubs). Unset means AWS. */
  endpoint: string | undefined;
  forcePathStyle: boolean;
  /** When set, objects are written with SSE aws:kms using this key id/ARN. */
  kmsKeyId: string | undefined;
  accessKeyId: string | undefined;
  secretAccessKey: string | undefined;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const detail = parsed.error.issues.map((i) => `${i.path.join('.') || '(env)'}: ${i.message}`).join('; ');
    throw new Error(`Invalid configuration: ${detail}`);
  }
  const e = parsed.data;
  const trusted = new Set(
    [e.APP_ORIGIN, ...(e.TRUSTED_ORIGINS?.split(',') ?? [])].map((o) => o.trim().replace(/\/$/, '')).filter(Boolean),
  );
  return {
    nodeEnv: e.NODE_ENV,
    port: e.PORT,
    appOrigin: e.APP_ORIGIN,
    apiBaseUrl: e.API_BASE_URL,
    trustedOrigins: [...trusted],
    databaseUrl: e.DATABASE_URL,
    dbSecretArn: e.DB_SECRET_ARN || undefined,
    awsRegion: e.AWS_REGION || undefined,
    redisUrl: e.REDIS_URL,
    betterAuthSecret: e.BETTER_AUTH_SECRET,
    betterAuthUrl: e.BETTER_AUTH_URL,
    mfaRequired: e.NODE_ENV === 'production' || e.REQUIRE_ADMIN_MFA,
    stepUpTtlSeconds: e.STEP_UP_TTL_SECONDS,
    tempPasswordTtlHours: e.TEMP_PASSWORD_TTL_HOURS,
    authRateLimitEnabled: e.AUTH_RATE_LIMIT_ENABLED,
    sessionTtlSeconds: e.SESSION_TTL_SECONDS,
    logLevel: e.LOG_LEVEL,
    razorpayEnabled: e.RAZORPAY_ENABLED,
    autopayEnabled: e.AUTOPAY_ENABLED,
    membershipExpiryReminderDays: e.MEMBERSHIP_EXPIRY_REMINDER_DAYS,
    paymentProvider: e.PAYMENT_PROVIDER,
    razorpayKeyId: e.RAZORPAY_KEY_ID || undefined,
    razorpayKeySecret: e.RAZORPAY_KEY_SECRET || undefined,
    razorpayWebhookSecret: e.RAZORPAY_WEBHOOK_SECRET || undefined,
    apiRateLimitPerMinute: e.API_RATE_LIMIT_PER_MINUTE,
    jobsEnabled: e.JOBS_ENABLED,
    jobTickSeconds: e.JOB_TICK_SECONDS,
    exportDir: e.EXPORT_DIR,
    exportTtlHours: e.EXPORT_TTL_HOURS,
    backupDir: e.BACKUP_DIR,
    backupRetentionDays: e.BACKUP_RETENTION_DAYS,
    backupJobEnabled: e.BACKUP_JOB_ENABLED,
    backupStaleAfterHours: e.BACKUP_STALE_AFTER_HOURS,
    pgBinDir: e.PG_BIN_DIR,
    s3: { region: e.S3_REGION, endpoint: e.S3_ENDPOINT, forcePathStyle: e.S3_FORCE_PATH_STYLE, kmsKeyId: e.S3_SSE_KMS_KEY_ID, accessKeyId: e.S3_ACCESS_KEY_ID, secretAccessKey: e.S3_SECRET_ACCESS_KEY },
    backupS3Bucket: e.BACKUP_S3_BUCKET,
    backupS3Prefix: e.BACKUP_S3_PREFIX,
    exportS3Bucket: e.EXPORT_S3_BUCKET,
    exportS3Prefix: e.EXPORT_S3_PREFIX,
    mail: { smtpUrl: e.SMTP_URL, from: e.MAIL_FROM, passwordResetEnabled: e.PASSWORD_RESET_ENABLED, providerVerified: e.MAIL_PROVIDER_VERIFIED, dailyReportEmailEnabled: e.DAILY_REPORT_EMAIL_ENABLED },
    customer: {
      connectOtpSecretKey: e.CONNECTOTP_SECRET_KEY,
      otpDevEcho: e.CUSTOMER_OTP_DEV_ECHO,
      appOrigins: (e.CUSTOMER_APP_ORIGINS?.split(',') ?? []).map((o) => o.trim().replace(/\/$/, '')).filter(Boolean),
      sessionTtlDays: e.CUSTOMER_SESSION_TTL_DAYS,
    },
  };
}
