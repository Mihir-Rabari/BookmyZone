import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import type { VenueScope } from '../../common/auth/principal';
import { ClockService } from '../../common/clock';
import { pgCode, pgConstraint, type Tx } from '../../common/db/tx';
import { AppException } from '../../common/errors/app-exception';
import { decodeCursor, encodeCursor, parseLimit } from '../../common/pagination';
import {
  benefitLedger, benefitProgress, bookings, bundleStations, customers, loyaltyPoolProgress, loyaltyPools, loyaltyVersions, rewardGrants, rewardReservations, stations,
} from '../../db/schema';
import type { Reader } from '../bookings/booking-context.service';
import { coverageAllows, creditProgress, earnableMinutes, selectReservation, type Coverage, type GrantBalance } from '../benefits/loyalty-engine';
import { evaluatePredicate } from '../benefits/predicate';
import type { PlanVersionRules } from '../benefits/rule-engine';
import { pickWinner, scopeMatches, scopeOf, type ScopeFacts } from './pool-scope';

type GrantRow = typeof rewardGrants.$inferSelect;
type LedgerKind = (typeof benefitLedger.$inferInsert)['kind'];
const DAY_MS = 86_400_000;
type PoolRow = typeof loyaltyPools.$inferSelect;

/** Calendar month key (YYYY-MM) of an instant in the venue time zone. Pool progress resets on the first of each month. */
export function monthKey(at: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timeZone || 'UTC', year: 'numeric', month: '2-digit' }).formatToParts(at);
  return `${parts.find((x) => x.type === 'year')!.value}-${parts.find((x) => x.type === 'month')!.value}`;
}

export interface BookingFacts {
  id: string;
  customerId: string;
  stationId: string;
  /** Set for a bundle booking: pool scopes look at every member station, not only the anchor (stationId). */
  bundleId?: string | null;
  gameId: string | null;
  accessoryId: string | null;
  /** All accessories of the booking (pool scopes look at every one). */
  accessoryIds?: string[];
  players: number;
  startAt: Date;
  endAt: Date;
  reservedMinutes: number;
}

/**
 * Append-only reward ledger. A grant's balance is the SUM of its ledger deltas:
 * earn +m, reserve -m, release +m, expire -(remaining), adjust +-m; consume and forfeit are 0-delta audit entries
 * because the minutes left the balance when they were reserved. Every mutation takes the grant row locks first
 * (ordered by expiry then id, FOR NO KEY UPDATE) and a database trigger re-checks the balance, so reward hours cannot be overspent.
 */
@Injectable()
export class LoyaltyLedgerService {
  constructor(private readonly clock: ClockService) {}

  private async ledger(tx: Tx, e: { venueId: string; customerId: string; grantId: string | null; loyaltyVersionId?: string | null; bookingId?: string | null; kind: LedgerKind; minutesDelta: number; key: string; reason?: string | null }): Promise<boolean> {
    try {
      const rows = await tx.insert(benefitLedger).values({
        venueId: e.venueId, customerId: e.customerId, grantId: e.grantId, loyaltyVersionId: e.loyaltyVersionId ?? null, bookingId: e.bookingId ?? null,
        kind: e.kind, minutesDelta: e.minutesDelta, idempotencyKey: e.key, reason: e.reason ?? null,
      }).onConflictDoNothing().returning({ id: benefitLedger.id });
      return rows.length > 0;
    } catch (err) {
      if (pgCode(err) === '23514' && pgConstraint(err) === 'benefit_ledger_no_overspend') throw new AppException('REWARD_BALANCE_CONFLICT', 'The reward balance changed and no longer covers this request');
      throw err;
    }
  }

  /** Locks every grant of a customer in the one global order (expiry, id). */
  async lockGrants(tx: Tx, venueId: string, customerId: string): Promise<GrantRow[]> {
    return tx.select().from(rewardGrants).where(and(eq(rewardGrants.venueId, venueId), eq(rewardGrants.customerId, customerId))).orderBy(asc(rewardGrants.expiresAt), asc(rewardGrants.id)).for('no key update');
  }

