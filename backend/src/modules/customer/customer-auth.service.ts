import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { ClockService } from '../../common/clock';
import { AppException } from '../../common/errors/app-exception';
import { parseInput } from '../../common/zod-body';
import { APP_CONFIG, type AppConfig } from '../../config/configuration';
import { DB, type Database } from '../../db/db.module';
import { authUser, customerAccounts, customerOtps, customerSessions, customers, venues } from '../../db/schema';
import { RedisService } from '../../integrations/redis/redis.module';
import { OtpSender } from './otp-sender';

export const OTP_TTL_SECONDS = 300;
export const OTP_RESEND_SECONDS = 30;
const OTP_MAX_ATTEMPTS = 5;
const OTP_MAX_PER_WINDOW = 5;
const OTP_WINDOW_MS = 15 * 60_000;
const OTP_MAX_PER_IP_HOUR = 20;

export interface CustomerPrincipal {
  accountId: string;
  userId: string;
  phone: string;
  name: string;
  email: string | null;
}

/**
 * Canonical E.164 for an Indian mobile number (+91, starting 6 to 9), or null. Only Indian numbers are accepted: the SMS provider only
 * serves India, and accepting any country code would let anyone make us text international or premium-rate numbers.
 */
export function toE164(raw: string): string | null {
  const t = raw.trim();
  if (!/^[+\d\s().-]+$/.test(t)) return null;
  let digits = t.replace(/\D/g, '');
  if (t.startsWith('+') && !digits.startsWith('91')) return null;
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  else if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  else if (digits.length === 13 && digits.startsWith('091')) digits = digits.slice(3);
  return /^[6-9]\d{9}$/.test(digits) ? `+91${digits}` : null;
}

/** The shapes a phone may have been stored in by venue staff (the customers table keeps whatever was typed, digits only). */
export function phoneVariants(e164: string): string[] {
  const digits = e164.slice(1);
  const out = new Set([e164, digits]);
  if (digits.startsWith('91') && digits.length === 12) out.add(digits.slice(2));
  return [...out];
}

const phoneField = z.string().trim().min(5).max(20).transform((v, ctx) => {
  const p = toE164(v);
  if (!p) ctx.addIssue({ code: 'custom', message: 'Enter a valid Indian mobile number (+91)' });
  return p ?? v;
});

const requestBody = z.strictObject({ phone: phoneField, mode: z.enum(['login', 'signup']) });
const verifyBody = z.strictObject({
  phone: phoneField,
  code: z.string().trim().regex(/^\d{6}$/, 'The code has 6 digits'),
  name: z.string().trim().min(2).max(80).optional(),
  email: z.string().trim().toLowerCase().pipe(z.email().max(200)).optional(),
});
export const profilePatchBody = z.strictObject({
  name: z.string().trim().min(2).max(80).optional(),
  email: z.string().trim().toLowerCase().pipe(z.email().max(200)).nullable().optional(),
});

const sha = (v: string) => createHash('sha256').update(v).digest('hex');

