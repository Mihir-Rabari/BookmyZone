import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { createAuthMiddleware, getSessionFromCtx, APIError } from 'better-auth/api';
import { twoFactor } from 'better-auth/plugins';
import { and, desc, eq, ne, sql } from 'drizzle-orm';
import type { AppConfig } from '../../config/configuration';
import type { Database } from '../../db/db.module';
import type { AuditService } from '../audit/audit.service';
import type { RedisService } from '../../integrations/redis/redis.module';
import type { MailSender } from '../../integrations/mail/mail-sender';
import { createHash } from 'node:crypto';
import { adminAccess, authSession, authStepUp, authTwoFactor, authUser, authAccount, authVerification, venues } from '../../db/schema';

/**
 * Better Auth instance wired to PostgreSQL (Drizzle adapter), with:
 * - public sign-up disabled (admin-only; users are created by the controlled bootstrap/invite flow)
 * - TOTP two-factor plugin; trusted-device skipping is not enabled
 * - HttpOnly cookies (Secure in production), explicit trusted origins, built-in rate limiting
 * - an after-hook recording TOTP verifications as step-up evidence for sensitive actions
 * - a before-hook forbidding 2FA removal while MFA is mandatory
 */
/** Reset links expire quickly and work once (Better Auth consumes the token transactionally with the password change). */
export const RESET_TOKEN_TTL_SECONDS = 30 * 60;
/** Reset emails per address and hour; counted for every address, existing or not, so the limit leaks nothing. */
export const RESET_EMAILS_PER_HOUR = 3;
/**
 * Attempts per account against a pending temporary password. A temporary password is short-lived and issued out of band, so guessing it
 * is bounded per account, not only per IP (the sign-in rule of 5 per minute per IP is trivially spread over many addresses).
 * Accounts without a pending temporary password are not counted, so nobody can lock out a normal admin by typing wrong passwords.
 */
export const TEMP_PASSWORD_ATTEMPTS = 10;
export const TEMP_PASSWORD_ATTEMPT_WINDOW_SECONDS = 15 * 60;
/**
 * Known trade-offs of this limiter: the budget is spent per email whatever the source, so someone who knows an admin's email can exhaust it
 * and block that admin until the window ends (an administrator issuing a new temporary password clears it); attempts are counted before the
 * credential check, so successful and mistyped sign-ins share the budget; and only accounts with a pending temporary password ever
 * answer 429 instead of 401, which reveals that state. These were accepted because the alternative leaves a short-lived, high-privilege
 * secret open to distributed guessing.
 */
const tempPasswordKey = (normalizedEmail: string) => `temp-pw:${createHash('sha256').update(normalizedEmail).digest('hex')}`;
const isResetPath = (path: string) => path === '/request-password-reset' || path === '/reset-password' || path.startsWith('/reset-password/');

