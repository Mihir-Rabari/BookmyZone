import { Injectable } from '@nestjs/common';
import { and, desc, eq, gt, inArray, isNull, lt, or } from 'drizzle-orm';
import type { VenueScope } from '../../common/auth/principal';
import { ClockService } from '../../common/clock';
import type { Tx } from '../../common/db/tx';
import { AppException } from '../../common/errors/app-exception';
import { customerMemberships, membershipPlans, membershipRules, membershipVersions } from '../../db/schema';
import type { Reader } from '../bookings/booking-context.service';
import type { EvalContext, Predicate } from '../benefits/predicate';
import { chooseBenefits, evaluateAccess, type AccessResult, type ChosenBenefits, type HeldMembership, type PlanVersionRules, type PriceLineIn, type RuleDef } from '../benefits/rule-engine';

/** States that can grant benefits. `cancelled`, `expired` and `pending_payment` never do. */
const LIVE_MEMBERSHIP_STATES = ['upcoming', 'active'] as const;

export interface ResourceContext {
  stationId: string;
  stationTypeId: string;
  gameId: string | null;
  accessoryId: string | null;
  players: number;
  startAt: Date;
  durationMinutes: number;
}

export function toEvalContext(c: ResourceContext, timezone: string): EvalContext {
  return { ...c, endAt: new Date(c.startAt.getTime() + c.durationMinutes * 60_000), timezone };
}

/** Read side of memberships used by quoting, booking, shift and preview. Pure DB reads plus the default-plan assignment. */
@Injectable()
export class MembershipEvalService {
  constructor(private readonly clock: ClockService) {}

  async loadVersions(r: Reader, venueId: string, versionIds: string[]): Promise<PlanVersionRules[]> {
    if (versionIds.length === 0) return [];
    const vs = await r
      .select({ v: membershipVersions, planName: membershipPlans.name })
      .from(membershipVersions)
      .innerJoin(membershipPlans, and(eq(membershipPlans.venueId, membershipVersions.venueId), eq(membershipPlans.id, membershipVersions.planId)))
      .where(and(eq(membershipVersions.venueId, venueId), inArray(membershipVersions.id, versionIds)));
    return this.attachRules(r, venueId, vs.map((x) => ({ ...x.v, planName: x.planName })));
  }

  private async attachRules(r: Reader, venueId: string, vs: (typeof membershipVersions.$inferSelect & { planName: string })[]): Promise<PlanVersionRules[]> {
    if (vs.length === 0) return [];
    const rules = await r.select().from(membershipRules).where(and(eq(membershipRules.venueId, venueId), inArray(membershipRules.versionId, vs.map((v) => v.id))));
    return vs.map((v) => ({
      versionId: v.id, planId: v.planId, planName: v.planName, versionNo: v.versionNo, stackable: v.stackable, priority: v.priority,
      rules: rules.filter((x) => x.versionId === v.id).map((x): RuleDef => ({ id: x.id, ruleKind: x.ruleKind as RuleDef['ruleKind'], priority: x.priority, predicate: x.predicate as Predicate, effect: x.effect as Record<string, unknown>, enabled: x.enabled })),
    }));
  }

  /** Latest effective version of every active, non-archived plan (defines which resources are exclusive). */
  async currentVersions(r: Reader, venueId: string, at: Date): Promise<PlanVersionRules[]> {
    const rows = await r
      .select({ v: membershipVersions, planName: membershipPlans.name })
      .from(membershipVersions)
      .innerJoin(membershipPlans, and(eq(membershipPlans.venueId, membershipVersions.venueId), eq(membershipPlans.id, membershipVersions.planId)))
      .where(and(eq(membershipVersions.venueId, venueId), isNull(membershipPlans.deletedAt), eq(membershipPlans.active, true), lt(membershipVersions.effectiveAt, new Date(at.getTime() + 1))))
      .orderBy(membershipVersions.planId, desc(membershipVersions.versionNo));
    const latest = new Map<string, (typeof rows)[number]>();
    for (const row of rows) if (!latest.has(row.v.planId)) latest.set(row.v.planId, row);
    return this.attachRules(r, venueId, [...latest.values()].map((x) => ({ ...x.v, planName: x.planName })));
  }

  /** The customer's benefit-capable memberships that overlap [from, to). */
  async held(r: Reader, venueId: string, customerId: string, from: Date, to: Date): Promise<HeldMembership[]> {
    const rows = await r
      .select()
      .from(customerMemberships)
      .where(and(
        eq(customerMemberships.venueId, venueId), eq(customerMemberships.customerId, customerId),
        inArray(customerMemberships.state, [...LIVE_MEMBERSHIP_STATES]),
        lt(customerMemberships.startsAt, to), or(isNull(customerMemberships.endsAt), gt(customerMemberships.endsAt, from)),
      ));
    const versions = await this.loadVersions(r, venueId, [...new Set(rows.map((m) => m.versionId))]);
    const byId = new Map(versions.map((v) => [v.versionId, v]));
    return rows.map((m) => ({ membershipId: m.id, startsAt: m.startsAt, endsAt: m.endsAt, version: byId.get(m.versionId)! }));
  }