  async balances(r: Reader, venueId: string, grantIds: string[]): Promise<Map<string, number>> {
    const m = new Map<string, number>();
    if (grantIds.length === 0) return m;
    const rows = await r.select({ id: benefitLedger.grantId, n: sql<string>`coalesce(sum(${benefitLedger.minutesDelta}), 0)::text` }).from(benefitLedger)
      .where(and(eq(benefitLedger.venueId, venueId), inArray(benefitLedger.grantId, grantIds))).groupBy(benefitLedger.grantId);
    for (const x of rows) m.set(x.id!, Number(x.n));
    return m;
  }

  /** Writes `expire` entries for grants past their expiry that still hold balance (idempotent). */
  async expireDue(tx: Tx, venueId: string, customerId: string, grants: GrantRow[], now = this.clock.now()): Promise<number> {
    const due = grants.filter((g) => g.expiresAt <= now);
    const bal = await this.balances(tx, venueId, due.map((g) => g.id));
    let n = 0;
    for (const g of due) {
      const b = bal.get(g.id) ?? 0;
      if (b > 0 && (await this.ledger(tx, { venueId, customerId, grantId: g.id, kind: 'expire', minutesDelta: -b, key: `expire:${g.id}`, reason: 'grant expired' }))) n += b;
    }
    return n;
  }

  private async coverageOf(r: Reader, venueId: string, grants: GrantRow[]): Promise<Map<string, Coverage | null>> {
    const ids = [...new Set(grants.map((g) => g.loyaltyVersionId).filter((x): x is string => !!x))];
    const m = new Map<string, Coverage | null>();
    if (ids.length) for (const v of await r.select({ id: loyaltyVersions.id, c: loyaltyVersions.coverage }).from(loyaltyVersions).where(and(eq(loyaltyVersions.venueId, venueId), inArray(loyaltyVersions.id, ids)))) m.set(v.id, v.c as Coverage);
    return m;
  }

  /**
   * Accumulation-window loyalty programs are retired: no new quote snapshots them and nothing earns from them any more. Rewards they
   * already granted stay redeemable until they expire. Earning now comes only from loyalty pools (see poolFor) and membership rules.
   */
  async currentVersionIds(_r: Reader, _venueId: string, _at: Date): Promise<string[]> {
    return [];
  }

  /** What a pool's scope is tested against: the station types of every station of the booking, its game, accessories and players. */
  private async scopeFacts(r: Reader, venueId: string, b: Pick<BookingFacts, 'stationId' | 'bundleId' | 'gameId' | 'accessoryId' | 'accessoryIds' | 'players'>): Promise<ScopeFacts> {
    const memberIds = b.bundleId ? (await r.select({ s: bundleStations.stationId }).from(bundleStations).where(and(eq(bundleStations.venueId, venueId), eq(bundleStations.bundleId, b.bundleId)))).map((x) => x.s) : [];
    const stationIds = [...new Set([b.stationId, ...memberIds])];
    const types = await r.select({ typeId: stations.typeId, extra: stations.extraTypeIds }).from(stations).where(and(eq(stations.venueId, venueId), inArray(stations.id, stationIds)));
    return { stationTypeIds: [...new Set(types.flatMap((t) => [t.typeId, ...(t.extra ?? [])]))], gameId: b.gameId, accessoryIds: b.accessoryIds ?? (b.accessoryId ? [b.accessoryId] : []), players: b.players };
  }

  /**
   * The loyalty pool that earns for a booking: among the active pools whose scope matches (station types, games, accessories and
   * player count, each with include and exclude lists) the one with the highest priority. Hours count in that one pool only.
   */
  async poolFor(r: Reader, venueId: string, b: Pick<BookingFacts, 'stationId' | 'bundleId' | 'gameId' | 'accessoryId' | 'accessoryIds' | 'players'>): Promise<PoolRow | null> {
    const facts = await this.scopeFacts(r, venueId, b);
    const pools = await r.select().from(loyaltyPools).where(and(eq(loyaltyPools.venueId, venueId), eq(loyaltyPools.active, true), isNull(loyaltyPools.deletedAt)));
    return pickWinner(pools.filter((p) => scopeMatches(scopeOf(p), facts)));
  }