@Injectable()
export class CustomerAuthService {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly clock: ClockService,
    private readonly sender: OtpSender,
    private readonly redis: RedisService,
  ) {}

  private readonly localIp = new Map<string, number>();

  private otpHash(phone: string, code: string): string {
    return sha(`${this.config.betterAuthSecret}:otp:${phone}:${code}`);
  }

  /** Per client address: stops one source from making us text many different numbers, which a per-number limit cannot. */
  private async ipBudget(ip: string): Promise<void> {
    const hour = Math.floor(Date.now() / 3_600_000);
    const key = `otp-ip:${ip}:${hour}`;
    let n = await this.redis.incrWindow(key, 3700);
    if (n === null) {
      for (const [k] of this.localIp) if (!k.endsWith(`:${hour}`)) this.localIp.delete(k);
      n = (this.localIp.get(key) ?? 0) + 1;
      this.localIp.set(key, n);
    }
    if (n > OTP_MAX_PER_IP_HOUR) throw new AppException('RATE_LIMITED', 'Too many codes requested from this network. Try again later.');
  }

  async requestOtp(raw: unknown, ip = 'unknown') {
    const b = parseInput(requestBody, raw);
    await this.ipBudget(ip);
    const [account] = await this.db.select({ id: customerAccounts.id }).from(customerAccounts).where(eq(customerAccounts.phone, b.phone)).limit(1);
    if (b.mode === 'login' && !account) {
      throw new AppException('INVALID_INPUT', 'No account found for this number. Sign up first.', { fieldErrors: [{ path: 'phone', message: 'no account for this number', code: 'account_not_found' }] });
    }
    if (b.mode === 'signup' && account) {
      throw new AppException('INVALID_INPUT', 'An account already exists for this number. Log in instead.', { fieldErrors: [{ path: 'phone', message: 'account already exists', code: 'account_exists' }] });
    }
    const now = this.clock.now();
    const recent = await this.db.select({ createdAt: customerOtps.createdAt }).from(customerOtps)
      .where(and(eq(customerOtps.phone, b.phone), gt(customerOtps.createdAt, new Date(now.getTime() - OTP_WINDOW_MS)))).orderBy(desc(customerOtps.createdAt));
    if (recent.length >= OTP_MAX_PER_WINDOW) throw new AppException('RATE_LIMITED', 'Too many codes requested. Try again in a few minutes.');
    const last = recent[0]?.createdAt;
    if (last && now.getTime() - last.getTime() < OTP_RESEND_SECONDS * 1000) {
      throw new AppException('RATE_LIMITED', `Wait ${OTP_RESEND_SECONDS} seconds before asking for another code.`);
    }
    const code = String(randomInt(100_000, 1_000_000));
    const [row] = await this.db.insert(customerOtps).values({ phone: b.phone, codeHash: this.otpHash(b.phone, code), expiresAt: new Date(now.getTime() + OTP_TTL_SECONDS * 1000) }).returning({ id: customerOtps.id });
    try {
      await this.sender.send(b.phone, code);
    } catch (e) {
      await this.db.delete(customerOtps).where(eq(customerOtps.id, row!.id)); // an undelivered code must not count against the limit
      throw e;
    }
    return {
      sent: true, expiresInSeconds: OTP_TTL_SECONDS, resendAfterSeconds: OTP_RESEND_SECONDS,
      ...(this.sender.echoesCode ? { devCode: code } : {}),
    };
  }

  async verifyOtp(raw: unknown, userAgent: string | undefined) {
    const b = parseInput(verifyBody, raw);
    const [existing] = await this.db.select().from(customerAccounts).where(eq(customerAccounts.phone, b.phone)).limit(1);
    // Checked before the code is spent so a missing name never burns a valid OTP.
    if (!existing && !b.name) {
      throw new AppException('INVALID_INPUT', 'Your name is required to create an account', { fieldErrors: [{ path: 'name', message: 'required for sign up', code: 'required' }] });
    }
    const now = this.clock.now();
    const [otp] = await this.db.select().from(customerOtps)
      .where(and(eq(customerOtps.phone, b.phone), isNull(customerOtps.consumedAt), gt(customerOtps.expiresAt, now))).orderBy(desc(customerOtps.createdAt)).limit(1);
    const invalid = () => new AppException('INVALID_INPUT', 'That code is not valid. Check it and try again.', { fieldErrors: [{ path: 'code', message: 'invalid or expired code', code: 'otp_invalid' }] });
    if (!otp) throw invalid();
    if (otp.attempts >= OTP_MAX_ATTEMPTS) throw new AppException('RATE_LIMITED', 'Too many wrong attempts. Request a new code.');
    const a = Buffer.from(this.otpHash(b.phone, b.code));
    const e = Buffer.from(otp.codeHash);
    if (a.length !== e.length || !timingSafeEqual(a, e)) {
      await this.db.update(customerOtps).set({ attempts: sql`${customerOtps.attempts} + 1` }).where(eq(customerOtps.id, otp.id));
      throw invalid();
    }
    // Single use: only one concurrent verification can flip consumedAt.
    const [spent] = await this.db.update(customerOtps).set({ consumedAt: now }).where(and(eq(customerOtps.id, otp.id), isNull(customerOtps.consumedAt))).returning({ id: customerOtps.id });
    if (!spent) throw invalid();

    const account = existing ?? await this.createAccount(b.phone, b.name!, b.email ?? null, now);
    await this.ensureVenueRecords(account);
    const token = randomBytes(32).toString('base64url');
    await this.db.insert(customerSessions).values({
      accountId: account.id, tokenHash: sha(token), userAgent: userAgent?.slice(0, 300) ?? null,
      expiresAt: new Date(now.getTime() + this.config.customer.sessionTtlDays * 86_400_000),
    });
    return { token, isNewAccount: !existing, profile: this.profileOut(account) };
  }

  /** Staff see a customer in the venue list as soon as they sign up or log in, not only after a first booking. Matched on phone so staff-made records are reused. */
  private async ensureVenueRecords(a: { phone: string; name: string; email: string | null }) {
    const vs = await this.db.select({ id: venues.id, orgId: venues.orgId }).from(venues).where(and(eq(venues.active, true), isNull(venues.deletedAt)));
    for (const v of vs) {
      const [found] = await this.db.select({ id: customers.id }).from(customers)
        .where(and(eq(customers.venueId, v.id), inArray(customers.phoneNormalized, phoneVariants(a.phone)), isNull(customers.deletedAt))).limit(1);
      if (!found) await this.db.insert(customers).values({ orgId: v.orgId, venueId: v.id, displayName: a.name, phoneNormalized: a.phone, emailNormalized: a.email });
    }
  }

  private async createAccount(phone: string, name: string, email: string | null, now: Date) {
    return this.db.transaction(async (tx) => {
      const [u] = await tx.insert(authUser).values({ name, email: `customer-${randomUUID()}@customers.invalid` }).returning({ id: authUser.id });
      const [acc] = await tx.insert(customerAccounts).values({ userId: u!.id, phone, name, email, phoneVerifiedAt: now }).onConflictDoNothing({ target: customerAccounts.phone }).returning();
      if (!acc) throw new AppException('INVALID_INPUT', 'An account already exists for this number. Log in instead.', { fieldErrors: [{ path: 'phone', message: 'account already exists', code: 'account_exists' }] });
      return acc;
    });
  }

  profileOut(a: { id: string; phone: string; name: string; email: string | null; createdAt: Date }) {
    return { id: a.id, phone: a.phone, name: a.name, email: a.email, memberSince: a.createdAt.toISOString() };
  }

  /** Resolves a bearer token to the signed-in customer, or null. */
  async authenticate(token: string): Promise<CustomerPrincipal | null> {
    const [row] = await this.db
      .select({ a: customerAccounts, expiresAt: customerSessions.expiresAt })
      .from(customerSessions)
      .innerJoin(customerAccounts, eq(customerAccounts.id, customerSessions.accountId))
      .where(and(eq(customerSessions.tokenHash, sha(token)), isNull(customerSessions.revokedAt)))
      .limit(1);
    if (!row || row.expiresAt <= this.clock.now()) return null;
    return { accountId: row.a.id, userId: row.a.userId, phone: row.a.phone, name: row.a.name, email: row.a.email };
  }

  async logout(token: string): Promise<void> {
    await this.db.update(customerSessions).set({ revokedAt: this.clock.now() }).where(eq(customerSessions.tokenHash, sha(token)));
  }

  async me(p: CustomerPrincipal) {
    const [a] = await this.db.select().from(customerAccounts).where(eq(customerAccounts.id, p.accountId)).limit(1);
    if (!a) throw new AppException('AUTH_REQUIRED', 'Authentication required');
    return this.profileOut(a);
  }

  async updateProfile(p: CustomerPrincipal, raw: unknown) {
    const b = parseInput(profilePatchBody, raw);
    const patch: Partial<typeof customerAccounts.$inferInsert> = { updatedAt: this.clock.now() };
    if (b.name !== undefined) patch.name = b.name;
    if (b.email !== undefined) patch.email = b.email;
    const [a] = await this.db.update(customerAccounts).set(patch).where(eq(customerAccounts.id, p.accountId)).returning();
    if (b.name !== undefined) await this.db.update(authUser).set({ name: b.name }).where(eq(authUser.id, p.userId));
    return this.profileOut(a!);
  }
}
