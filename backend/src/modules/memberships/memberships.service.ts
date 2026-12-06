import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, gt, ilike, inArray, isNotNull, isNull, lt, lte, or, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import type { VenueScope } from '../../common/auth/principal';
import { ClockService } from '../../common/clock';
import { canonicalJson } from '../../common/db/idempotency.service';
import { pgCode, pgConstraint, type Tx } from '../../common/db/tx';
import { AppException } from '../../common/errors/app-exception';
import { decodeCursor, encodeCursor, parseLimit } from '../../common/pagination';
import { assertVersion } from '../../common/version';
import { parseInput } from '../../common/zod-body';
import { DB, type Database } from '../../db/db.module';
import { attentionCases, benefitProgress, payments, customerMemberships, includedUsage, customers, membershipPlans, membershipRules, membershipVersions, renewalConsents } from '../../db/schema';
import { AuditService } from '../audit/audit.service';
import { applyBenefits, evaluateAccess, validateRules } from '../benefits/rule-engine';
import { BookingContextService } from '../bookings/booking-context.service';
import { moneyOut } from '../bookings/quotes.service';
import { mapDbError } from '../catalog/catalog.service';
import { ConfigService } from '../config/config.service';
import { APP_CONFIG, type AppConfig } from '../../config/configuration';
import { assertPaymentMethodEnabled } from '../payments/payment-methods';
import { PaymentsCoreService } from '../payments/payments-core.service';
import { priceBooking } from '../pricing/engine';
import { localDayEnd } from './expiry-window';
import { IncludedUsageService } from './included-usage.service';
import { MembershipEvalService, toEvalContext, type ResourceContext } from './membership-eval.service';

const DAY_MS = 86_400_000;
const SKEW_MS = 5 * 60_000;
const digits = z.string().regex(/^\d{1,15}$/);
const ruleShape = z.looseObject({});

const planFields = {
  name: z.string().trim().min(1).max(120),
  isDefault: z.boolean(),
  priceMinor: digits,
  validityDays: z.number().int().min(1).max(3650).nullable(),
  stackable: z.boolean(),
  renewable: z.boolean(),
  priority: z.number().int().min(0).max(100000),
  rules: z.array(ruleShape).max(50),
};
const createPlanBody = z.strictObject({ name: planFields.name, isDefault: planFields.isDefault.optional(), priceMinor: planFields.priceMinor.optional(), validityDays: planFields.validityDays.optional(), stackable: planFields.stackable.optional(), renewable: planFields.renewable.optional(), priority: planFields.priority.optional(), rules: planFields.rules.optional() });
const updatePlanBody = z.strictObject({ expectedVersion: z.number().int().min(1), name: planFields.name.optional(), isDefault: planFields.isDefault.optional(), priceMinor: planFields.priceMinor.optional(), validityDays: planFields.validityDays.optional(), stackable: planFields.stackable.optional(), renewable: planFields.renewable.optional(), priority: planFields.priority.optional(), rules: planFields.rules.optional() });
const payMethod = z.enum(['cash', 'upi', 'razorpay']);
const sellBody = z.strictObject({ planVersionId: z.uuid(), startAt: z.iso.datetime(), paymentMethod: payMethod });
const confirmUpiBody = z.strictObject({ utr: z.string().trim().transform((s) => s.toUpperCase()).pipe(z.string().regex(/^[A-Z0-9]{6,30}$/, 'utr must be 6 to 30 letters or digits')).optional(), notes: z.string().trim().max(500).optional() });
const versionedBody = z.strictObject({ expectedVersion: z.number().int().min(1), reason: z.string().trim().max(500).optional() });
const renewBody = z.strictObject({ expectedVersion: z.number().int().min(1), paymentMethod: payMethod.optional() });
/** U-3: scope and evidence are optional (the admin UI collects the mandate id and, optionally, the price the customer saw). */
const consentBody = z.strictObject({
  providerMandateId: z.string().trim().min(1).max(200),
  scope: z.string().trim().min(1).max(200).default('membership_renewal'),
  evidenceRef: z.string().trim().min(1).max(500).optional(),
  acknowledgedPriceMinor: z.string().regex(/^\d+$/).optional(),
  revoke: z.boolean().optional(),
});
const previewBody = z.strictObject({
  bookingContext: z.strictObject({ stationId: z.uuid(), players: z.number().int().min(1), gameId: z.uuid().optional(), accessoryId: z.uuid().optional(), startAt: z.iso.datetime(), durationMinutes: z.number().int().min(1) }),
});

type PlanRow = typeof membershipPlans.$inferSelect;
type VersionRow = typeof membershipVersions.$inferSelect;
type RuleRow = typeof membershipRules.$inferSelect;
type CustomerMembership = typeof customerMemberships.$inferSelect;