  /**
   * Ids of the pools (of the given grants) whose scope accepts this booking. Redemption does not look at priority, and a pool that
   * was archived or switched off still honours the hours it already granted.
   */
  private async acceptingPools(r: Reader, venueId: string, grants: GrantRow[], b: Pick<BookingFacts, 'stationId' | 'bundleId' | 'gameId' | 'accessoryId' | 'accessoryIds' | 'players'>): Promise<Set<string>> {
    const poolIds = [...new Set(grants.map((g) => g.loyaltyPoolId).filter((x): x is string => !!x))];
    if (poolIds.length === 0) return new Set();
    const facts = await this.scopeFacts(r, venueId, b);
    const pools = await r.select().from(loyaltyPools).where(and(eq(loyaltyPools.venueId, venueId), inArray(loyaltyPools.id, poolIds)));
    return new Set(pools.filter((p) => scopeMatches(scopeOf(p), facts)).map((p) => p.id));
  }

  /** A pool grant is usable where its pool's scope accepts the booking; other grants keep the legacy program coverage rule. */
  private usable(g: GrantRow, cov: Map<string, Coverage | null>, b: Pick<BookingFacts, 'stationId' | 'gameId' | 'accessoryId'>, accepting: Set<string>): boolean {
    if (g.loyaltyPoolId) return accepting.has(g.loyaltyPoolId);
    return coverageAllows(g.loyaltyVersionId ? cov.get(g.loyaltyVersionId) : null, b);
  }

  // ------------------------------------------------------------ reserve

  /** Balance a booking could redeem right now (no locks, display only). */
  async redeemableMinutes(r: Reader, venueId: string, customerId: string, b: Pick<BookingFacts, 'stationId' | 'bundleId' | 'gameId' | 'accessoryId' | 'accessoryIds' | 'players' | 'endAt'>): Promise<{ eligible: GrantBalance[]; totalMinutes: number }> {
    const grants = await r.select().from(rewardGrants).where(and(eq(rewardGrants.venueId, venueId), eq(rewardGrants.customerId, customerId))).orderBy(asc(rewardGrants.expiresAt), asc(rewardGrants.id));
    const [bal, cov] = await Promise.all([this.balances(r, venueId, grants.map((g) => g.id)), this.coverageOf(r, venueId, grants)]);
    const accepting = await this.acceptingPools(r, venueId, grants, b);
    const eligible = grants.filter((g) => g.expiresAt >= b.endAt && this.usable(g, cov, b, accepting)).map((g) => ({ id: g.id, expiresAt: g.expiresAt, available: bal.get(g.id) ?? 0 })).filter((g) => g.available > 0);
    return { eligible, totalMinutes: eligible.reduce((s, g) => s + g.available, 0) };
  }

  /** Atomically reserves `minutes` (earliest expiry first) for a booking, under the grant locks. Idempotent per booking. */
  async reserve(tx: Tx, venue: VenueScope, b: BookingFacts, minutes: number): Promise<{ grantId: string; minutes: number }[]> {
    const existing = await tx.select().from(rewardReservations).where(and(eq(rewardReservations.venueId, venue.id), eq(rewardReservations.bookingId, b.id)));
    if (existing.length) return existing.map((x) => ({ grantId: x.grantId, minutes: x.minutes }));
    const grants = await this.lockGrants(tx, venue.id, b.customerId);
    await this.expireDue(tx, venue.id, b.customerId, grants);
    const [bal, cov] = await Promise.all([this.balances(tx, venue.id, grants.map((g) => g.id)), this.coverageOf(tx, venue.id, grants)]);
    const accepting = await this.acceptingPools(tx, venue.id, grants, b);
    const candidates = grants.filter((g) => this.usable(g, cov, b, accepting)).map((g) => ({ id: g.id, expiresAt: g.expiresAt, available: bal.get(g.id) ?? 0 }));
    const alloc = selectReservation(candidates, minutes, b.endAt);
    if (!alloc) {
      const usable = candidates.filter((g) => g.available > 0 && g.expiresAt >= b.endAt).reduce((s, g) => s + g.available, 0);
      throw new AppException('REWARD_BALANCE_CONFLICT', 'Not enough valid reward minutes are available for the whole interval', { details: { requestedMinutes: minutes, availableMinutes: usable } });
    }
    for (const a of alloc) {
      await tx.insert(rewardReservations).values({ venueId: venue.id, bookingId: b.id, grantId: a.grantId, minutes: a.minutes });
      await this.ledger(tx, { venueId: venue.id, customerId: b.customerId, grantId: a.grantId, bookingId: b.id, kind: 'reserve', minutesDelta: -a.minutes, key: `reserve:${b.id}:${a.grantId}`, reason: 'reserved at booking' });
    }
    return alloc;
  }