export function createAuth(db: Database, config: AppConfig, audit?: AuditService, redis?: Pick<RedisService, 'incrWindowWithTtl' | 'del'>, mail?: MailSender) {
  const prod = config.nodeEnv === 'production';
  // U-13: email self-service reset only runs when it is switched on, a provider is configured AND the operator attests it was verified.
  const resetEnabled = config.mail.passwordResetEnabled && config.mail.providerVerified && mail?.kind === 'smtp';
  const resetLimiter = redisRateLimitStorage(redis ?? { incrWindowWithTtl: async () => null, del: async () => false });
  const tempPasswordLimiter = redisRateLimitStorage(redis ?? { incrWindowWithTtl: async () => null, del: async () => false });
  const log = (msg: string) => process.stderr.write(`[auth] ${msg}\n`);
  /** An audit write must not break authentication, but a lost security event is logged, never silent. */
  const auditLost = (action: string) => (err: unknown) => log(`audit event ${action} not recorded: ${err instanceof Error ? err.message : 'unknown error'}`);
  /**
   * Password reset events for a known admin are recorded once per venue the user can access (org grants fan out to the org's venues),
   * so they appear in the venue audit list. Unknown users get one unscoped event.
   */
  const recordResetEvent = async (action: string, userId: string | null, extra?: Record<string, unknown>): Promise<void> => {
    if (!audit) return;
    const scopes = userId
      ? await db.select({ orgId: venues.orgId, venueId: venues.id }).from(adminAccess).innerJoin(venues, and(eq(venues.orgId, adminAccess.orgId), sql`(${adminAccess.venueId} is null or ${adminAccess.venueId} = ${venues.id})`))
        .where(and(eq(adminAccess.userId, userId), eq(adminAccess.active, true))).catch(() => [])
      : [];
    const base = { actorUserId: action === 'auth.password_reset_requested' ? null : userId, action, entityType: 'auth_user', entityId: userId, after: extra };
    if (scopes.length === 0) {
      await audit.record(base).catch(auditLost(action));
      return;
    }
    for (const sc of scopes) await audit.record({ ...base, orgId: sc.orgId, venueId: sc.venueId }).catch(auditLost(action));
  };
  const auth = betterAuth({
    appName: 'BookMyZone',
    baseURL: config.betterAuthUrl,
    basePath: '/api/auth',
    secret: config.betterAuthSecret,
    trustedOrigins: config.trustedOrigins,
    database: drizzleAdapter(db, {
      provider: 'pg',
      schema: {
        user: authUser,
        session: authSession,
        account: authAccount,
        verification: authVerification,
        twoFactor: authTwoFactor,
      },
    }),
    user: {
      additionalFields: {
        mustChangePassword: { type: 'boolean', required: false, defaultValue: false, input: false },
        tempPasswordExpiresAt: { type: 'date', required: false, input: false },
      },
    },
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: 12,
      maxPasswordLength: 128,
      autoSignIn: false,
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: RESET_TOKEN_TTL_SECONDS,
      // Gated by PASSWORD_RESET_ENABLED and a configured mail sender; without sendResetPassword Better Auth keeps the endpoint inert.
      // The reply of /request-password-reset is identical for known and unknown addresses, and the mail is sent without awaiting it
      // so response time does not reveal whether an account exists.
      ...(resetEnabled
        ? {
            sendResetPassword: async ({ user, url }: { user: { email: string }; url: string }) => {
              void mail!.send({
                to: user.email,
                subject: 'Reset your BookMyZone password',
                text: `A password reset was requested for your BookMyZone admin account.\n\nOpen this link to choose a new password (valid for ${RESET_TOKEN_TTL_SECONDS / 60} minutes, works once):\n${url}\n\nIf you did not ask for this, ignore this email; your password stays unchanged.`,
              }).catch((err: unknown) => log(`password reset email failed: ${err instanceof Error ? err.message : 'unknown error'}`));
            },
            onPasswordReset: async ({ user }: { user: { id: string } }) => {
              await recordResetEvent('auth.password_reset', user.id);
            },
          }
        : {}),
    },
    session: {
      expiresIn: config.sessionTtlSeconds,
      updateAge: 60 * 60,
      // No cookie cache: revoked sessions must stop working immediately.
      cookieCache: { enabled: false },
    },
    advanced: {
      database: { generateId: 'uuid' },
      useSecureCookies: prod,
      cookiePrefix: 'bmz',
      defaultCookieAttributes: { httpOnly: true, sameSite: 'lax', secure: prod },
    },
    rateLimit: {
      enabled: config.authRateLimitEnabled,
      window: 60,
      max: 100,
      // Shared counters across instances when Redis is available; per-process memory only as the degraded fallback.
      ...(redis ? { customStorage: redisRateLimitStorage(redis) } : { storage: 'memory' as const }),
      customRules: {
        '/sign-in/email': { window: 60, max: 5 },
        '/request-password-reset': { window: 300, max: 5 },
        '/reset-password': { window: 300, max: 10 },
        '/two-factor/verify-totp': { window: 60, max: 10 },
        '/two-factor/verify-backup-code': { window: 60, max: 5 },
      },
    },
    plugins: [twoFactor({ issuer: 'BookMyZone' })],
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (isResetPath(ctx.path)) {
          if (!resetEnabled) throw new APIError('NOT_FOUND', { message: 'Password reset is not enabled' });
          // Better Auth only enforces trusted redirect origins outside test mode; enforce them here in every mode so a reset link can never point elsewhere.
          const redirectTo = (ctx.body as { redirectTo?: unknown } | undefined)?.redirectTo;
          if (ctx.path === '/request-password-reset') {
            const trusted = (v: unknown): boolean => {
              try { return typeof v === 'string' && config.trustedOrigins.includes(new URL(v).origin); } catch { return false; }
            };
            if (!trusted(redirectTo)) throw new APIError('BAD_REQUEST', { message: 'redirectTo must be on a trusted origin' });
          }
          const email = (ctx.body as { email?: unknown } | undefined)?.email;
          if (ctx.path === '/request-password-reset' && typeof email === 'string' && config.authRateLimitEnabled) {
            const key = `reset-email:${createHash('sha256').update(email.trim().toLowerCase()).digest('hex')}`;
            const r = await resetLimiter.consume(key, { window: 3600, max: RESET_EMAILS_PER_HOUR });
            if (!r.allowed) throw new APIError('TOO_MANY_REQUESTS', { message: 'Too many reset requests; try again later' });
          }
        }
        if (ctx.path === '/sign-in/email') {
          const email = (ctx.body as { email?: unknown } | undefined)?.email;
          if (typeof email === 'string') {
            const normalized = email.trim().toLowerCase();
            const [u] = await db.select({ pending: authUser.mustChangePassword }).from(authUser).where(eq(authUser.email, normalized)).limit(1);
            if (u?.pending) {
              const key = tempPasswordKey(normalized);
              const r = await tempPasswordLimiter.consume(key, { window: TEMP_PASSWORD_ATTEMPT_WINDOW_SECONDS, max: TEMP_PASSWORD_ATTEMPTS });
              if (!r.allowed) throw new APIError('TOO_MANY_REQUESTS', { message: 'Too many sign-in attempts for this account; try again later or ask an administrator for a new temporary password' });
            }
          }
        }
        if (ctx.path === '/change-password') {
          const body = ctx.body as { currentPassword?: unknown; newPassword?: unknown } | undefined;
          if (typeof body?.newPassword === 'string' && body.newPassword === body.currentPassword) {
            throw new APIError('BAD_REQUEST', { message: 'The new password must differ from the current one', code: 'PASSWORD_UNCHANGED' });
          }
          const s = await getSessionFromCtx(ctx).catch(() => null);
          const u = s?.user as { mustChangePassword?: boolean | null; tempPasswordExpiresAt?: Date | string | null } | undefined;
          if (u?.mustChangePassword && u.tempPasswordExpiresAt && new Date(u.tempPasswordExpiresAt).getTime() <= Date.now()) {
            throw new APIError('FORBIDDEN', { message: 'The temporary password has expired; ask an administrator for a new one', code: 'TEMP_PASSWORD_EXPIRED' });
          }
        }
        if (config.mfaRequired && ctx.path === '/two-factor/disable') {
          throw new APIError('FORBIDDEN', { message: 'Two-factor authentication cannot be disabled while MFA is mandatory' });
        }
      }),
      after: createAuthMiddleware(async (ctx) => {
        const failed = ctx.context.returned instanceof Error || ctx.context.returned instanceof Response;
        const session = ctx.context.newSession ?? ctx.context.session;
        if (ctx.path === '/two-factor/verify-totp' && !failed) {
          // A valid TOTP proves possession of the second factor for the session in the response token
          // (enrolment/sign-in may rotate the session, so resolve by token, not by the request session).
          const returned = ctx.context.returned as { token?: unknown } | undefined;
          const token = typeof returned?.token === 'string' ? returned.token : ctx.context.session?.session.token;
          if (token) {
            const [row] = await db.select({ id: authSession.id, userId: authSession.userId }).from(authSession).where(eq(authSession.token, token)).limit(1);
            if (row) await db.insert(authStepUp).values({ sessionId: row.id, userId: row.userId });
          }
        }
        if (ctx.path === '/sign-in/email' && !failed) {
          // An expired temporary password never yields a usable session. Checked after the password was verified so the answer reveals nothing to a guesser.
          const u = (ctx.context.newSession?.user ?? (ctx.context.returned as { user?: unknown } | undefined)?.user) as { id?: string; mustChangePassword?: boolean | null; tempPasswordExpiresAt?: Date | string | null } | undefined;
          if (u?.id && u.mustChangePassword && u.tempPasswordExpiresAt && new Date(u.tempPasswordExpiresAt).getTime() <= Date.now()) {
            await db.delete(authSession).where(eq(authSession.userId, u.id));
            await audit?.record({ actorUserId: u.id, action: 'auth.sign_in_failed', entityType: 'auth_session', entityId: null, after: { reason: 'temp_password_expired' } }).catch(auditLost('auth.sign_in_failed'));
            throw new APIError('FORBIDDEN', { message: 'The temporary password has expired; ask an administrator for a new one', code: 'TEMP_PASSWORD_EXPIRED' });
          }
        }
        if (ctx.path === '/change-password' && !failed && session) {
          // The password is now chosen by the user: lift the gate and sign every other device out.
          await db.update(authUser).set({ mustChangePassword: false, tempPasswordExpiresAt: null }).where(eq(authUser.id, session.user.id));
          await db.delete(authSession).where(and(eq(authSession.userId, session.user.id), ne(authSession.id, session.session.id)));
          await recordResetEvent('auth.password_changed', session.user.id, { selfService: true });
          return;
        }
        if (!audit) return;
        const events: Record<string, string> = {
          '/sign-in/email': failed ? 'auth.sign_in_failed' : 'auth.sign_in',
          '/sign-out': 'auth.sign_out',
          '/two-factor/verify-totp': failed ? 'auth.totp_failed' : 'auth.totp_verified',
          '/two-factor/enable': 'auth.two_factor_enroll_started',
          '/two-factor/disable': 'auth.two_factor_disabled',
          '/request-password-reset': 'auth.password_reset_requested',
        };
        const action = events[ctx.path];
        if (!action) return;
        const email = typeof (ctx.body as { email?: unknown } | undefined)?.email === 'string' ? (ctx.body as { email: string }).email : null;
        if (ctx.path === '/request-password-reset') {
          // Scoped to the account's venues when the address belongs to an admin. Recorded without awaiting it, so the response time does
          // not depend on whether the address exists; the actor is null because the caller is unauthenticated.
          const emailHash = createHash('sha256').update((email ?? '').toLowerCase()).digest('hex').slice(0, 16);
          void (async () => {
            const [u] = email ? await db.select({ id: authUser.id }).from(authUser).where(eq(authUser.email, email.trim().toLowerCase())).limit(1).catch(() => []) : [];
            await recordResetEvent(action, u?.id ?? null, { emailHash });
          })().catch(() => undefined);
          return;
        }
        await audit
          .record({
            actorUserId: session?.user.id ?? null,
            action,
            entityType: 'auth_session',
            entityId: session?.session.id ?? null,
            after: email && !session ? { emailHash: createHash('sha256').update(email.toLowerCase()).digest('hex').slice(0, 16) } : undefined,
          })
          .catch(auditLost(action));
      }),
    },
  });
  /** Called when an administrator issues a new temporary password, so the fresh password is not refused by attempts against the old one. */
  const clearTempPasswordAttempts = (email: string) => tempPasswordLimiter.reset(tempPasswordKey(email.trim().toLowerCase()));
  return Object.assign(auth, { clearTempPasswordAttempts });
}

