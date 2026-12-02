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
    REDIS_URL: z.string().url().optional(),
    BETTER_AUTH_SECRET: z.string().min(32, 'BETTER_AUTH_SECRET must be at least 32 characters'),
    BETTER_AUTH_URL: z.string().url(),
    REQUIRE_ADMIN_MFA: bool.default(false),
    STEP_UP_TTL_SECONDS: z.coerce.number().int().min(30).max(3600).default(300),
    AUTH_RATE_LIMIT_ENABLED: bool.default(true),
    SESSION_TTL_SECONDS: z.coerce.number().int().min(300).max(2_592_000).default(28_800),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
    PAYMENT_PROVIDER: z.enum(['mock', 'razorpay']).default('mock'),
    RAZORPAY_KEY_ID: z.string().optional(),
    RAZORPAY_KEY_SECRET: z.string().optional(),
    RAZORPAY_WEBHOOK_SECRET: z.string().optional(),
    API_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).default(600),
    JOBS_ENABLED: bool.default(true),
    JOB_TICK_SECONDS: z.coerce.number().int().min(1).max(3600).default(30),
    EXPORT_DIR: z.string().min(1).optional(),
    EXPORT_TTL_HOURS: z.coerce.number().int().min(1).max(720).default(24),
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
  redisUrl: string | undefined;
  betterAuthSecret: string;
  betterAuthUrl: string;
  /** Always true in production; cannot be turned off there. */
  mfaRequired: boolean;
  stepUpTtlSeconds: number;
  authRateLimitEnabled: boolean;
  sessionTtlSeconds: number;
  logLevel: string;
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
    redisUrl: e.REDIS_URL,
    betterAuthSecret: e.BETTER_AUTH_SECRET,
    betterAuthUrl: e.BETTER_AUTH_URL,
    mfaRequired: e.NODE_ENV === 'production' || e.REQUIRE_ADMIN_MFA,
    stepUpTtlSeconds: e.STEP_UP_TTL_SECONDS,
    authRateLimitEnabled: e.AUTH_RATE_LIMIT_ENABLED,
    sessionTtlSeconds: e.SESSION_TTL_SECONDS,
    logLevel: e.LOG_LEVEL,
    paymentProvider: e.PAYMENT_PROVIDER,
    razorpayKeyId: e.RAZORPAY_KEY_ID || undefined,
    razorpayKeySecret: e.RAZORPAY_KEY_SECRET || undefined,
    razorpayWebhookSecret: e.RAZORPAY_WEBHOOK_SECRET || undefined,
    apiRateLimitPerMinute: e.API_RATE_LIMIT_PER_MINUTE,
    jobsEnabled: e.JOBS_ENABLED,
    jobTickSeconds: e.JOB_TICK_SECONDS,
    exportDir: e.EXPORT_DIR,
    exportTtlHours: e.EXPORT_TTL_HOURS,
  };
}