  async reservedFor(r: Reader, venueId: string, bookingId: string) {
    return r.select({ r: rewardReservations, expiresAt: rewardGrants.expiresAt }).from(rewardReservations)
      .innerJoin(rewardGrants, and(eq(rewardGrants.venueId, rewardReservations.venueId), eq(rewardGrants.id, rewardReservations.grantId)))
      .where(and(eq(rewardReservations.venueId, venueId), eq(rewardReservations.bookingId, bookingId)));
  }

  async reservedMinutes(r: Reader, venueId: string, bookingId: string): Promise<number> {
    const rows = await this.reservedFor(r, venueId, bookingId);
    return rows.filter((x) => x.r.state === 'reserved' || x.r.state === 'consumed').reduce((s, x) => s + x.r.minutes, 0);
  }

  /** What cancelling now would do to reserved rewards (valid grants return, expired grants never revive). */
  async previewRelease(r: Reader, venueId: string, bookingId: string, now = this.clock.now()) {
    const rows = (await this.reservedFor(r, venueId, bookingId)).filter((x) => x.r.state === 'reserved');
    const reservedMinutes = rows.reduce((s, x) => s + x.r.minutes, 0);
    const expiredMinutes = rows.filter((x) => x.expiresAt <= now).reduce((s, x) => s + x.r.minutes, 0);
    return { reservedRewardMinutes: reservedMinutes, releasableMinutes: reservedMinutes - expiredMinutes, expiredMinutes, note: 'valid grants are released back; expired grants do not revive' };
  }

  // ------------------------------------------------------------ release / consume / forfeit

  private async lockReserved(tx: Tx, venueId: string, bookingId: string) {
    const res = await tx.select().from(rewardReservations).where(and(eq(rewardReservations.venueId, venueId), eq(rewardReservations.bookingId, bookingId), eq(rewardReservations.state, 'reserved'))).orderBy(asc(rewardReservations.id)).for('no key update');
    if (res.length === 0) return { res, grants: new Map<string, GrantRow>() };
    // Same global order as reserve(): expiry, then id.
    const grants = await tx.select().from(rewardGrants).where(and(eq(rewardGrants.venueId, venueId), inArray(rewardGrants.id, res.map((x) => x.grantId)))).orderBy(asc(rewardGrants.expiresAt), asc(rewardGrants.id)).for('no key update');
    return { res, grants: new Map(grants.map((g) => [g.id, g])) };
  }

  /** Releases reserved minutes (cancellation, hold expiry/release). Valid grants get the minutes back; expired ones do not revive. */
  async release(tx: Tx, venue: VenueScope, customerId: string, bookingId: string, reason: string): Promise<{ releasedMinutes: number; expiredMinutes: number }> {
    const now = this.clock.now();
    const { res, grants } = await this.lockReserved(tx, venue.id, bookingId);
    let releasedMinutes = 0;
    let expiredMinutes = 0;
    for (const x of res) {
      const g = grants.get(x.grantId)!;
      await tx.update(rewardReservations).set({ state: 'released', updatedAt: now }).where(eq(rewardReservations.id, x.id));
      await this.ledger(tx, { venueId: venue.id, customerId, grantId: g.id, bookingId, kind: 'release', minutesDelta: x.minutes, key: `release:${x.id}`, reason });
      if (g.expiresAt <= now) {
        await this.ledger(tx, { venueId: venue.id, customerId, grantId: g.id, bookingId, kind: 'expire', minutesDelta: -x.minutes, key: `expire-after-release:${x.id}`, reason: 'grant expired before release; not revived' });
        expiredMinutes += x.minutes;
      } else releasedMinutes += x.minutes;
    }
    return { releasedMinutes, expiredMinutes };
  }

