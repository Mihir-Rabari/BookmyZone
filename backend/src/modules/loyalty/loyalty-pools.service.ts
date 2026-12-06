import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, gt, inArray, isNull, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { VenueScope } from '../../common/auth/principal';
import { ClockService } from '../../common/clock';
import type { Tx } from '../../common/db/tx';
import { AppException } from '../../common/errors/app-exception';
import { assertVersion } from '../../common/version';
import { parseInput } from '../../common/zod-body';
import { DB, type Database } from '../../db/db.module';
import { accessories, benefitLedger, games, loyaltyPoolProgress, loyaltyPools, rewardGrants, rewardReservations, stationTypes } from '../../db/schema';
import { AuditService } from '../audit/audit.service';
import { mapDbError } from '../catalog/catalog.service';
import { monthKey } from './loyalty-ledger.service';
import { scopeOf, scopeOverlap, validateScope, type PoolScope, type ScopeUniverse } from './pool-scope';

/** Hours may be fractional but must be a whole number of minutes (for example 0.5 or 10). */
const hours = z.number().positive().max(10000).refine((h) => Number.isInteger(Math.round(h * 60 * 1000) / 1000) && Number.isInteger(h * 60), 'must be a whole number of minutes');
const ids = z.array(z.uuid()).max(500);
const f = {
  name: z.string().trim().min(1).max(120), thresholdHours: hours, rewardHours: hours, repeatsPerMonth: z.number().int().min(1).max(1000).nullable(), expiryDays: z.number().int().min(1).max(3650), active: z.boolean(),
  excludedStationTypeIds: ids, excludedAccessoryIds: ids, includedStationTypeIds: ids, includedGameIds: ids, excludedGameIds: ids, includedAccessoryIds: ids,
  minPlayers: z.number().int().min(1).max(1000), maxPlayers: z.number().int().min(1).max(1000).nullable(), priority: z.number().int().min(1).max(1000),
};
const shape = {
  name: f.name, thresholdHours: f.thresholdHours, rewardHours: f.rewardHours, repeatsPerMonth: f.repeatsPerMonth.optional(), expiryDays: f.expiryDays.optional(), active: f.active.optional(),
  excludedStationTypeIds: f.excludedStationTypeIds.optional(), excludedAccessoryIds: f.excludedAccessoryIds.optional(), includedStationTypeIds: f.includedStationTypeIds.optional(), includedGameIds: f.includedGameIds.optional(),
  excludedGameIds: f.excludedGameIds.optional(), includedAccessoryIds: f.includedAccessoryIds.optional(), minPlayers: f.minPlayers.optional(), maxPlayers: f.maxPlayers.optional(), priority: f.priority.optional(),
};
const createBody = z.strictObject(shape);
const optionalShape = { ...shape, name: shape.name.optional(), thresholdHours: shape.thresholdHours.optional(), rewardHours: shape.rewardHours.optional() };
const updateBody = z.strictObject({ expectedVersion: z.number().int().min(1), ...optionalShape });
/** The wizard previews a draft: the same fields, nothing required, plus the id of the pool being edited. */
const previewBody = z.strictObject({ id: z.uuid().optional(), ...optionalShape });
const archiveBody = z.strictObject({ expectedVersion: z.number().int().min(1), reason: z.string().trim().max(500).optional() });

type Row = typeof loyaltyPools.$inferSelect;

export interface PoolOverlap {
  poolId: string;
  name: string;
  priority: number;
  /** wins: the draft earns where both match. loses: the other earns. tie: equal priority, which cannot be saved. */
  resolution: 'wins' | 'loses' | 'tie';
  sharedStationTypeIds: string[];
  sharedPlayers: { min: number; max: number | null } | null;
  sharedGames: 'any' | string[];
}

type Draft = { scope: PoolScope; priority: number; active: boolean };

@Injectable()
export class LoyaltyPoolsService {
  constructor(@Inject(DB) private readonly db: Database, private readonly audit: AuditService, private readonly clock: ClockService) {}

  private out(p: Row) {
    return {
      id: p.id, version: Number(p.version), name: p.name, thresholdHours: p.thresholdMinutes / 60, rewardHours: p.rewardMinutes / 60, repeatsPerMonth: p.repeatsPerMonth, expiryDays: p.expiryDays,
      includedStationTypeIds: p.includedStationTypeIds as string[], excludedStationTypeIds: p.excludedStationTypeIds as string[],
      includedGameIds: p.includedGameIds as string[], excludedGameIds: p.excludedGameIds as string[],
      includedAccessoryIds: p.includedAccessoryIds as string[], excludedAccessoryIds: p.excludedAccessoryIds as string[],
      minPlayers: p.minPlayers, maxPlayers: p.maxPlayers, priority: p.priority, active: p.active,
      createdAt: p.createdAt.toISOString(), updatedAt: p.updatedAt.toISOString(),
    };
  }

