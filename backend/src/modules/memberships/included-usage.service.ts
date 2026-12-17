import { Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { ClockService } from '../../common/clock';
import { type Tx } from '../../common/db/tx';
import { AppException } from '../../common/errors/app-exception';
import { customerMemberships, includedUsage, membershipRules } from '../../db/schema';
import { evaluatePredicate, type EvalContext } from '../benefits/predicate';
import { includedWindow, planIncluded, type HeldMembership, type IncludedAllocation, type IncludedGrant, type PlanVersionRules } from '../benefits/rule-engine';
import type { Reader } from '../bookings/booking-context.service';

export interface IncludedAvailability {
  ruleId: string;
  membershipId: string;
  planName: string;
  unit: 'minutes' | 'sessions';
  allowance: number;
  used: number;
  remaining: number;
  windowStart: string;
  windowEnd: string | null;
}

export interface IncludedPlan {
  allocations: IncludedAllocation[];
  coveredMinutes: number;
  availability: IncludedAvailability[];
}

export interface SerializedAllocation {
  ruleId: string;
  membershipId: string;
  unit: 'minutes' | 'sessions';
  amount: number;
  coveredMinutes: number;
  windowStart: string;
  windowEnd: string | null;
}

export const serializeAllocation = (a: IncludedAllocation): SerializedAllocation => ({ ...a, windowStart: a.windowStart.toISOString(), windowEnd: a.windowEnd?.toISOString() ?? null });
export const parseAllocation = (a: SerializedAllocation): IncludedAllocation => ({ ...a, windowStart: new Date(a.windowStart), windowEnd: a.windowEnd ? new Date(a.windowEnd) : null });

const effectOf = (e: unknown) => e as { minutes?: number; sessions?: number; windowDays?: number };

/**
 * Per-window usage ledger of included membership minutes and sessions (U-5 default, pending owner confirmation):
 * reserve at booking, consume at completion, forfeit at a confirmed no-show, release on cancellation or hold expiry.
 * Included usage is tracked apart from paid minutes and from loyalty reward redemptions. Overspending is prevented by
 * re-checking the allowance under a row lock on the customer membership, so parallel bookings are serialized per term.
 */
@Injectable()
export class IncludedUsageService {
  constructor(private readonly clock: ClockService) {}

  private async usedByWindow(r: Reader, venueId: string, membershipIds: string[]): Promise<Map<string, number>> {
    const m = new Map<string, number>();
    if (membershipIds.length === 0) return m;
    const rows = await r.select({ membershipId: includedUsage.membershipId, ruleId: includedUsage.ruleId, windowStart: includedUsage.windowStart, n: sql<string>`sum(${includedUsage.amount})::text` })
      .from(includedUsage)
      .where(and(eq(includedUsage.venueId, venueId), inArray(includedUsage.membershipId, membershipIds), inArray(includedUsage.state, ['reserved', 'consumed', 'forfeited'])))
      .groupBy(includedUsage.membershipId, includedUsage.ruleId, includedUsage.windowStart);
    for (const x of rows) m.set(`${x.membershipId}|${x.ruleId}|${x.windowStart.getTime()}`, Number(x.n));
    return m;
  }

  /** What the held memberships can still cover for a booking context (display and quoting; the reservation re-checks under lock). */
  async plan(r: Reader, venueId: string, held: HeldMembership[], ctx: EvalContext, durationMinutes: number): Promise<IncludedPlan> {
    const candidates = held.flatMap((m) => m.version.rules
      .filter((x) => x.ruleKind === 'included' && x.enabled && evaluatePredicate(x.predicate, ctx))
      .map((rule) => ({ m, rule })));
    if (candidates.length === 0) return { allocations: [], coveredMinutes: 0, availability: [] };
    const used = await this.usedByWindow(r, venueId, [...new Set(candidates.map((c) => c.m.membershipId))]);
    const availability: IncludedAvailability[] = [];
    const grants: IncludedGrant[] = candidates.map(({ m, rule }) => {
      const e = effectOf(rule.effect);
      const unit = e.minutes !== undefined ? 'minutes' : 'sessions';
      const allowance = (e.minutes ?? e.sessions)!;
      const w = includedWindow(m.startsAt, m.endsAt, e.windowDays, ctx.startAt);
      const u = used.get(`${m.membershipId}|${rule.id}|${w.start.getTime()}`) ?? 0;
      availability.push({ ruleId: rule.id, membershipId: m.membershipId, planName: m.version.planName, unit, allowance, used: u, remaining: Math.max(0, allowance - u), windowStart: w.start.toISOString(), windowEnd: w.end?.toISOString() ?? null });
      return { ruleId: rule.id, membershipId: m.membershipId, unit, remaining: Math.max(0, allowance - u), windowStart: w.start, windowEnd: w.end };
    });
    return { ...planIncluded(durationMinutes, grants), availability };
  }

  /**
   * What the memberships can cover of the extra minutes of a running session. A session allowance that already covers the booking covers
   * its extension too, at no further cost (amount 0, the booking's one reservation just grows). Otherwise the normal planning applies,
   * with the allowance the booking's own reservation already uses taken into account (it is part of the used amount).
   */
  async planExtension(r: Reader, venueId: string, bookingId: string, held: HeldMembership[], ctx: EvalContext, minutes: number): Promise<IncludedPlan> {
    const [session] = await r.select().from(includedUsage).where(and(eq(includedUsage.venueId, venueId), eq(includedUsage.bookingId, bookingId), eq(includedUsage.unit, 'sessions'), eq(includedUsage.state, 'reserved'))).limit(1);
    if (session) return { allocations: [{ ruleId: session.ruleId, membershipId: session.membershipId, unit: 'sessions', amount: 0, coveredMinutes: minutes, windowStart: session.windowStart, windowEnd: session.windowEnd }], coveredMinutes: minutes, availability: [] };
    return this.plan(r, venueId, held, ctx, minutes);
  }

  /**
   * Adds the extension's allocations to the booking's reservation, atomically with the extension charge. A rule the booking already reserved
   * grows its amount and covered minutes (one row per booking and rule); another rule gets a new row. The allowance is re-checked under the
   * membership row lock like a booking does. The reservation is consumed once, when the session completes.
   */
  async extendReservation(tx: Tx, venueId: string, b: { id: string; customerId: string }, allocations: IncludedAllocation[]): Promise<void> {
    if (allocations.length === 0) return;
    const ids = [...new Set(allocations.map((a) => a.membershipId))].sort();
    await tx.select({ id: customerMemberships.id }).from(customerMemberships).where(and(eq(customerMemberships.venueId, venueId), inArray(customerMemberships.id, ids))).orderBy(asc(customerMemberships.id)).for('no key update');
    const rules = await tx.select().from(membershipRules).where(and(eq(membershipRules.venueId, venueId), inArray(membershipRules.id, allocations.map((a) => a.ruleId))));
    const used = await this.usedByWindow(tx, venueId, ids);
    const existing = await tx.select().from(includedUsage).where(and(eq(includedUsage.venueId, venueId), eq(includedUsage.bookingId, b.id), eq(includedUsage.state, 'reserved')));
    for (const a of [...allocations].sort((x, y) => x.ruleId.localeCompare(y.ruleId))) {
      const rule = rules.find((x) => x.id === a.ruleId);
      const e = effectOf(rule?.effect);
      const allowance = e.minutes ?? e.sessions ?? 0;
      const u = used.get(`${a.membershipId}|${a.ruleId}|${a.windowStart.getTime()}`) ?? 0;
      if (!rule || !rule.enabled || u + a.amount > allowance) {
        throw new AppException('INCLUDED_BALANCE_CONFLICT', 'The included membership allowance changed and no longer covers this extension; try again', { details: { ruleId: a.ruleId, unit: a.unit, requested: a.amount, remaining: Math.max(0, allowance - u) } });
      }
      const row = existing.find((x) => x.ruleId === a.ruleId);
      if (row) await tx.update(includedUsage).set({ amount: row.amount + a.amount, coveredMinutes: row.coveredMinutes + a.coveredMinutes, updatedAt: this.clock.now() }).where(eq(includedUsage.id, row.id));
      else if (a.amount > 0) await tx.insert(includedUsage).values({ venueId, customerId: b.customerId, membershipId: a.membershipId, ruleId: a.ruleId, bookingId: b.id, unit: a.unit, amount: a.amount, coveredMinutes: a.coveredMinutes, state: 'reserved', windowStart: a.windowStart, windowEnd: a.windowEnd });
    }
  }

  /** Hypothetical plan for a fresh term of one plan version (plan preview; nothing used yet). */
  previewFor(version: PlanVersionRules, ctx: EvalContext, durationMinutes: number, termStart: Date, termEnd: Date | null): IncludedPlan {
    const availability: IncludedAvailability[] = [];
    const grants: IncludedGrant[] = version.rules.filter((x) => x.ruleKind === 'included' && x.enabled && evaluatePredicate(x.predicate, ctx)).map((rule) => {
      const e = effectOf(rule.effect);
      const unit = e.minutes !== undefined ? 'minutes' : 'sessions';
      const allowance = (e.minutes ?? e.sessions)!;
      const w = includedWindow(termStart, termEnd, e.windowDays, ctx.startAt);
      availability.push({ ruleId: rule.id, membershipId: 'preview', planName: version.planName, unit, allowance, used: 0, remaining: allowance, windowStart: w.start.toISOString(), windowEnd: w.end?.toISOString() ?? null });
      return { ruleId: rule.id, membershipId: 'preview', unit, remaining: allowance, windowStart: w.start, windowEnd: w.end };
    });
    return { ...planIncluded(durationMinutes, grants), availability };
  }

  /** Reserves the quoted allocations atomically with the booking. Idempotent per booking; fails when a window no longer has the allowance. */
  async reserve(tx: Tx, venueId: string, b: { id: string; customerId: string }, allocations: IncludedAllocation[]): Promise<IncludedAllocation[]> {
    if (allocations.length === 0) return [];
    const existing = await tx.select().from(includedUsage).where(and(eq(includedUsage.venueId, venueId), eq(includedUsage.bookingId, b.id)));
    if (existing.length) return existing.map((x) => ({ ruleId: x.ruleId, membershipId: x.membershipId, unit: x.unit as 'minutes' | 'sessions', amount: x.amount, coveredMinutes: x.coveredMinutes, windowStart: x.windowStart, windowEnd: x.windowEnd }));
    // One global lock order (membership id) so two bookings of one customer queue instead of deadlocking.
    const ids = [...new Set(allocations.map((a) => a.membershipId))].sort();
    await tx.select({ id: customerMemberships.id }).from(customerMemberships).where(and(eq(customerMemberships.venueId, venueId), inArray(customerMemberships.id, ids))).orderBy(asc(customerMemberships.id)).for('no key update');
    const rules = await tx.select().from(membershipRules).where(and(eq(membershipRules.venueId, venueId), inArray(membershipRules.id, allocations.map((a) => a.ruleId))));
    const used = await this.usedByWindow(tx, venueId, ids);
    for (const a of [...allocations].sort((x, y) => x.ruleId.localeCompare(y.ruleId))) {
      const rule = rules.find((x) => x.id === a.ruleId);
      const e = effectOf(rule?.effect);
      const allowance = e.minutes ?? e.sessions ?? 0;
      const u = used.get(`${a.membershipId}|${a.ruleId}|${a.windowStart.getTime()}`) ?? 0;
      if (!rule || !rule.enabled || u + a.amount > allowance) {
        throw new AppException('INCLUDED_BALANCE_CONFLICT', 'The included membership allowance changed and no longer covers this booking; request a new quote', { details: { ruleId: a.ruleId, unit: a.unit, requested: a.amount, remaining: Math.max(0, allowance - u) } });
      }
      await tx.insert(includedUsage).values({ venueId, customerId: b.customerId, membershipId: a.membershipId, ruleId: a.ruleId, bookingId: b.id, unit: a.unit, amount: a.amount, coveredMinutes: a.coveredMinutes, state: 'reserved', windowStart: a.windowStart, windowEnd: a.windowEnd }).onConflictDoNothing();
    }
    return allocations;
  }

  private async transition(tx: Tx, venueId: string, bookingId: string, to: 'released' | 'consumed' | 'forfeited', unused?: { unusedMinutes: number; reservedMinutes: number }) {
    const rows = await tx.select().from(includedUsage).where(and(eq(includedUsage.venueId, venueId), eq(includedUsage.bookingId, bookingId), eq(includedUsage.state, 'reserved'))).orderBy(asc(includedUsage.id)).for('no key update');
    const kept = { minutes: 0, sessions: 0, coveredMinutes: 0 };
    for (const x of rows) {
      // Early end with the unused time credited or refunded: a minutes allowance gives back its share of the unused time (the window counts
      // only the amount that stays). A session allowance is a whole session, used once the session ran, so it is never split.
      const share = (n: number) => (unused && x.unit === 'minutes' && unused.reservedMinutes > 0 ? Math.min(n, Math.floor((n * Math.max(0, unused.unusedMinutes)) / unused.reservedMinutes)) : 0);
      const amount = x.amount - share(x.amount);
      const covered = x.coveredMinutes - share(x.coveredMinutes);
      if (amount <= 0 || covered <= 0) { // everything is given back (the table requires positive amounts, so the row becomes a released one)
        await tx.update(includedUsage).set({ state: 'released', updatedAt: this.clock.now() }).where(eq(includedUsage.id, x.id));
        continue;
      }
      await tx.update(includedUsage).set({ state: to, amount, coveredMinutes: covered, updatedAt: this.clock.now() }).where(eq(includedUsage.id, x.id));
      if (x.unit === 'minutes') kept.minutes += amount; else kept.sessions += amount;
      kept.coveredMinutes += covered;
    }
    return kept;
  }

  /** Cancellation, hold expiry or release: the allowance is restored (only a released row stops counting against its window; consumed and forfeited rows keep counting). */
  release(tx: Tx, venueId: string, bookingId: string) { return this.transition(tx, venueId, bookingId, 'released'); }
  /** Completed gameplay: the reservation becomes consumed (still counts against the window); an early end with the unused time credited gives that share of a minutes allowance back. */
  consume(tx: Tx, venueId: string, bookingId: string, unused?: { unusedMinutes: number; reservedMinutes: number }) { return this.transition(tx, venueId, bookingId, 'consumed', unused); }
  /** Confirmed no-show: the allowance is lost and not returned. */
  forfeit(tx: Tx, venueId: string, bookingId: string) { return this.transition(tx, venueId, bookingId, 'forfeited'); }

  /** Covered minutes and allocations that apply to a booking right now (reserved or consumed). */
  async forBooking(r: Reader, venueId: string, bookingId: string) {
    const rows = await r.select().from(includedUsage).where(and(eq(includedUsage.venueId, venueId), eq(includedUsage.bookingId, bookingId))).orderBy(asc(includedUsage.id));
    const live = rows.filter((x) => x.state === 'reserved' || x.state === 'consumed');
    return {
      includedMinutes: live.reduce((s, x) => s + x.coveredMinutes, 0),
      usage: rows.map((x) => ({ ruleId: x.ruleId, membershipId: x.membershipId, unit: x.unit, amount: x.amount, coveredMinutes: x.coveredMinutes, state: x.state, windowStart: x.windowStart.toISOString(), windowEnd: x.windowEnd?.toISOString() ?? null })),
    };
  }
}