  /**
   * Completion consumes the EXISTING reservation (even after grant expiry); it is not a new redemption. When the session ended early and the
   * unused time was credited or refunded (`unused`), only the minutes actually played stay consumed: each reservation gives back
   * floor(minutes x unused / reserved) through an append-only 'release' ledger entry (keyed per reservation, so a replay cannot return twice;
   * a reservation is only touched while it is still 'reserved'). A grant that expired meanwhile does not revive, like any release.
   * Returns the minutes that stay consumed.
   */
  async consume(tx: Tx, venue: VenueScope, customerId: string, bookingId: string, unused?: { unusedMinutes: number; reservedMinutes: number }): Promise<number> {
    const now = this.clock.now();
    const { res, grants } = await this.lockReserved(tx, venue.id, bookingId);
    let consumed = 0;
    for (const x of res) {
      const back = unused && unused.reservedMinutes > 0 ? Math.min(x.minutes, Math.floor((x.minutes * Math.max(0, unused.unusedMinutes)) / unused.reservedMinutes)) : 0;
      const kept = x.minutes - back;
      if (back > 0) {
        const g = grants.get(x.grantId)!;
        await this.ledger(tx, { venueId: venue.id, customerId, grantId: x.grantId, bookingId, kind: 'release', minutesDelta: back, key: `release-unused:${x.id}`, reason: 'unused time of an early-ended session' });
        if (g.expiresAt <= now) await this.ledger(tx, { venueId: venue.id, customerId, grantId: x.grantId, bookingId, kind: 'expire', minutesDelta: -back, key: `expire-after-release-unused:${x.id}`, reason: 'grant expired before the unused minutes were returned; not revived' });
      }
      if (kept === 0) {
        await tx.update(rewardReservations).set({ state: 'released', updatedAt: now }).where(eq(rewardReservations.id, x.id));
        continue;
      }
      await tx.update(rewardReservations).set({ state: 'consumed', minutes: kept, updatedAt: now }).where(eq(rewardReservations.id, x.id));
      await this.ledger(tx, { venueId: venue.id, customerId, grantId: x.grantId, bookingId, kind: 'consume', minutesDelta: 0, key: `consume:${x.id}`, reason: 'consumed on completed gameplay' });
      consumed += kept;
    }
    return consumed;
  }

  /** Confirmed no-show: a separate forfeiture ledger event; minutes are never returned. */
  async forfeit(tx: Tx, venue: VenueScope, customerId: string, bookingId: string): Promise<number> {
    const { res } = await this.lockReserved(tx, venue.id, bookingId);
    for (const x of res) {
      await tx.update(rewardReservations).set({ state: 'forfeited', updatedAt: this.clock.now() }).where(eq(rewardReservations.id, x.id));
      await this.ledger(tx, { venueId: venue.id, customerId, grantId: x.grantId, bookingId, kind: 'forfeit', minutesDelta: 0, key: `forfeit:${x.id}`, reason: 'confirmed no-show' });
    }
    return res.reduce((s, x) => s + x.minutes, 0);
  }

  /** Shift/adjustment: every still-reserved grant must stay valid through the NEW interval end. */
  async assertReservationsCover(r: Reader, venueId: string, bookingId: string, newEnd: Date): Promise<void> {
    for (const x of (await this.reservedFor(r, venueId, bookingId)).filter((y) => y.r.state === 'reserved')) {
      if (x.expiresAt < newEnd) throw new AppException('REWARD_EXPIRED', 'A reserved reward expires before the end of the new interval; resolve the reward or refund instead of silently repricing', { details: { grantId: x.r.grantId, grantExpiresAt: x.expiresAt.toISOString() } });
    }
  }

  // ------------------------------------------------------------ earn