  private async assertRefs(tx: Pick<Database, 'select'>, venueId: string, s: PoolScope) {
    const bad = (path: string) => new AppException('INVALID_INPUT', 'A referenced record does not exist in this venue', { fieldErrors: [{ path, message: 'not found', code: 'reference' }] });
    const check = async (path: string, table: typeof stationTypes | typeof games | typeof accessories, list: string[]) => {
      const uniq = [...new Set(list)];
      if (uniq.length && (await tx.select({ id: table.id }).from(table).where(and(eq(table.venueId, venueId), inArray(table.id, uniq)))).length !== uniq.length) throw bad(path);
    };
    await check('includedStationTypeIds', stationTypes, s.includedStationTypeIds);
    await check('excludedStationTypeIds', stationTypes, s.excludedStationTypeIds);
    await check('includedGameIds', games, s.includedGameIds);
    await check('excludedGameIds', games, s.excludedGameIds);
    await check('includedAccessoryIds', accessories, s.includedAccessoryIds);
    await check('excludedAccessoryIds', accessories, s.excludedAccessoryIds);
    const problems = validateScope(s);
    if (problems.length) throw new AppException('INVALID_INPUT', 'The loyalty scope is invalid', { fieldErrors: problems.map((x) => ({ path: x.path, message: x.message, code: 'invalid' })) });
  }

  private async universe(r: Pick<Database, 'select'>, venueId: string): Promise<ScopeUniverse> {
    const [t, g] = await Promise.all([
      r.select({ id: stationTypes.id }).from(stationTypes).where(and(eq(stationTypes.venueId, venueId), isNull(stationTypes.deletedAt))),
      r.select({ id: games.id }).from(games).where(and(eq(games.venueId, venueId), isNull(games.deletedAt))),
    ]);
    return { stationTypeIds: t.map((x) => x.id), gameIds: g.map((x) => x.id) };
  }

  /** Every other active pool that can match the same booking as the draft, and who earns where they meet. */
  private async overlapsOf(r: Pick<Database, 'select'>, venueId: string, draft: Draft, selfId: string | null): Promise<PoolOverlap[]> {
    if (!draft.active) return [];
    const [others, u] = await Promise.all([
      r.select().from(loyaltyPools).where(and(eq(loyaltyPools.venueId, venueId), eq(loyaltyPools.active, true), isNull(loyaltyPools.deletedAt), selfId ? ne(loyaltyPools.id, selfId) : undefined)).orderBy(asc(loyaltyPools.name)),
      this.universe(r, venueId),
    ]);
    const out: PoolOverlap[] = [];
    for (const o of others) {
      const x = scopeOverlap(draft.scope, scopeOf(o), u);
      if (!x.overlaps) continue;
      out.push({ poolId: o.id, name: o.name, priority: o.priority, resolution: draft.priority > o.priority ? 'wins' : draft.priority < o.priority ? 'loses' : 'tie', sharedStationTypeIds: x.sharedStationTypeIds, sharedPlayers: x.sharedPlayers, sharedGames: x.sharedGames });
    }
    return out;
  }

  /** Two active pools with the same priority that can match one booking would make the earning pool a coin toss, so they cannot be saved. */
  private async assertNoTie(tx: Pick<Database, 'select'>, venueId: string, draft: Draft, selfId: string | null) {
    const ties = (await this.overlapsOf(tx, venueId, draft, selfId)).filter((o) => o.resolution === 'tie');
    if (ties.length) {
      throw new AppException('INVALID_INPUT', `This loyalty overlaps ${ties.map((t) => t.name).join(', ')} at the same priority. Give one of them a higher priority or narrow what it covers.`, {
        fieldErrors: [{ path: 'priority', message: 'overlaps another loyalty at the same priority', code: 'overlap' }], details: { overlaps: ties },
      });
    }
  }

  async list(venue: VenueScope) {
    const rows = await this.db.select().from(loyaltyPools).where(and(eq(loyaltyPools.venueId, venue.id), isNull(loyaltyPools.deletedAt))).orderBy(asc(loyaltyPools.name));
    return { items: rows.map((p) => this.out(p)) };
  }

