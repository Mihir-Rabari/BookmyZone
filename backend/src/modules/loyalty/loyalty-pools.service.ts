import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { VenueScope } from '../../common/auth/principal';
import { ClockService } from '../../common/clock';
import type { Tx } from '../../common/db/tx';
import { AppException } from '../../common/errors/app-exception';
import { assertVersion } from '../../common/version';
import { parseInput } from '../../common/zod-body';
import { DB, type Database } from '../../db/db.module';
import { accessories, loyaltyPools, stationTypes } from '../../db/schema';
import { AuditService } from '../audit/audit.service';
import { mapDbError } from '../catalog/catalog.service';

/** Hours may be fractional but must be a whole number of minutes (for example 0.5 or 10). */
const hours = z.number().positive().max(10000).refine((h) => Number.isInteger(Math.round(h * 60 * 1000) / 1000) && Number.isInteger(h * 60), 'must be a whole number of minutes');
const ids = z.array(z.uuid()).max(500);
const f = { name: z.string().trim().min(1).max(120), thresholdHours: hours, rewardHours: hours, repeatsPerMonth: z.number().int().min(1).max(1000).nullable(), expiryDays: z.number().int().min(1).max(3650), excludedStationTypeIds: ids, excludedAccessoryIds: ids, active: z.boolean() };
const createBody = z.strictObject({ name: f.name, thresholdHours: f.thresholdHours, rewardHours: f.rewardHours, repeatsPerMonth: f.repeatsPerMonth.optional(), expiryDays: f.expiryDays.optional(), excludedStationTypeIds: f.excludedStationTypeIds.optional(), excludedAccessoryIds: f.excludedAccessoryIds.optional(), active: f.active.optional() });
const updateBody = z.strictObject({ expectedVersion: z.number().int().min(1), name: f.name.optional(), thresholdHours: f.thresholdHours.optional(), rewardHours: f.rewardHours.optional(), repeatsPerMonth: f.repeatsPerMonth.optional(), expiryDays: f.expiryDays.optional(), excludedStationTypeIds: f.excludedStationTypeIds.optional(), excludedAccessoryIds: f.excludedAccessoryIds.optional(), active: f.active.optional() });

type Row = typeof loyaltyPools.$inferSelect;

@Injectable()
export class LoyaltyPoolsService {
  constructor(@Inject(DB) private readonly db: Database, private readonly audit: AuditService, private readonly clock: ClockService) {}

  private out(p: Row) {
    return {
      id: p.id, version: Number(p.version), name: p.name, thresholdHours: p.thresholdMinutes / 60, rewardHours: p.rewardMinutes / 60, repeatsPerMonth: p.repeatsPerMonth, expiryDays: p.expiryDays,
      excludedStationTypeIds: p.excludedStationTypeIds as string[], excludedAccessoryIds: p.excludedAccessoryIds as string[], active: p.active,
      createdAt: p.createdAt.toISOString(), updatedAt: p.updatedAt.toISOString(),
    };
  }

  private async assertRefs(tx: Pick<Database, 'select'>, venueId: string, typeIds: string[], accIds: string[]) {
    const bad = (path: string) => new AppException('INVALID_INPUT', 'A referenced record does not exist in this venue', { fieldErrors: [{ path, message: 'not found', code: 'reference' }] });
    if (typeIds.length && (await tx.select({ id: stationTypes.id }).from(stationTypes).where(and(eq(stationTypes.venueId, venueId), inArray(stationTypes.id, typeIds)))).length !== new Set(typeIds).size) throw bad('excludedStationTypeIds');
    if (accIds.length && (await tx.select({ id: accessories.id }).from(accessories).where(and(eq(accessories.venueId, venueId), inArray(accessories.id, accIds)))).length !== new Set(accIds).size) throw bad('excludedAccessoryIds');
  }

  async list(venue: VenueScope) {
    const rows = await this.db.select().from(loyaltyPools).where(and(eq(loyaltyPools.venueId, venue.id), isNull(loyaltyPools.deletedAt))).orderBy(asc(loyaltyPools.name));
    return { items: rows.map((p) => this.out(p)) };
  }

  async create(tx: Tx, venue: VenueScope, actor: string, raw: unknown) {
    const b = parseInput(createBody, raw);
    await this.assertRefs(tx, venue.id, b.excludedStationTypeIds ?? [], b.excludedAccessoryIds ?? []);
    try {
      const [p] = await tx.insert(loyaltyPools).values({
        orgId: venue.orgId, venueId: venue.id, name: b.name, thresholdMinutes: Math.round(b.thresholdHours * 60), rewardMinutes: Math.round(b.rewardHours * 60),
        repeatsPerMonth: b.repeatsPerMonth ?? null, ...(b.expiryDays ? { expiryDays: b.expiryDays } : {}),
        excludedStationTypeIds: [...new Set(b.excludedStationTypeIds ?? [])], excludedAccessoryIds: [...new Set(b.excludedAccessoryIds ?? [])], active: b.active ?? true,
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
    await this.assertRefs(tx, venue.id, b.excludedStationTypeIds ?? [], b.excludedAccessoryIds ?? []);
    try {
      const [p] = await tx.update(loyaltyPools).set({
        ...(b.name !== undefined ? { name: b.name } : {}),
        ...(b.thresholdHours !== undefined ? { thresholdMinutes: Math.round(b.thresholdHours * 60) } : {}),
        ...(b.rewardHours !== undefined ? { rewardMinutes: Math.round(b.rewardHours * 60) } : {}),
        ...(b.repeatsPerMonth !== undefined ? { repeatsPerMonth: b.repeatsPerMonth } : {}),
        ...(b.expiryDays !== undefined ? { expiryDays: b.expiryDays } : {}),
        ...(b.excludedStationTypeIds ? { excludedStationTypeIds: [...new Set(b.excludedStationTypeIds)] } : {}),
        ...(b.excludedAccessoryIds ? { excludedAccessoryIds: [...new Set(b.excludedAccessoryIds)] } : {}),
        ...(b.active !== undefined ? { active: b.active } : {}),
        version: sql`${loyaltyPools.version} + 1`, updatedAt: this.clock.now(),
      }).where(eq(loyaltyPools.id, id)).returning();
      await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'loyalty_pool.updated', entityType: 'loyalty_pool', entityId: id, after: this.out(p!) }, tx);
      return this.out(p!);
    } catch (e) {
      return mapDbError(e);
    }
  }
}