@Injectable()
export class MembershipsService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly audit: AuditService,
    private readonly clock: ClockService,
    private readonly evalSvc: MembershipEvalService,
    private readonly payments: PaymentsCoreService,
    private readonly ctx: BookingContextService,
    private readonly config: ConfigService,
    private readonly includedUsage: IncludedUsageService,
    @Inject(APP_CONFIG) private readonly appConfig: AppConfig,
  ) {}

  // ------------------------------------------------------------ plans

  private problems(raw: unknown) {
    const p = validateRules(raw);
    if (p.length) throw new AppException('INVALID_INPUT', 'The rule set is invalid', { fieldErrors: p.map((x) => ({ path: x.path, message: x.message, code: x.code })) });
  }

  private planOut(p: PlanRow, v: VersionRow, rules: RuleRow[]) {
    return {
      id: p.id, version: Number(p.version), name: p.name, isDefault: p.isDefault, active: p.active,
      planVersionId: v.id, versionNo: v.versionNo, priceMinor: String(v.priceMinor), validityDays: v.validityDays, stackable: v.stackable, renewable: v.renewable, priority: v.priority, effectiveAt: v.effectiveAt.toISOString(),
      rules: rules.sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id)).map((r) => ({ id: r.id, ruleKind: r.ruleKind, priority: r.priority, name: r.name, predicate: r.predicate, effect: r.effect, enabled: r.enabled })),
      archivedAt: p.deletedAt?.toISOString() ?? null, createdAt: p.createdAt.toISOString(), updatedAt: p.updatedAt.toISOString(),
    };
  }

  private async latest(r: Pick<Database, 'select'>, venueId: string, planId: string) {
    const [v] = await r.select().from(membershipVersions).where(and(eq(membershipVersions.venueId, venueId), eq(membershipVersions.planId, planId))).orderBy(desc(membershipVersions.versionNo)).limit(1);
    if (!v) throw new AppException('INTERNAL_ERROR', 'Plan has no version');
    const rules = await r.select().from(membershipRules).where(and(eq(membershipRules.venueId, venueId), eq(membershipRules.versionId, v.id)));
    return { v, rules };
  }

  private async insertVersion(tx: Tx, venue: VenueScope, actor: string, planId: string, versionNo: number, f: { priceMinor: string; validityDays: number | null; stackable: boolean; priority: number; renewable: boolean; rules: unknown[] }): Promise<{ v: VersionRow; rules: RuleRow[] }> {
    const [v] = await tx.insert(membershipVersions).values({ venueId: venue.id, planId, versionNo, priceMinor: Number(f.priceMinor), validityDays: f.validityDays, stackable: f.stackable, renewable: f.renewable, priority: f.priority, effectiveAt: this.clock.now(), createdBy: actor }).returning();
    const rules = f.rules.length
      ? await tx.insert(membershipRules).values((f.rules as Record<string, unknown>[]).map((r) => ({ venueId: venue.id, versionId: v!.id, name: (r['name'] as string | undefined) ?? null, ruleKind: r['ruleKind'] as string, priority: (r['priority'] as number | undefined) ?? 100, predicate: (r['predicate'] ?? { all: [] }) as never, effect: r['effect'] as never, enabled: (r['enabled'] as boolean | undefined) ?? true }))).returning()
      : [];
    return { v: v!, rules };
  }

  private checkPlanShape(f: { isDefault: boolean; priceMinor: string; validityDays: number | null }) {
    if (f.isDefault && (Number(f.priceMinor) !== 0 || f.validityDays !== null)) throw new AppException('INVALID_INPUT', 'The default plan must be free and open-ended', { fieldErrors: [{ path: 'isDefault', message: 'default plan needs priceMinor 0 and no validityDays', code: 'invalid' }] });
    if (!f.isDefault && Number(f.priceMinor) > 0 && f.validityDays === null) throw new AppException('INVALID_INPUT', 'A paid plan needs a validity period', { fieldErrors: [{ path: 'validityDays', message: 'required for paid plans', code: 'required' }] });
  }

  async createPlan(tx: Tx, venue: VenueScope, actor: string, raw: unknown) {
    const b = parseInput(createPlanBody, raw);
    const f = { isDefault: b.isDefault ?? false, priceMinor: b.priceMinor ?? '0', validityDays: b.validityDays ?? null, stackable: b.stackable ?? false, renewable: b.renewable ?? true, priority: b.priority ?? 100, rules: b.rules ?? [] };
    this.checkPlanShape(f);
    this.problems(f.rules);
    try {
      const [p] = await tx.insert(membershipPlans).values({ orgId: venue.orgId, venueId: venue.id, name: b.name, isDefault: f.isDefault }).returning();
      const { v, rules } = await this.insertVersion(tx, venue, actor, p!.id, 1, f);
      await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'membership_plan.created', entityType: 'membership_plan', entityId: p!.id, after: this.planOut(p!, v, rules) }, tx);
      return this.planOut(p!, v, rules);
    } catch (e) {
      if (e instanceof AppException) throw e;
      return mapDbError(e);
    }
  }

  async updatePlan(tx: Tx, venue: VenueScope, actor: string, id: string, raw: unknown) {
    const b = parseInput(updatePlanBody, raw);
    const [p] = await tx.select().from(membershipPlans).where(and(eq(membershipPlans.venueId, venue.id), eq(membershipPlans.id, id))).limit(1).for('no key update');
    if (!p) throw new AppException('NOT_FOUND', 'Membership plan not found');
    if (p.deletedAt) throw new AppException('RESOURCE_INACTIVE', 'This membership plan is archived; restore it first');
    assertVersion(Number(p.version), b.expectedVersion, 'membership plan');
    const cur = await this.latest(tx, venue.id, p.id);
    const f = {
      isDefault: b.isDefault ?? p.isDefault, priceMinor: b.priceMinor ?? String(cur.v.priceMinor), validityDays: b.validityDays !== undefined ? b.validityDays : cur.v.validityDays,
      stackable: b.stackable ?? cur.v.stackable, renewable: b.renewable ?? cur.v.renewable, priority: b.priority ?? cur.v.priority,
      rules: b.rules ?? cur.rules.map((r) => ({ name: r.name ?? undefined, ruleKind: r.ruleKind, priority: r.priority, predicate: r.predicate, effect: r.effect, enabled: r.enabled })),
    };
    this.checkPlanShape(f);
    if (b.rules) this.problems(b.rules);
    if (p.isDefault && !f.isDefault) throw new AppException('INVALID_TRANSITION', 'The default plan cannot be unset; make another plan the default by archiving this one is not allowed either');
    const same = (a: unknown, c: unknown) => canonicalJson(a) === canonicalJson(c);
    const ruleKey = (r: Record<string, unknown>) => canonicalJson({ name: r['name'] ?? null, ruleKind: r['ruleKind'], priority: r['priority'] ?? 100, predicate: r['predicate'] ?? { all: [] }, effect: r['effect'], enabled: r['enabled'] ?? true });
    const keys = (rs: unknown[]) => rs.map((r) => ruleKey(r as Record<string, unknown>)).sort();
    const versioned = !(Number(cur.v.priceMinor) === Number(f.priceMinor) && cur.v.validityDays === f.validityDays && cur.v.stackable === f.stackable && cur.v.renewable === f.renewable && cur.v.priority === f.priority
      && same(keys(cur.rules), keys(f.rules)));
    const planChanged = (b.name ?? p.name) !== p.name || f.isDefault !== p.isDefault;
    if (!versioned && !planChanged) return this.planOut(p, cur.v, cur.rules);
    try {
      // Versions are immutable: a changed price, validity, stacking, priority or rule set creates the next version; existing memberships keep theirs.
      const next = versioned ? await this.insertVersion(tx, venue, actor, p.id, cur.v.versionNo + 1, f) : cur;
      const [u] = await tx.update(membershipPlans).set({ name: b.name ?? p.name, isDefault: f.isDefault, version: sql`${membershipPlans.version} + 1`, updatedAt: this.clock.now() }).where(eq(membershipPlans.id, p.id)).returning();
      await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'membership_plan.updated', entityType: 'membership_plan', entityId: p.id, before: this.planOut(p, cur.v, cur.rules), after: this.planOut(u!, next.v, next.rules) }, tx);
      return this.planOut(u!, next.v, next.rules);
    } catch (e) {
      if (e instanceof AppException) throw e;
      return mapDbError(e);
    }
  }

  async archivePlan(tx: Tx, venue: VenueScope, actor: string, id: string, raw: unknown) {
    const b = parseInput(versionedBody, raw);
    const [p] = await tx.select().from(membershipPlans).where(and(eq(membershipPlans.venueId, venue.id), eq(membershipPlans.id, id))).limit(1).for('no key update');
    if (!p) throw new AppException('NOT_FOUND', 'Membership plan not found');
    const cur = await this.latest(tx, venue.id, p.id);
    if (p.deletedAt) return this.planOut(p, cur.v, cur.rules);
    assertVersion(Number(p.version), b.expectedVersion, 'membership plan');
    if (p.isDefault) throw new AppException('INVALID_TRANSITION', 'The default plan cannot be archived');
    const [u] = await tx.update(membershipPlans).set({ deletedAt: this.clock.now(), deletedBy: actor, version: sql`${membershipPlans.version} + 1`, updatedAt: this.clock.now() }).where(eq(membershipPlans.id, p.id)).returning();
    await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'membership_plan.archived', entityType: 'membership_plan', entityId: p.id, reason: b.reason ?? null }, tx);
    return this.planOut(u!, cur.v, cur.rules);
  }

  async restorePlan(tx: Tx, venue: VenueScope, actor: string, id: string, raw: unknown) {
    const b = parseInput(z.strictObject({ expectedVersion: z.number().int().min(1) }), raw);
    const [p] = await tx.select().from(membershipPlans).where(and(eq(membershipPlans.venueId, venue.id), eq(membershipPlans.id, id))).limit(1).for('no key update');
    if (!p) throw new AppException('NOT_FOUND', 'Membership plan not found');
    const cur = await this.latest(tx, venue.id, p.id);
    if (!p.deletedAt) return this.planOut(p, cur.v, cur.rules);
    assertVersion(Number(p.version), b.expectedVersion, 'membership plan');
    try {
      const [u] = await tx.update(membershipPlans).set({ deletedAt: null, deletedBy: null, version: sql`${membershipPlans.version} + 1`, updatedAt: this.clock.now() }).where(eq(membershipPlans.id, p.id)).returning();
      await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'membership_plan.restored', entityType: 'membership_plan', entityId: p.id }, tx);
      return this.planOut(u!, cur.v, cur.rules);
    } catch (e) {
      return mapDbError(e);
    }
  }

  async getPlan(venue: VenueScope, id: string) {
    const [p] = await this.db.select().from(membershipPlans).where(and(eq(membershipPlans.venueId, venue.id), eq(membershipPlans.id, id))).limit(1);
    if (!p) throw new AppException('NOT_FOUND', 'Membership plan not found');
    const { v, rules } = await this.latest(this.db, venue.id, p.id);
    return this.planOut(p, v, rules);
  }

  async listPlans(venue: VenueScope, q: { q?: string; status?: string; cursor?: string; limit?: unknown }) {
    const limit = parseLimit(q.limit);
    const cursor = decodeCursor(q.cursor);
    const status = q.status ?? 'active';
    if (!['active', 'archived', 'all'].includes(status)) throw new AppException('INVALID_INPUT', 'status must be active, archived or all', { fieldErrors: [{ path: 'status', message: 'invalid' }] });
    const where: (SQL | undefined)[] = [
      eq(membershipPlans.venueId, venue.id),
      status === 'active' ? isNull(membershipPlans.deletedAt) : status === 'archived' ? isNotNull(membershipPlans.deletedAt) : undefined,
      q.q ? ilike(membershipPlans.name, `%${q.q.replace(/[\\%_]/g, '\\$&')}%`) : undefined,
      cursor ? or(lt(membershipPlans.createdAt, new Date(cursor.t)), and(eq(membershipPlans.createdAt, new Date(cursor.t)), lt(membershipPlans.id, cursor.id))) : undefined,
    ];
    const rows = await this.db.select().from(membershipPlans).where(and(...where)).orderBy(desc(membershipPlans.createdAt), desc(membershipPlans.id)).limit(limit + 1);
    const items = rows.slice(0, limit);
    const out = [];
    for (const p of items) { const { v, rules } = await this.latest(this.db, venue.id, p.id); out.push(this.planOut(p, v, rules)); }
    const last = items[items.length - 1];
    return { items: out, nextCursor: rows.length > limit && last ? encodeCursor({ t: last.createdAt.toISOString(), id: last.id }) : null };
  }

  /** Explains a plan's effect on a booking context: applied/rejected rules, per-line allocations and earn progress rules. */
  async previewPlan(venue: VenueScope, planId: string, raw: unknown) {
    const b = parseInput(previewBody, raw).bookingContext;
    const [p] = await this.db.select().from(membershipPlans).where(and(eq(membershipPlans.venueId, venue.id), eq(membershipPlans.id, planId))).limit(1);
    if (!p) throw new AppException('NOT_FOUND', 'Membership plan not found');
    const { v, rules } = await this.latest(this.db, venue.id, p.id);
    const [pv] = await this.evalSvc.loadVersions(this.db, venue.id, [v.id]);
    const startAt = new Date(b.startAt);
    const val = await this.ctx.validate(this.db, venue, { stationId: b.stationId, gameId: b.gameId, accessoryId: b.accessoryId, players: b.players, startAt, durationMinutes: b.durationMinutes }, { admin: true });
    const tariff = await this.config.effectiveTariff(venue.id, this.clock.now(), this.db);
    const priced = priceBooking({ stationId: val.station.id, stationTypeId: val.station.typeId, gameId: val.game?.id, gameMode: val.game?.pricingMode, accessoryId: val.accessory?.id, accessoryMode: val.accessory?.pricingMode, players: b.players, durationMinutes: b.durationMinutes, tariff: tariff?.lines ?? [] });
    const rc: ResourceContext = { stationId: val.station.id, stationTypeId: val.station.typeId, gameId: val.game?.id ?? null, accessoryId: val.accessory?.id ?? null, players: b.players, startAt, durationMinutes: b.durationMinutes };
    const ectx = toEvalContext(rc, venue.timezone);
    const current = await this.evalSvc.currentVersions(this.db, venue.id, this.clock.now());
    // Hypothetical holder whose membership covers the whole interval.
    const access = evaluateAccess(ectx, [{ membershipId: 'preview', startsAt: new Date(startAt.getTime() - DAY_MS), endsAt: null, version: pv! }], current);
    const lines = priced.lines.map((l, i) => ({ lineNo: i + 1, kind: l.kind, amountMinor: l.amountMinor }));
    const benefits = access.allowed ? applyBenefits(lines, [pv!], ectx) : applyBenefits(lines, [], ectx);
    const termEnd = v.validityDays ? new Date(startAt.getTime() - DAY_MS + v.validityDays * DAY_MS) : null;
    const inc = access.allowed ? this.includedUsage.previewFor(pv!, ectx, b.durationMinutes, new Date(startAt.getTime() - DAY_MS), termEnd) : { allocations: [], coveredMinutes: 0, availability: [] };
    return {
      planId: p.id, planVersionId: v.id, versionNo: v.versionNo, assumes: 'the membership covers the whole interval',
      access, appliedRules: benefits.trace.filter((t) => t.outcome === 'applied'), rejectedRules: benefits.trace.filter((t) => t.outcome === 'rejected'), trace: benefits.trace,
      lines: benefits.lines.map((l) => ({ ...l, original: moneyOut(l.originalMinor, venue.currency), payable: moneyOut(l.payableMinor, venue.currency), discount: moneyOut(l.discountMinor, venue.currency) })),
      total: moneyOut(benefits.totalPayableMinor, venue.currency), originalTotal: moneyOut(lines.reduce((s, l) => s + l.amountMinor, 0), venue.currency),
      progress: rules.filter((r) => r.ruleKind === 'earn').map((r) => ({ ruleId: r.id, ...(r.effect as object), note: 'progress windows anchor at the first eligible credit and never overlap' })),
      included: { coveredMinutes: inc.coveredMinutes, allocations: inc.allocations.map((a) => ({ ruleId: a.ruleId, unit: a.unit, amount: a.amount, coveredMinutes: a.coveredMinutes })), availability: inc.availability.map(({ membershipId: _m, ...x }) => x), note: 'assumes a fresh term with nothing used yet; U-5 default pending owner confirmation' },
      expiry: v.validityDays ? { validityDays: v.validityDays } : null,
    };
  }

  // ------------------------------------------------------------ customer memberships

  private effectiveState(m: CustomerMembership, now: Date): 'upcoming' | 'active' | 'expired' | 'cancelled' | 'pending_payment' {
    if (m.state === 'cancelled' || m.state === 'pending_payment') return m.state;
    if (m.endsAt && m.endsAt <= now) return 'expired';
    return m.startsAt > now ? 'upcoming' : 'active';
  }

  private async out(r: Pick<Database, 'select'>, venue: VenueScope, m: CustomerMembership) {
    const [row] = await r.select({ v: membershipVersions, name: membershipPlans.name, planId: membershipPlans.id }).from(membershipVersions)
      .innerJoin(membershipPlans, and(eq(membershipPlans.venueId, membershipVersions.venueId), eq(membershipPlans.id, membershipVersions.planId))).where(eq(membershipVersions.id, m.versionId)).limit(1);
    return {
      id: m.id, version: Number(m.version), customerId: m.customerId, planId: row?.planId ?? null, planName: row?.name ?? null, planVersionId: m.versionId, versionNo: row?.v.versionNo ?? null,
      priceMinor: String(row?.v.priceMinor ?? 0), isDefaultPlan: m.isDefaultPlan, state: this.effectiveState(m, this.clock.now()), storedState: m.state,
      startsAt: m.startsAt.toISOString(), endsAt: m.endsAt?.toISOString() ?? null, renewalConsentId: m.renewalConsentId, createdAt: m.createdAt.toISOString(), updatedAt: m.updatedAt.toISOString(),
      priceCurrency: venue.currency, expiresAt: m.endsAt?.toISOString() ?? null, expiringToday: this.expiringToday(venue, m), autopayEnabled: this.appConfig.autopayEnabled && m.renewalConsentId !== null,
    };
  }

  /** A live paid term whose end falls later today (venue time zone). */
  private expiringToday(venue: VenueScope, m: CustomerMembership): boolean {
    const now = this.clock.now();
    if (m.isDefaultPlan || !m.endsAt || !['upcoming', 'active'].includes(m.state)) return false;
    return m.endsAt > now && m.endsAt <= localDayEnd(now, venue.timezone, 0);
  }

  private async customerOrThrow(r: Pick<Database, 'select'>, venueId: string, id: string) {
    const [c] = await r.select({ id: customers.id }).from(customers).where(and(eq(customers.venueId, venueId), eq(customers.id, id), isNull(customers.deletedAt))).limit(1);
    if (!c) throw new AppException('NOT_FOUND', 'Customer not found');
  }

  async listCustomerMemberships(venue: VenueScope, customerId: string, q: { cursor?: string; limit?: unknown }) {
    await this.customerOrThrow(this.db, venue.id, customerId);
    const limit = parseLimit(q.limit);
    const cursor = decodeCursor(q.cursor);
    const rows = await this.db.select().from(customerMemberships).where(and(eq(customerMemberships.venueId, venue.id), eq(customerMemberships.customerId, customerId),
      cursor ? or(lt(customerMemberships.createdAt, new Date(cursor.t)), and(eq(customerMemberships.createdAt, new Date(cursor.t)), lt(customerMemberships.id, cursor.id))) : undefined))
      .orderBy(desc(customerMemberships.createdAt), desc(customerMemberships.id)).limit(limit + 1);
    const items = rows.slice(0, limit);
    const last = items[items.length - 1];
    return { items: await Promise.all(items.map((m) => this.out(this.db, venue, m))), nextCursor: rows.length > limit && last ? encodeCursor({ t: last.createdAt.toISOString(), id: last.id }) : null };
  }

  /** Venue-wide membership list. `status` is the derived state, matching what each item reports. */
  async listMemberships(venue: VenueScope, q: { status?: string; planId?: string; customerId?: string; expiringWithinDays?: string; cursor?: string; limit?: unknown }) {
    const limit = parseLimit(q.limit);
    const cursor = decodeCursor(q.cursor);
    const now = this.clock.now();
    const states = ['upcoming', 'active', 'expired', 'cancelled', 'pending_payment'];
    if (q.status && !states.includes(q.status)) throw new AppException('INVALID_INPUT', 'Unknown membership status', { fieldErrors: [{ path: 'status', message: `must be one of ${states.join(', ')}` }] });
    const uuidOk = (v: string | undefined, name: string) => {
      if (v !== undefined && !z.uuid().safeParse(v).success) throw new AppException('INVALID_INPUT', `${name} must be a UUID`, { fieldErrors: [{ path: name, message: 'invalid' }] });
      return v;
    };
    let expiringDays: number | undefined;
    if (q.expiringWithinDays !== undefined) {
      expiringDays = Number(q.expiringWithinDays);
      if (!Number.isInteger(expiringDays) || expiringDays < 0 || expiringDays > 366) throw new AppException('INVALID_INPUT', 'expiringWithinDays must be 0..366 (0 = ends today)', { fieldErrors: [{ path: 'expiringWithinDays', message: 'must be an integer 0..366' }] });
    }
    const live = and(sql`${customerMemberships.state} not in ('cancelled', 'pending_payment')`);
    const derived: Record<string, SQL | undefined> = {
      cancelled: eq(customerMemberships.state, 'cancelled'),
      pending_payment: eq(customerMemberships.state, 'pending_payment'),
      expired: and(live, isNotNull(customerMemberships.endsAt), lte(customerMemberships.endsAt, now)),
      upcoming: and(live, gt(customerMemberships.startsAt, now), or(isNull(customerMemberships.endsAt), gt(customerMemberships.endsAt, now))),
      active: and(live, lte(customerMemberships.startsAt, now), or(isNull(customerMemberships.endsAt), gt(customerMemberships.endsAt, now))),
    };
    const planId = uuidOk(q.planId, 'planId');
    const customerId = uuidOk(q.customerId, 'customerId');
    const rows = await this.db
      .select({ m: customerMemberships, customerName: customers.displayName })
      .from(customerMemberships)
      .innerJoin(customers, and(eq(customers.venueId, customerMemberships.venueId), eq(customers.id, customerMemberships.customerId)))
      .innerJoin(membershipVersions, eq(membershipVersions.id, customerMemberships.versionId))
      .where(and(
        eq(customerMemberships.venueId, venue.id),
        q.status ? derived[q.status] : undefined,
        planId ? eq(membershipVersions.planId, planId) : undefined,
        customerId ? eq(customerMemberships.customerId, customerId) : undefined,
        expiringDays !== undefined ? and(derived['active'], isNotNull(customerMemberships.endsAt), lte(customerMemberships.endsAt, expiringDays === 0 ? localDayEnd(now, venue.timezone, 0) : new Date(now.getTime() + expiringDays * DAY_MS))) : undefined,
        cursor ? or(lt(customerMemberships.createdAt, new Date(cursor.t)), and(eq(customerMemberships.createdAt, new Date(cursor.t)), lt(customerMemberships.id, cursor.id))) : undefined,
      ))
      .orderBy(desc(customerMemberships.createdAt), desc(customerMemberships.id))
      .limit(limit + 1);
    const items = rows.slice(0, limit);
    const last = items[items.length - 1];
    return {
      items: await Promise.all(items.map(async ({ m, customerName }) => ({ ...(await this.out(this.db, venue, m)), customerName }))),
      nextCursor: rows.length > limit && last ? encodeCursor({ t: last.m.createdAt.toISOString(), id: last.m.id }) : null,
    };
  }

  /** Membership detail: purchased plan version snapshot, benefit usage for the term, and the active autopay consent. */
  async getMembership(venue: VenueScope, id: string) {
    const [m] = await this.db.select().from(customerMemberships).where(and(eq(customerMemberships.venueId, venue.id), eq(customerMemberships.id, id))).limit(1);
    if (!m) throw new AppException('NOT_FOUND', 'Membership not found');
    const base = await this.out(this.db, venue, m);
    const [c] = await this.db.select({ name: customers.displayName }).from(customers).where(and(eq(customers.venueId, venue.id), eq(customers.id, m.customerId))).limit(1);
    const [row] = await this.db.select({ v: membershipVersions, p: membershipPlans }).from(membershipVersions)
      .innerJoin(membershipPlans, and(eq(membershipPlans.venueId, membershipVersions.venueId), eq(membershipPlans.id, membershipVersions.planId))).where(eq(membershipVersions.id, m.versionId)).limit(1);
    const rules = await this.db.select().from(membershipRules).where(eq(membershipRules.versionId, m.versionId));
    const ruleKind = new Map(rules.map((r) => [r.id, r.ruleKind]));
    const progress = rules.length
      ? await this.db.select().from(benefitProgress).where(and(
        eq(benefitProgress.venueId, venue.id), eq(benefitProgress.customerId, m.customerId), inArray(benefitProgress.membershipRuleId, rules.map((r) => r.id)),
        lt(benefitProgress.windowStart, m.endsAt ?? new Date(8.64e15)), gt(benefitProgress.windowEnd, m.startsAt),
      )).orderBy(benefitProgress.windowStart)
      : [];
    // Included minutes/sessions of this term: reserved by open bookings, used = consumed plus forfeited (a confirmed no-show still counts).
    const inc = await this.db.select({ ruleId: includedUsage.ruleId, unit: includedUsage.unit, state: includedUsage.state, amount: sql<number>`sum(${includedUsage.amount})::int` }).from(includedUsage)
      .where(and(eq(includedUsage.venueId, venue.id), eq(includedUsage.membershipId, m.id))).groupBy(includedUsage.ruleId, includedUsage.unit, includedUsage.state);
    const included = new Map<string, { ruleId: string; unit: string; reserved: number; used: number }>();
    for (const r of inc) {
      const k = `${r.ruleId}:${r.unit}`;
      const e = included.get(k) ?? { ruleId: r.ruleId, unit: r.unit, reserved: 0, used: 0 };
      if (r.state === 'reserved') e.reserved += r.amount;
      if (r.state === 'consumed' || r.state === 'forfeited') e.used += r.amount;
      included.set(k, e);
    }
    let consent: ReturnType<MembershipsService['consentOut']> | null = null;
    if (m.renewalConsentId) {
      const [rc] = await this.db.select().from(renewalConsents).where(and(eq(renewalConsents.venueId, venue.id), eq(renewalConsents.id, m.renewalConsentId))).limit(1);
      if (rc && !rc.revokedAt) consent = this.consentOut(rc);
    }
    const v = row!.v;
    return {
      ...base, customerName: c?.name ?? '',
      plan: {
        planId: row!.p.id, name: row!.p.name, planVersionId: v.id, versionNo: v.versionNo, priceMinor: String(v.priceMinor), validityDays: v.validityDays, stackable: v.stackable, priority: v.priority, effectiveAt: v.effectiveAt.toISOString(),
        rules: [...rules].sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id)).map((r) => ({ id: r.id, ruleKind: r.ruleKind, priority: r.priority, predicate: r.predicate, effect: r.effect, enabled: r.enabled })),
      },
      benefitUsage: {
        windows: progress.map((p) => ({ ruleId: p.membershipRuleId!, ruleKind: ruleKind.get(p.membershipRuleId!) ?? 'earn', windowStart: p.windowStart.toISOString(), windowEnd: p.windowEnd.toISOString(), paidMinutes: p.paidMinutes })),
        paidMinutesTotal: progress.reduce((s, p) => s + p.paidMinutes, 0),
        included: [...included.values()],
      },
      autopayConsent: consent,
    };
  }

  /** Sells a membership term. Paid terms are `pending_payment` until the gateway captures (or cash is recorded immediately). */
  private async sell(tx: Tx, venue: VenueScope, actor: string, customerId: string, v: VersionRow, startAt: Date, method: 'cash' | 'upi' | 'razorpay', action: string): Promise<CustomerMembership> {
    assertPaymentMethodEnabled(this.appConfig, method);
    const now = this.clock.now();
    const price = Number(v.priceMinor);
    const endsAt = v.validityDays ? new Date(startAt.getTime() + v.validityDays * DAY_MS) : null;
    const paidNow = price === 0 || method === 'cash';
    const [m] = await tx.insert(customerMemberships).values({ venueId: venue.id, customerId, versionId: v.id, isDefaultPlan: false, startsAt: startAt, endsAt, state: paidNow ? (startAt > now ? 'upcoming' : 'active') : 'pending_payment' }).returning();
    if (price > 0 && method === 'cash') await this.payments.recordCash(tx, venue, actor, { membershipId: m!.id }, price);
    if (!paidNow && method === 'upi') {
      // Manual UPI: the term stays pending (no benefits) until an admin confirms the transfer with its UTR.
      await tx.insert(attentionCases).values({ venueId: venue.id, membershipId: m!.id, kind: 'membership_upi_unconfirmed', dedupeKey: `membership_upi_unconfirmed:${m!.id}`, reason: 'UPI membership payment is waiting for admin confirmation (enter the UTR)' }).onConflictDoNothing();
    }
    await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action, entityType: 'customer_membership', entityId: m!.id, after: { customerId, planVersionId: v.id, startsAt: startAt, endsAt, priceMinor: price, method } }, tx);
    return m!;
  }

  private async sellable(tx: Tx, venue: VenueScope, versionId: string): Promise<VersionRow> {
    const [row] = await tx.select({ v: membershipVersions, p: membershipPlans }).from(membershipVersions)
      .innerJoin(membershipPlans, and(eq(membershipPlans.venueId, membershipVersions.venueId), eq(membershipPlans.id, membershipVersions.planId)))
      .where(and(eq(membershipVersions.venueId, venue.id), eq(membershipVersions.id, versionId))).limit(1);
    if (!row) throw new AppException('NOT_FOUND', 'Plan version not found');
    if (row.p.deletedAt || !row.p.active) throw new AppException('RESOURCE_INACTIVE', 'This membership plan is archived');
    if (row.p.isDefault) throw new AppException('INVALID_TRANSITION', 'The default plan is assigned automatically and cannot be sold');
    const latest = await this.latest(tx, venue.id, row.p.id);
    if (latest.v.id !== row.v.id) throw new AppException('VERSION_CONFLICT', 'A newer plan version exists; sell the latest version', { details: { currentPlanVersionId: latest.v.id } });
    return row.v;
  }

  async createCustomerMembership(tx: Tx, venue: VenueScope, actor: string, customerId: string, raw: unknown) {
    const b = parseInput(sellBody, raw);
    // Serialize sales per customer so overlapping duplicate terms cannot be created concurrently.
    const [c] = await tx.select({ id: customers.id }).from(customers).where(and(eq(customers.venueId, venue.id), eq(customers.id, customerId), isNull(customers.deletedAt))).limit(1).for('no key update');
    if (!c) throw new AppException('NOT_FOUND', 'Customer not found');
    const v = await this.sellable(tx, venue, b.planVersionId);
    const startAt = new Date(b.startAt);
    if (startAt.getTime() < this.clock.now().getTime() - SKEW_MS) throw new AppException('INVALID_INTERVAL', 'A membership cannot start in the past');
    const endsAt = v.validityDays ? new Date(startAt.getTime() + v.validityDays * DAY_MS) : null;
    await this.assertNoOverlap(tx, venue.id, customerId, v.planId, startAt, endsAt);
    return this.out(tx, venue, await this.sell(tx, venue, actor, customerId, v, startAt, b.paymentMethod, 'membership.sold'));
  }

  private async assertNoOverlap(tx: Tx, venueId: string, customerId: string, planId: string, startAt: Date, endsAt: Date | null): Promise<void> {
    const mine = await tx.select({ m: customerMemberships }).from(customerMemberships).innerJoin(membershipVersions, eq(membershipVersions.id, customerMemberships.versionId))
      .where(and(eq(customerMemberships.venueId, venueId), eq(customerMemberships.customerId, customerId), eq(membershipVersions.planId, planId), inArray(customerMemberships.state, ['upcoming', 'active', 'pending_payment'])));
    for (const { m } of mine) {
      const overlap = m.startsAt < (endsAt ?? new Date(8.64e15)) && (m.endsAt === null || m.endsAt > startAt);
      if (overlap) throw new AppException('INVALID_TRANSITION', 'The customer already holds this plan for an overlapping period; renew the existing term instead', { details: { membershipId: m.id } });
    }
  }

  private async lockMembership(tx: Tx, venueId: string, id: string): Promise<CustomerMembership> {
    const [m] = await tx.select().from(customerMemberships).where(and(eq(customerMemberships.venueId, venueId), eq(customerMemberships.id, id))).limit(1).for('no key update');
    if (!m) throw new AppException('NOT_FOUND', 'Membership not found');
    return m;
  }

  async renew(tx: Tx, venue: VenueScope, actor: string, id: string, raw: unknown) {
    const b = parseInput(renewBody, raw);
    const m = await this.lockMembership(tx, venue.id, id);
    assertVersion(Number(m.version), b.expectedVersion, 'membership');
    if (m.isDefaultPlan || m.endsAt === null) throw new AppException('INVALID_TRANSITION', 'Only a paid, fixed-term membership can be renewed');
    if (m.state === 'cancelled' || m.state === 'pending_payment') throw new AppException('INVALID_TRANSITION', `A ${m.state} membership cannot be renewed`);
    const [cur] = await tx.select().from(membershipVersions).where(eq(membershipVersions.id, m.versionId)).limit(1);
    const latest = await this.latest(tx, venue.id, cur!.planId);
    if (!latest.v.renewable) throw new AppException('INVALID_TRANSITION', 'This membership plan is not renewable');
    const [plan] = await tx.select().from(membershipPlans).where(eq(membershipPlans.id, cur!.planId)).limit(1);
    if (plan!.deletedAt) throw new AppException('RESOURCE_INACTIVE', 'This membership plan is archived');
    const startAt = m.endsAt > this.clock.now() ? m.endsAt : this.clock.now();
    await this.assertNoOverlap(tx, venue.id, m.customerId, cur!.planId, startAt, latest.v.validityDays ? new Date(startAt.getTime() + latest.v.validityDays * DAY_MS) : null);
    // A renewal is a NEW term on the latest plan version (immutable versions); the old term is untouched.
    const next = await this.sell(tx, venue, actor, m.customerId, latest.v, startAt, b.paymentMethod ?? 'cash', 'membership.renewed');
    await tx.update(customerMemberships).set({ version: sql`${customerMemberships.version} + 1`, updatedAt: this.clock.now() }).where(eq(customerMemberships.id, m.id));
    return this.out(tx, venue, next);
  }

  async cancelRenewal(tx: Tx, venue: VenueScope, actor: string, id: string, raw: unknown) {
    const b = parseInput(z.strictObject({ expectedVersion: z.number().int().min(1) }), raw);
    const m = await this.lockMembership(tx, venue.id, id);
    if (!m.renewalConsentId) return this.out(tx, venue, m); // idempotent: nothing to cancel
    assertVersion(Number(m.version), b.expectedVersion, 'membership');
    const now = this.clock.now();
    await tx.update(renewalConsents).set({ revokedAt: now, updatedAt: now }).where(and(eq(renewalConsents.id, m.renewalConsentId), isNull(renewalConsents.revokedAt)));
    const [u] = await tx.update(customerMemberships).set({ renewalConsentId: null, version: sql`${customerMemberships.version} + 1`, updatedAt: now }).where(eq(customerMemberships.id, m.id)).returning();
    await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'membership.renewal_cancelled', entityType: 'customer_membership', entityId: m.id, after: { paidTermEndsAt: m.endsAt } }, tx);
    return this.out(tx, venue, u!);
  }

  /**
   * An admin confirms that a UPI transfer for a membership arrived. The UTR is mandatory and unique per venue across bookings and memberships
   * (one unique index on payments); benefits start only now. Repeating the same UTR is idempotent.
   */
  async confirmUpi(tx: Tx, venue: VenueScope, actor: string, id: string, raw: unknown) {
    const b = parseInput(confirmUpiBody, raw);
    const duplicate = () => new AppException('DUPLICATE_UTR', 'This UTR was already used for another payment', { fieldErrors: [{ path: 'utr', message: 'already used', code: 'duplicate_utr' }] });
    const m = await this.lockMembership(tx, venue.id, id);
    if (m.state !== 'pending_payment') {
      const [prev] = await tx.select({ id: payments.id }).from(payments).where(and(eq(payments.venueId, venue.id), eq(payments.membershipId, m.id), eq(payments.method, 'upi'), b.utr ? eq(payments.utr, b.utr) : sql`false`, eq(payments.state, 'captured'))).limit(1);
      if (prev) return this.out(tx, venue, m);
      throw new AppException('INVALID_TRANSITION', `A ${m.state} membership has no payment to confirm`, { details: { state: m.state } });
    }
    if (b.utr) {
      const [dup] = await tx.select({ id: payments.id }).from(payments).where(and(eq(payments.venueId, venue.id), eq(payments.utr, b.utr))).limit(1);
      if (dup) throw duplicate();
    }
    const [row] = await tx.select({ price: membershipVersions.priceMinor }).from(membershipVersions).where(eq(membershipVersions.id, m.versionId)).limit(1);
    try {
      // A savepoint keeps the transaction usable when two admins race on the same UTR.
      await tx.transaction((sp) => this.payments.recordUpi(sp, venue, actor, { membershipId: m.id }, Number(row!.price), b.utr ?? null, b.notes ?? null));
    } catch (e) {
      if (pgCode(e) === '23505' && pgConstraint(e) === 'payments_venue_utr_uq') throw duplicate();
      throw e;
    }
    const now = this.clock.now();
    // The paid term starts when the money is confirmed: a term whose start already passed moves forward by the delay, keeping its length.
    if (m.startsAt < now) {
      const shift = now.getTime() - m.startsAt.getTime();
      await tx.update(customerMemberships).set({ startsAt: now, endsAt: m.endsAt ? new Date(m.endsAt.getTime() + shift) : null, updatedAt: now }).where(eq(customerMemberships.id, m.id));
    }
    await this.activateAfterPayment(tx, venue.id, m.id);
    await tx.update(attentionCases).set({ state: 'resolved', resolution: 'payment_confirmed', resolvedBy: actor, resolvedAt: now, version: sql`${attentionCases.version} + 1`, updatedAt: now })
      .where(and(eq(attentionCases.membershipId, m.id), eq(attentionCases.kind, 'membership_upi_unconfirmed'), eq(attentionCases.state, 'open')));
    await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'membership.payment_confirmed', entityType: 'customer_membership', entityId: m.id, after: { utr: b.utr ?? null, notes: b.notes ?? null, amountMinor: Number(row!.price) } }, tx);
    return this.out(tx, venue, await this.lockMembership(tx, venue.id, m.id));
  }

  /** Abandons an unpaid (pending_payment) term, for example a UPI sale whose transfer never arrived. Frees the plan for a new sale and closes the case. */
  async cancelPending(tx: Tx, venue: VenueScope, actor: string, id: string, raw: unknown) {
    const b = parseInput(z.strictObject({ reason: z.string().trim().max(500).optional() }), raw);
    const m = await this.lockMembership(tx, venue.id, id);
    if (m.state === 'cancelled') return this.out(tx, venue, m); // idempotent
    if (m.state !== 'pending_payment') throw new AppException('INVALID_TRANSITION', `A ${m.state} membership has no pending payment to cancel`, { details: { state: m.state } });
    const [paid] = await tx.select({ id: payments.id }).from(payments).where(and(eq(payments.venueId, venue.id), eq(payments.membershipId, m.id), eq(payments.state, 'captured'))).limit(1);
    if (paid) throw new AppException('INVALID_TRANSITION', 'A captured payment exists for this membership', { details: { paymentId: paid.id } });
    const now = this.clock.now();
    const [u] = await tx.update(customerMemberships).set({ state: 'cancelled', version: sql`${customerMemberships.version} + 1`, updatedAt: now }).where(eq(customerMemberships.id, m.id)).returning();
    await tx.update(attentionCases).set({ state: 'resolved', resolution: 'cancelled', resolvedBy: actor, resolvedAt: now, version: sql`${attentionCases.version} + 1`, updatedAt: now })
      .where(and(eq(attentionCases.membershipId, m.id), eq(attentionCases.kind, 'membership_upi_unconfirmed'), eq(attentionCases.state, 'open')));
    await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'membership.pending_cancelled', entityType: 'customer_membership', entityId: m.id, after: { reason: b.reason ?? null } }, tx);
    return this.out(tx, venue, u!);
  }

  /** Auto-renewal consent is only valid with a provider mandate id and evidence; it can be revoked. */
  async recordConsent(tx: Tx, venue: VenueScope, actor: string, id: string, raw: unknown) {
    const b = parseInput(consentBody, raw);
    if (!this.appConfig.autopayEnabled && !b.revoke) throw new AppException('AUTOPAY_DISABLED', 'Automatic renewal is turned off; renewals are reminders in Attention Needed');
    const m = await this.lockMembership(tx, venue.id, id);
    if (m.isDefaultPlan || m.endsAt === null) throw new AppException('INVALID_TRANSITION', 'Renewal consent applies to paid, fixed-term memberships only');
    const now = this.clock.now();
    const [existing] = await tx.select().from(renewalConsents).where(eq(renewalConsents.providerMandateId, b.providerMandateId)).limit(1);
    if (existing && (existing.venueId !== venue.id || existing.customerId !== m.customerId)) throw new AppException('INVALID_INPUT', 'This provider mandate belongs to another customer', { fieldErrors: [{ path: 'providerMandateId', message: 'already in use', code: 'duplicate' }] });
    if (b.revoke) {
      if (!existing) throw new AppException('NOT_FOUND', 'Consent not found');
      const [c] = await tx.update(renewalConsents).set({ revokedAt: existing.revokedAt ?? now, updatedAt: now }).where(eq(renewalConsents.id, existing.id)).returning();
      await tx.update(customerMemberships).set({ renewalConsentId: null, version: sql`${customerMemberships.version} + 1`, updatedAt: now }).where(and(eq(customerMemberships.id, m.id), eq(customerMemberships.renewalConsentId, existing.id)));
      await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'membership.consent_revoked', entityType: 'renewal_consent', entityId: c!.id }, tx);
      return this.consentOut(c!);
    }
    // The renewal price is the newest version of the plan (what autopay charges). The consent is bound to that version and price.
    const [cur] = await tx.select().from(membershipVersions).where(eq(membershipVersions.id, m.versionId)).limit(1);
    const [latest] = await tx.select().from(membershipVersions).where(eq(membershipVersions.planId, cur!.planId)).orderBy(desc(membershipVersions.versionNo)).limit(1);
    if (!latest!.renewable) throw new AppException('INVALID_TRANSITION', 'This membership plan is not renewable; autopay cannot be enrolled');
    if (b.acknowledgedPriceMinor !== undefined && b.acknowledgedPriceMinor !== String(latest!.priceMinor)) {
      throw new AppException('INVALID_INPUT', 'The renewal price changed; show the customer the current price and ask again', { fieldErrors: [{ path: 'acknowledgedPriceMinor', message: `current renewal price is ${latest!.priceMinor}`, code: 'price_changed' }] });
    }
    const binding = { planVersionId: latest!.id, consentedPriceMinor: Number(latest!.priceMinor) };
    if (existing?.revokedAt) throw new AppException('INVALID_TRANSITION', 'This mandate was revoked; obtain a new provider mandate');
    const c = existing
      ? (await tx.update(renewalConsents).set({ ...binding, consentAt: now, updatedAt: now }).where(eq(renewalConsents.id, existing.id)).returning())[0]!
      : (await tx.insert(renewalConsents).values({ venueId: venue.id, customerId: m.customerId, providerMandateId: b.providerMandateId, scope: b.scope, consentAt: now, evidenceRef: b.evidenceRef ?? `admin:${actor}`, ...binding }).returning())[0]!;
    await tx.update(customerMemberships).set({ renewalConsentId: c.id, version: sql`${customerMemberships.version} + 1`, updatedAt: now }).where(eq(customerMemberships.id, m.id));
    await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'membership.consent_recorded', entityType: 'renewal_consent', entityId: c.id, after: { scope: b.scope, membershipId: m.id, planVersionId: binding.planVersionId, consentedPriceMinor: binding.consentedPriceMinor } }, tx);
    return this.consentOut(c);
  }

  private consentOut(c: typeof renewalConsents.$inferSelect) {
    return { id: c.id, customerId: c.customerId, providerMandateId: c.providerMandateId, scope: c.scope, consentAt: c.consentAt.toISOString(), revokedAt: c.revokedAt?.toISOString() ?? null, evidenceRef: c.evidenceRef, planVersionId: c.planVersionId, consentedPrice: c.consentedPriceMinor === null ? null : String(c.consentedPriceMinor) };
  }

  /** Called when a gateway payment for a membership is captured. Idempotent. */
  async activateAfterPayment(tx: Tx, venueId: string, membershipId: string): Promise<void> {
    const m = await this.lockMembership(tx, venueId, membershipId);
    if (m.state !== 'pending_payment') return;
    const now = this.clock.now();
    await tx.update(customerMemberships).set({ state: m.startsAt > now ? 'upcoming' : 'active', version: sql`${customerMemberships.version} + 1`, updatedAt: now }).where(eq(customerMemberships.id, m.id));
  }
}