  async create(tx: Tx, venue: VenueScope, actor: string, raw: unknown) {
    const b = parseInput(createBody, raw);
    const scope = this.scopeFrom(b);
    await this.assertRefs(tx, venue.id, scope);
    await this.assertNoTie(tx, venue.id, { scope, priority: b.priority ?? 100, active: b.active ?? true }, null);
    try {
      const [p] = await tx.insert(loyaltyPools).values({
        orgId: venue.orgId, venueId: venue.id, name: b.name, thresholdMinutes: Math.round(b.thresholdHours * 60), rewardMinutes: Math.round(b.rewardHours * 60),
        repeatsPerMonth: b.repeatsPerMonth ?? null, ...(b.expiryDays ? { expiryDays: b.expiryDays } : {}), ...this.scopeColumns(scope), priority: b.priority ?? 100, active: b.active ?? true,
      }).returning();
      await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'loyalty_pool.created', entityType: 'loyalty_pool', entityId: p!.id, after: this.out(p!) }, tx);
      return this.out(p!);
    } catch (e) {
      return mapDbError(e);
    }
  }

  async update(tx: Tx, venue: VenueScope, actor: string, id: string, raw: unknown) {
    const b = parseInput(updateBody, raw);
    const [cur] = await tx.select().from(loyaltyPools).where(and(eq(loyaltyPools.venueId, venue.id), eq(loyaltyPools.id, id), isNull(loyaltyPools.deletedAt))).limit(1).for('no key update');
    if (!cur) throw new AppException('NOT_FOUND', 'Loyalty pool not found');
    assertVersion(Number(cur.version), b.expectedVersion, 'loyalty pool');
    const scope = this.scopeFrom(b, scopeOf(cur));
    await this.assertRefs(tx, venue.id, scope);
    await this.assertNoTie(tx, venue.id, { scope, priority: b.priority ?? cur.priority, active: b.active ?? cur.active }, id);
    try {
      const [p] = await tx.update(loyaltyPools).set({
        ...(b.name !== undefined ? { name: b.name } : {}),
        ...(b.thresholdHours !== undefined ? { thresholdMinutes: Math.round(b.thresholdHours * 60) } : {}),
        ...(b.rewardHours !== undefined ? { rewardMinutes: Math.round(b.rewardHours * 60) } : {}),
        ...(b.repeatsPerMonth !== undefined ? { repeatsPerMonth: b.repeatsPerMonth } : {}),
        ...(b.expiryDays !== undefined ? { expiryDays: b.expiryDays } : {}),
        ...(b.priority !== undefined ? { priority: b.priority } : {}),
        ...(b.active !== undefined ? { active: b.active } : {}),
        ...this.scopeColumns(scope),
        version: sql`${loyaltyPools.version} + 1`, updatedAt: this.clock.now(),
      }).where(eq(loyaltyPools.id, id)).returning();
      await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'loyalty_pool.updated', entityType: 'loyalty_pool', entityId: id, before: this.out(cur), after: this.out(p!) }, tx);
      return this.out(p!);
    } catch (e) {
      return mapDbError(e);
    }
  }

  /** Fields omitted in a patch keep their current value. */
  private scopeFrom(b: Partial<Record<keyof PoolScope, unknown>>, base?: PoolScope): PoolScope {
    const list = (k: keyof PoolScope) => [...new Set((b[k] as string[] | undefined) ?? (base?.[k] as string[] | undefined) ?? [])];
    return {
      includedStationTypeIds: list('includedStationTypeIds'), excludedStationTypeIds: list('excludedStationTypeIds'),
      includedGameIds: list('includedGameIds'), excludedGameIds: list('excludedGameIds'),
      includedAccessoryIds: list('includedAccessoryIds'), excludedAccessoryIds: list('excludedAccessoryIds'),
      minPlayers: (b.minPlayers as number | undefined) ?? base?.minPlayers ?? 1,
      maxPlayers: b.maxPlayers === undefined ? base?.maxPlayers ?? null : (b.maxPlayers as number | null),
    };
  }

  private scopeColumns(s: PoolScope) {
    return {
      includedStationTypeIds: s.includedStationTypeIds, excludedStationTypeIds: s.excludedStationTypeIds, includedGameIds: s.includedGameIds, excludedGameIds: s.excludedGameIds,
      includedAccessoryIds: s.includedAccessoryIds, excludedAccessoryIds: s.excludedAccessoryIds, minPlayers: s.minPlayers, maxPlayers: s.maxPlayers,
    };
  }

  /** What saving this draft would change: the other loyalties it overlaps and which one earns where they meet. Writes nothing. */
  async preview(venue: VenueScope, raw: unknown) {
    const b = parseInput(previewBody, raw);
    let base: Row | undefined;
    if (b.id) {
      [base] = await this.db.select().from(loyaltyPools).where(and(eq(loyaltyPools.venueId, venue.id), eq(loyaltyPools.id, b.id), isNull(loyaltyPools.deletedAt))).limit(1);
      if (!base) throw new AppException('NOT_FOUND', 'Loyalty pool not found');
    }
    const scope = this.scopeFrom(b, base ? scopeOf(base) : undefined);
    await this.assertRefs(this.db, venue.id, scope);
    const overlaps = await this.overlapsOf(this.db, venue.id, { scope, priority: b.priority ?? base?.priority ?? 100, active: b.active ?? base?.active ?? true }, base?.id ?? null);
    return { overlaps, blocking: overlaps.some((o) => o.resolution === 'tie') };
  }

  /** What archiving or changing a pool touches: progress this month, free hours already earned, and bookings holding some. */
  async impact(venue: VenueScope, id: string) {
    const [pool] = await this.db.select().from(loyaltyPools).where(and(eq(loyaltyPools.venueId, venue.id), eq(loyaltyPools.id, id))).limit(1);
    if (!pool) throw new AppException('NOT_FOUND', 'Loyalty pool not found');
    const now = this.clock.now();
    const month = monthKey(now, venue.timezone);
    const prog = await this.db.select({ customerId: loyaltyPoolProgress.customerId, paid: loyaltyPoolProgress.paidMinutes }).from(loyaltyPoolProgress)
      .where(and(eq(loyaltyPoolProgress.venueId, venue.id), eq(loyaltyPoolProgress.poolId, id), eq(loyaltyPoolProgress.month, month)));
    const grants = await this.db.select({ grantId: rewardGrants.id, customerId: rewardGrants.customerId, n: sql<string>`coalesce(sum(${benefitLedger.minutesDelta}), 0)::text` }).from(rewardGrants)
      .leftJoin(benefitLedger, eq(benefitLedger.grantId, rewardGrants.id))
      .where(and(eq(rewardGrants.venueId, venue.id), eq(rewardGrants.loyaltyPoolId, id), gt(rewardGrants.expiresAt, now))).groupBy(rewardGrants.id, rewardGrants.customerId);
    const held = grants.filter((g) => Number(g.n) > 0);
    const reserved = await this.db.select({ bookingId: rewardReservations.bookingId, minutes: rewardReservations.minutes }).from(rewardReservations)
      .innerJoin(rewardGrants, and(eq(rewardGrants.venueId, rewardReservations.venueId), eq(rewardGrants.id, rewardReservations.grantId)))
      .where(and(eq(rewardReservations.venueId, venue.id), eq(rewardGrants.loyaltyPoolId, id), eq(rewardReservations.state, 'reserved')));
    return {
      poolId: id, name: pool.name, month,
      customersWithProgress: new Set(prog.filter((p) => p.paid > 0).map((p) => p.customerId)).size,
      hoursCountedThisMonth: prog.reduce((s, p) => s + p.paid, 0) / 60,
      customersWithFreeHours: new Set(held.map((g) => g.customerId)).size,
      freeHoursAvailable: held.reduce((s, g) => s + Number(g.n), 0) / 60,
      bookingsHoldingFreeHours: new Set(reserved.map((r) => r.bookingId)).size,
      reservedFreeHours: reserved.reduce((s, r) => s + r.minutes, 0) / 60,
    };
  }

  /**
   * Retires a pool: it stops earning and disappears from the list. Free hours already earned stay redeemable until they
   * expire (redemption only checks that the booking is inside the pool's scope), and hours already reserved are untouched.
   */
  async archive(tx: Tx, venue: VenueScope, actor: string, id: string, raw: unknown) {
    const b = parseInput(archiveBody, raw);
    const [cur] = await tx.select().from(loyaltyPools).where(and(eq(loyaltyPools.venueId, venue.id), eq(loyaltyPools.id, id))).limit(1).for('no key update');
    if (!cur) throw new AppException('NOT_FOUND', 'Loyalty pool not found');
    if (cur.deletedAt) return this.out(cur);
    assertVersion(Number(cur.version), b.expectedVersion, 'loyalty pool');
    const impact = await this.impact(venue, id);
    const [p] = await tx.update(loyaltyPools).set({ deletedAt: this.clock.now(), deletedBy: actor, active: false, version: sql`${loyaltyPools.version} + 1`, updatedAt: this.clock.now() }).where(eq(loyaltyPools.id, id)).returning();
    await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'loyalty_pool.archived', entityType: 'loyalty_pool', entityId: id, reason: b.reason ?? null, before: this.out(cur), after: { impact } }, tx);
    return this.out(p!);
  }
}