export type BmzAuth = ReturnType<typeof createAuth>;

/** Latest successful TOTP verification time for a session, or null. */
export async function lastStepUpAt(db: Database, sessionId: string): Promise<Date | null> {
  const [row] = await db
    .select({ at: authStepUp.verifiedAt })
    .from(authStepUp)
    .where(eq(authStepUp.sessionId, sessionId))
    .orderBy(desc(authStepUp.verifiedAt))
    .limit(1);
  return row ? row.at : null;
}

/** Fixed-window limiter in Redis so the sign-in limit holds across replicas; falls back to a local window when Redis is down. */
export function redisRateLimitStorage(redis: Pick<RedisService, 'incrWindowWithTtl'> & Partial<Pick<RedisService, 'del'>>) {
  const local = new Map<string, { count: number; resetAt: number }>();
  return {
    async reset(key: string) {
      local.delete(key);
      await redis.del?.(`authrl:${key}`);
    },
    async consume(key: string, rule: { window: number; max: number }) {
      const r = await redis.incrWindowWithTtl(`authrl:${key}`, rule.window);
      let count: number;
      let ttl: number;
      if (r) {
        count = r.count;
        ttl = r.ttlSeconds;
      } else {
        const now = Date.now();
        let e = local.get(key);
        if (!e || e.resetAt <= now) {
          e = { count: 0, resetAt: now + rule.window * 1000 };
          local.set(key, e);
        }
        e.count++;
        count = e.count;
        ttl = Math.max(1, Math.ceil((e.resetAt - now) / 1000));
      }
      return count > rule.max ? { allowed: false, retryAfter: ttl } : { allowed: true, retryAfter: null };
    },
  };
}