  /**
   * Credits PAID reserved minutes (reserved minus redeemed) once, after completion, to the one loyalty pool that wins for the booking
   * and to each membership `earn` rule. Accumulation-window loyalty programs are retired: any program versions a quote still carries are ignored; the same minutes are never credited
   * twice within a program (idempotency marker per booking and source).
   */
  async earn(tx: Tx, venue: VenueScope, b: BookingFacts, rewardMinutes: number, sources: { loyaltyVersionIds: string[]; membershipVersions: PlanVersionRules[] }, completedAt: Date): Promise<{ credited: number; grants: { grantId: string; minutes: number }[] }> {
    const paid = earnableMinutes(b.reservedMinutes, rewardMinutes);
    const out: { grantId: string; minutes: number }[] = [];
    if (paid === 0) return { credited: 0, grants: out };
    const [st] = await tx.select({ typeId: stations.typeId }).from(stations).where(and(eq(stations.venueId, venue.id), eq(stations.id, b.stationId))).limit(1);
    const ctx = { stationId: b.stationId, stationTypeId: st?.typeId ?? '', gameId: b.gameId, accessoryId: b.accessoryId, players: b.players, durationMinutes: b.reservedMinutes, startAt: b.startAt, endAt: b.endAt, timezone: venue.timezone };
    type Source = { key: string; loyaltyVersionId: string | null; membershipRuleId: string | null; cfg: { thresholdMinutes: number; rewardMinutes: number; periodDays: number; repeatable: boolean }; expiryDays: number };
    const sourcesList: Source[] = [];
    for (const mv of [...sources.membershipVersions].sort((x, y) => x.versionId.localeCompare(y.versionId))) {
      for (const r of mv.rules.filter((x) => x.ruleKind === 'earn' && x.enabled && evaluatePredicate(x.predicate, ctx)).sort((x, y) => x.id.localeCompare(y.id))) {
        const e = r.effect as { thresholdMinutes: number; rewardMinutes: number; periodDays: number; expiryDays: number; repeatable?: boolean };
        sourcesList.push({ key: `mr:${r.id}`, loyaltyVersionId: null, membershipRuleId: r.id, cfg: { thresholdMinutes: e.thresholdMinutes, rewardMinutes: e.rewardMinutes, periodDays: e.periodDays, repeatable: e.repeatable === true }, expiryDays: e.expiryDays });
      }
    }
    const pool = await this.poolFor(tx, venue.id, b);
    if (sourcesList.length === 0 && !pool) return { credited: 0, grants: out };
    // Serialize earners of one customer so progress windows can never overlap (booking lock is already held by the caller).
    await tx.select({ id: customers.id }).from(customers).where(and(eq(customers.venueId, venue.id), eq(customers.id, b.customerId))).for('no key update');
    let credited = 0;
    for (const s of sourcesList) {
      const marker = await this.ledger(tx, { venueId: venue.id, customerId: b.customerId, grantId: null, loyaltyVersionId: s.loyaltyVersionId, bookingId: b.id, kind: 'earn', minutesDelta: 0, key: `earn-credit:${b.id}:${s.key}`, reason: `credited ${paid} paid minutes` });
      if (!marker) continue; // already credited for this booking and program
      const srcCol = s.loyaltyVersionId ? eq(benefitProgress.loyaltyVersionId, s.loyaltyVersionId) : eq(benefitProgress.membershipRuleId, s.membershipRuleId!);
      const [last] = await tx.select().from(benefitProgress).where(and(eq(benefitProgress.venueId, venue.id), eq(benefitProgress.customerId, b.customerId), srcCol)).orderBy(desc(benefitProgress.windowStart)).limit(1).for('no key update');
      const r = creditProgress(last ? { windowStart: last.windowStart, windowEnd: last.windowEnd, paidMinutes: last.paidMinutes } : null, completedAt, paid, s.cfg);
      if (r.newWindow || !last) {
        await tx.insert(benefitProgress).values({ venueId: venue.id, customerId: b.customerId, loyaltyVersionId: s.loyaltyVersionId, membershipRuleId: s.membershipRuleId, windowStart: r.windowStart, windowEnd: r.windowEnd, paidMinutes: r.paidMinutes });
      } else {
        await tx.update(benefitProgress).set({ paidMinutes: r.paidMinutes, updatedAt: this.clock.now() }).where(eq(benefitProgress.id, last.id));
      }
      credited += paid;
      if (r.newGrants > 0) {
        const [g] = await tx.insert(rewardGrants).values({
          venueId: venue.id, customerId: b.customerId, loyaltyVersionId: s.loyaltyVersionId, membershipRuleId: s.membershipRuleId, earnedMinutes: r.rewardMinutes,
          expiresAt: new Date(completedAt.getTime() + s.expiryDays * DAY_MS), sourceEventKey: `earn:${b.id}:${s.key}`,
        }).returning();
        await this.ledger(tx, { venueId: venue.id, customerId: b.customerId, grantId: g!.id, loyaltyVersionId: s.loyaltyVersionId, bookingId: b.id, kind: 'earn', minutesDelta: r.rewardMinutes, key: `earn:${b.id}:${s.key}`, reason: `earned ${r.rewardMinutes} reward minutes` });
        out.push({ grantId: g!.id, minutes: r.rewardMinutes });
      }
    }
    if (pool) {
      const marker = await this.ledger(tx, { venueId: venue.id, customerId: b.customerId, grantId: null, bookingId: b.id, kind: 'earn', minutesDelta: 0, key: `earn-credit:${b.id}:pool:${pool.id}`, reason: `credited ${paid} paid minutes to pool ${pool.name}` });
      if (marker) {
        const month = monthKey(completedAt, venue.timezone);
        await tx.insert(loyaltyPoolProgress).values({ venueId: venue.id, customerId: b.customerId, poolId: pool.id, month }).onConflictDoNothing();
        const [row] = await tx.select().from(loyaltyPoolProgress).where(and(eq(loyaltyPoolProgress.customerId, b.customerId), eq(loyaltyPoolProgress.poolId, pool.id), eq(loyaltyPoolProgress.month, month))).for('update');
        const paidMinutes = row!.paidMinutes + paid;
        const reached = Math.floor(paidMinutes / pool.thresholdMinutes);
        const allowed = pool.repeatsPerMonth === null ? reached : Math.min(reached, pool.repeatsPerMonth);
        const newGrants = Math.max(0, allowed - row!.rewardsIssued);
        await tx.update(loyaltyPoolProgress).set({ paidMinutes, rewardsIssued: row!.rewardsIssued + newGrants, updatedAt: this.clock.now() }).where(eq(loyaltyPoolProgress.id, row!.id));
        credited += paid;
        if (newGrants > 0) {
          const minutes = newGrants * pool.rewardMinutes;
          const [g] = await tx.insert(rewardGrants).values({
            venueId: venue.id, customerId: b.customerId, loyaltyPoolId: pool.id, earnedMinutes: minutes,
            expiresAt: new Date(completedAt.getTime() + pool.expiryDays * DAY_MS), sourceEventKey: `earn:${b.id}:pool:${pool.id}`,
          }).returning();
          await this.ledger(tx, { venueId: venue.id, customerId: b.customerId, grantId: g!.id, bookingId: b.id, kind: 'earn', minutesDelta: minutes, key: `earn:${b.id}:pool:${pool.id}`, reason: `earned ${minutes} reward minutes in pool ${pool.name}` });
          out.push({ grantId: g!.id, minutes });
        }
      }
    }
    return { credited, grants: out };
  }