  /** Transactional default-plan assignment (idempotent). Returns true when a membership was created. */
  async ensureDefault(tx: Tx, venue: VenueScope, customerId: string): Promise<boolean> {
    const [plan] = await tx.select().from(membershipPlans).where(and(eq(membershipPlans.venueId, venue.id), eq(membershipPlans.isDefault, true), isNull(membershipPlans.deletedAt))).limit(1);
    if (!plan) return false;
    const [v] = await tx.select().from(membershipVersions).where(eq(membershipVersions.planId, plan.id)).orderBy(desc(membershipVersions.versionNo)).limit(1);
    if (!v) return false;
    const rows = await tx.insert(customerMemberships).values({ venueId: venue.id, customerId, versionId: v.id, isDefaultPlan: true, startsAt: this.clock.now(), endsAt: null, state: 'active' }).onConflictDoNothing().returning({ id: customerMemberships.id });
    return rows.length > 0;
  }

  /** Access gate for one booking context. Throws the catalogued error on denial. */
  async assertAccess(r: Reader, venue: VenueScope, customerId: string, rc: ResourceContext): Promise<{ access: AccessResult; held: HeldMembership[]; ctx: EvalContext }> {
    const ctx = toEvalContext(rc, venue.timezone);
    const [held, current] = await Promise.all([this.held(r, venue.id, customerId, ctx.startAt, ctx.endAt), this.currentVersions(r, venue.id, this.clock.now())]);
    const access = evaluateAccess(ctx, held, current);
    if (!access.allowed) {
      const details = { reason: access.reason, trace: access.trace };
      if (access.reason === 'interval_not_covered') throw new AppException('MEMBERSHIP_INTERVAL_INVALID', 'The membership does not cover the whole reserved gameplay period', { details });
      throw new AppException('PREMIUM_ACCESS_REQUIRED', access.reason === 'denied' ? 'An explicit access rule denies this customer' : 'An eligible membership is required for this resource', { details });
    }
    return { access, held, ctx };
  }

  /** Access gate then deterministic benefit selection for quote lines. Membership must cover the whole interval to contribute. */
  async evaluateForQuote(r: Reader, venue: VenueScope, customerId: string, rc: ResourceContext, lines: PriceLineIn[]): Promise<{ access: AccessResult; chosen: ChosenBenefits; coveringVersionIds: string[]; covering: HeldMembership[]; ctx: EvalContext }> {
    const { access, held, ctx } = await this.assertAccess(r, venue, customerId, rc);
    return { access, ...this.pickBenefits(held, ctx, lines) };
  }

  /**
   * The same benefit selection as a quote, for the extra time of a running session (rc = the extension window). The access gate is not run again:
   * the customer is already playing, an extension is never refused for access. A membership that does not cover the whole extension window gives nothing.
   */
  async evaluateForExtension(r: Reader, venue: VenueScope, customerId: string, rc: ResourceContext, lines: PriceLineIn[]) {
    const ctx = toEvalContext(rc, venue.timezone);
    const held = await this.held(r, venue.id, customerId, ctx.startAt, ctx.endAt);
    return this.pickBenefits(held, ctx, lines);
  }

  private pickBenefits(held: HeldMembership[], ctx: EvalContext, lines: PriceLineIn[]): { chosen: ChosenBenefits; coveringVersionIds: string[]; covering: HeldMembership[]; ctx: EvalContext } {
    const covering = held.filter((h) => h.startsAt <= ctx.startAt && (h.endsAt === null || h.endsAt >= ctx.endAt));
    const chosen = chooseBenefits(lines, covering.map((h) => h.version), ctx);
    return { chosen, coveringVersionIds: covering.map((h) => h.version.versionId), covering, ctx };
  }

  /**
   * A quote's benefit memberships must still cover the (possibly shifted) interval; a quote is never silently repriced,
   * so a booking whose benefit membership no longer covers it is rejected for admin resolution.
   */
  async assertBenefitsCover(r: Reader, venue: VenueScope, customerId: string, versionIds: string[], rc: ResourceContext): Promise<void> {
    if (versionIds.length === 0) return;
    const ctx = toEvalContext(rc, venue.timezone);
    const held = await this.held(r, venue.id, customerId, ctx.startAt, ctx.endAt);
    const covering = new Set(held.filter((h) => h.startsAt <= ctx.startAt && (h.endsAt === null || h.endsAt >= ctx.endAt)).map((h) => h.version.versionId));
    const missing = versionIds.filter((id) => !covering.has(id));
    if (missing.length) {
      throw new AppException('MEMBERSHIP_INTERVAL_INVALID', 'A membership used for this price no longer covers the whole reserved gameplay period', { details: { planVersionIds: missing } });
    }
  }
}