  // ------------------------------------------------------------ adjust / read

  async adjust(tx: Tx, venue: VenueScope, customerId: string, grantId: string, minutesDelta: number, reason: string | null, idemKey: string): Promise<{ applied: boolean; balance: number }> {
    if (!Number.isInteger(minutesDelta) || minutesDelta === 0) throw new AppException('INVALID_INPUT', 'minutesDelta must be a non-zero integer', { fieldErrors: [{ path: 'minutesDelta', message: 'must be a non-zero integer' }] });
    const grants = await this.lockGrants(tx, venue.id, customerId);
    if (!grants.some((g) => g.id === grantId)) throw new AppException('NOT_FOUND', 'Reward grant not found');
    const applied = await this.ledger(tx, { venueId: venue.id, customerId, grantId, kind: 'adjust', minutesDelta, key: `adjust:${idemKey}`, reason });
    return { applied, balance: (await this.balances(tx, venue.id, [grantId])).get(grantId) ?? 0 };
  }

  async listRewards(r: Reader, venue: VenueScope, customerId: string) {
    const now = this.clock.now();
    const grants = await r.select().from(rewardGrants).where(and(eq(rewardGrants.venueId, venue.id), eq(rewardGrants.customerId, customerId))).orderBy(asc(rewardGrants.expiresAt), asc(rewardGrants.id));
    const bal = await this.balances(r, venue.id, grants.map((g) => g.id));
    const reserved = grants.length
      ? await r.select({ grantId: rewardReservations.grantId, n: sql<string>`coalesce(sum(${rewardReservations.minutes}), 0)::text` }).from(rewardReservations).where(and(eq(rewardReservations.venueId, venue.id), inArray(rewardReservations.grantId, grants.map((g) => g.id)), eq(rewardReservations.state, 'reserved'))).groupBy(rewardReservations.grantId)
      : [];
    const resMap = new Map(reserved.map((x) => [x.grantId, Number(x.n)]));
    const items = grants.map((g) => {
      const expired = g.expiresAt <= now;
      const raw = bal.get(g.id) ?? 0;
      return { id: g.id, loyaltyVersionId: g.loyaltyVersionId, loyaltyPoolId: g.loyaltyPoolId, earnedMinutes: g.earnedMinutes, availableMinutes: expired ? 0 : raw, reservedMinutes: resMap.get(g.id) ?? 0, expiresAt: g.expiresAt.toISOString(), expired, createdAt: g.createdAt.toISOString() };
    });
    const pools = await r.select().from(loyaltyPools).where(and(eq(loyaltyPools.venueId, venue.id), isNull(loyaltyPools.deletedAt))).orderBy(asc(loyaltyPools.name));
    const month = monthKey(now, venue.timezone);
    const prog = await r.select().from(loyaltyPoolProgress).where(and(eq(loyaltyPoolProgress.venueId, venue.id), eq(loyaltyPoolProgress.customerId, customerId), eq(loyaltyPoolProgress.month, month)));
    const poolSummary = pools.map((p) => {
      const mine = items.filter((g) => g.loyaltyPoolId === p.id && g.availableMinutes > 0);
      return {
        poolId: p.id, poolName: p.name, month, hoursThisMonth: (prog.find((x) => x.poolId === p.id)?.paidMinutes ?? 0) / 60,
        rewardsIssuedThisMonth: prog.find((x) => x.poolId === p.id)?.rewardsIssued ?? 0,
        freeHoursAvailable: mine.reduce((s, g) => s + g.availableMinutes, 0) / 60, expiresAt: mine.length ? mine.map((g) => g.expiresAt).sort()[0]! : null,
      };
    });
    return { grants: items, pools: poolSummary, balances: { availableMinutes: items.reduce((s, g) => s + g.availableMinutes, 0), reservedMinutes: items.reduce((s, g) => s + g.reservedMinutes, 0) } };
  }

  async listLedger(r: Reader, venue: VenueScope, customerId: string, q: { cursor?: string; limit?: unknown }) {
    const limit = parseLimit(q.limit);
    const cursor = decodeCursor(q.cursor);
    const rows = await r.select().from(benefitLedger).where(and(eq(benefitLedger.venueId, venue.id), eq(benefitLedger.customerId, customerId),
      cursor ? or(lt(benefitLedger.createdAt, new Date(cursor.t)), and(eq(benefitLedger.createdAt, new Date(cursor.t)), lt(benefitLedger.id, cursor.id))) : undefined))
      .orderBy(desc(benefitLedger.createdAt), desc(benefitLedger.id)).limit(limit + 1);
    const items = rows.slice(0, limit);
    const last = items[items.length - 1];
    return {
      items: items.map((x) => ({ id: x.id, kind: x.kind, minutesDelta: x.minutesDelta, grantId: x.grantId, bookingId: x.bookingId, reason: x.reason, idempotencyKey: x.idempotencyKey, createdAt: x.createdAt.toISOString() })),
      nextCursor: rows.length > limit && last ? encodeCursor({ t: last.createdAt.toISOString(), id: last.id }) : null,
    };
  }

  async bookingFacts(r: Reader, venueId: string, bookingId: string): Promise<BookingFacts> {
    const [b] = await r.select().from(bookings).where(and(eq(bookings.venueId, venueId), eq(bookings.id, bookingId))).limit(1);
    if (!b) throw new AppException('NOT_FOUND', 'Booking not found');
    return { id: b.id, customerId: b.customerId, stationId: b.stationId, bundleId: b.bundleId, gameId: b.gameId, accessoryId: b.accessoryId, accessoryIds: b.accessoryIds as string[], players: b.players, startAt: b.scheduledStartAt, endAt: b.scheduledEndAt, reservedMinutes: b.reservedMinutes };
  }
}
