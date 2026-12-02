import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, isNull, lt, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { VenueScope } from '../../common/auth/principal';
import { ClockService } from '../../common/clock';
import { pgCode, type Tx } from '../../common/db/tx';
import { AppException } from '../../common/errors/app-exception';
import { decodeCursor, encodeCursor, parseLimit } from '../../common/pagination';
import { assertVersion } from '../../common/version';
import { parseInput } from '../../common/zod-body';
import { DB, type Database } from '../../db/db.module';
import { accessories, accessoryAllocations, assets, maintenance, stationAllocations, stations } from '../../db/schema';
import { AuditService } from '../audit/audit.service';
import { BookingContextService } from '../bookings/booking-context.service';
import { mapDbError } from '../catalog/catalog.service';

type Row = typeof maintenance.$inferSelect;

const createBody = z.strictObject({
  stationId: z.uuid().optional(), accessoryId: z.uuid().optional(), assetId: z.uuid().optional(),
  startAt: z.iso.datetime(), endAt: z.iso.datetime(), qty: z.number().int().min(1).optional(), reason: z.string().trim().min(1).max(500),
});
const updateBody = z.strictObject({
  expectedVersion: z.number().int().min(1), reason: z.string().trim().min(1).max(500).optional(),
  startAt: z.iso.datetime().optional(), endAt: z.iso.datetime().optional(), qty: z.number().int().min(1).optional(),
  status: z.enum(['scheduled', 'active', 'completed', 'cancelled']).optional(),
});

@Injectable()
export class MaintenanceService {
  constructor(@Inject(DB) private readonly db: Database, private readonly ctx: BookingContextService, private readonly audit: AuditService, private readonly clock: ClockService) {}

  private out(m: Row) {
    return { id: m.id, version: Number(m.version), stationId: m.stationId, accessoryId: m.accessoryId, assetId: m.assetId, startAt: m.startAt.toISOString(), endAt: m.endAt.toISOString(), qty: m.qty, reason: m.reason, status: m.status, createdAt: m.createdAt.toISOString(), updatedAt: m.updatedAt.toISOString() };
  }

  async list(venue: VenueScope, q: { status?: string; cursor?: string; limit?: unknown }) {
    const limit = parseLimit(q.limit);
    const cursor = decodeCursor(q.cursor);
    const rows = await this.db.select().from(maintenance).where(and(
      eq(maintenance.venueId, venue.id),
      q.status === 'active' ? sql`${maintenance.status} in ('scheduled','active')` : q.status === 'archived' ? sql`${maintenance.status} in ('completed','cancelled')` : undefined,
      cursor ? or(lt(maintenance.createdAt, new Date(cursor.t)), and(eq(maintenance.createdAt, new Date(cursor.t)), lt(maintenance.id, cursor.id))) : undefined,
    )).orderBy(desc(maintenance.createdAt), desc(maintenance.id)).limit(limit + 1);
    const items = rows.slice(0, limit);
    const last = items[items.length - 1];
    return { items: items.map((m) => this.out(m)), nextCursor: rows.length > limit && last ? encodeCursor({ t: last.createdAt.toISOString(), id: last.id }) : null };
  }

  async get(venue: VenueScope, id: string) {
    const [m] = await this.db.select().from(maintenance).where(and(eq(maintenance.venueId, venue.id), eq(maintenance.id, id))).limit(1);
    if (!m) throw new AppException('NOT_FOUND', 'Maintenance window not found');
    return this.out(m);
  }

  private async allocate(tx: Tx, venue: VenueScope, m: Row): Promise<void> {
    const start = m.startAt;
    const end = m.endAt;
    const stationIds: string[] = [];
    if (m.stationId) stationIds.push(m.stationId);
    if (m.assetId) {
      const linked = await tx.select({ id: stations.id }).from(stations).where(and(eq(stations.venueId, venue.id), eq(stations.assetId, m.assetId), isNull(stations.deletedAt))).orderBy(asc(stations.id));
      stationIds.push(...linked.map((s) => s.id));
    }
    if (m.accessoryId) {
      await this.ctx.lockAndCheckStock(tx, venue.id, m.accessoryId, start, end, m.qty ?? 1);
      await tx.insert(accessoryAllocations).values({ venueId: venue.id, maintenanceId: m.id, accessoryId: m.accessoryId, startAt: start, endAt: end, qty: m.qty ?? 1 });
    }
    for (const stationId of stationIds) {
      await this.ctx.lockStation(tx, venue.id, stationId);
      try {
        await tx.insert(stationAllocations).values({ venueId: venue.id, maintenanceId: m.id, stationId, startAt: start, endAt: end });
      } catch (e) {
        if (pgCode(e) === '23P01') throw new AppException('STATION_CONFLICT', 'The station already has a reservation or maintenance in this window; resolve the booking first');
        throw e;
      }
    }
  }

  private async release(tx: Tx, id: string): Promise<void> {
    const now = this.clock.now();
    await tx.update(stationAllocations).set({ active: false, releasedAt: now, updatedAt: now }).where(and(eq(stationAllocations.maintenanceId, id), eq(stationAllocations.active, true)));
    await tx.update(accessoryAllocations).set({ active: false, releasedAt: now, updatedAt: now }).where(and(eq(accessoryAllocations.maintenanceId, id), eq(accessoryAllocations.active, true)));
  }

  async create(tx: Tx, venue: VenueScope, actor: string, raw: unknown) {
    const b = parseInput(createBody, raw);
    const targets = [b.stationId, b.accessoryId, b.assetId].filter(Boolean).length;
    if (targets !== 1) throw new AppException('INVALID_INPUT', 'Exactly one of stationId, accessoryId, assetId is required', { fieldErrors: [{ path: 'stationId', message: 'exactly one target', code: 'target' }] });
    if (b.accessoryId && !b.qty) throw new AppException('INVALID_INPUT', 'qty is required for accessory maintenance', { fieldErrors: [{ path: 'qty', message: 'required', code: 'required' }] });
    if (!b.accessoryId && b.qty) throw new AppException('INVALID_INPUT', 'qty only applies to accessory maintenance', { fieldErrors: [{ path: 'qty', message: 'not allowed', code: 'invalid' }] });
    const startAt = new Date(b.startAt);
    const endAt = new Date(b.endAt);
    if (endAt <= startAt) throw new AppException('INVALID_INTERVAL', 'endAt must be after startAt');
    await this.assertTargetInVenue(tx, venue.id, b);
    try {
      const [m] = await tx.insert(maintenance).values({ orgId: venue.orgId, venueId: venue.id, stationId: b.stationId ?? null, accessoryId: b.accessoryId ?? null, assetId: b.assetId ?? null, startAt, endAt, qty: b.qty ?? null, reason: b.reason, status: startAt <= this.clock.now() ? 'active' : 'scheduled' }).returning();
      await this.allocate(tx, venue, m!);
      await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'maintenance.created', entityType: 'maintenance', entityId: m!.id, after: this.out(m!) }, tx);
      return this.out(m!);
    } catch (e) {
      if (e instanceof AppException) throw e;
      return mapDbError(e);
    }
  }

  private async assertTargetInVenue(tx: Tx, venueId: string, b: { stationId?: string; accessoryId?: string; assetId?: string }) {
    const check = async (found: unknown, name: string) => { if (!found) throw new AppException('NOT_FOUND', `${name} not found`); };
    if (b.stationId) await check((await tx.select({ id: stations.id }).from(stations).where(and(eq(stations.venueId, venueId), eq(stations.id, b.stationId), isNull(stations.deletedAt))).limit(1))[0], 'Station');
    if (b.accessoryId) await check((await tx.select({ id: accessories.id }).from(accessories).where(and(eq(accessories.venueId, venueId), eq(accessories.id, b.accessoryId), isNull(accessories.deletedAt))).limit(1))[0], 'Accessory');
    if (b.assetId) await check((await tx.select({ id: assets.id }).from(assets).where(and(eq(assets.venueId, venueId), eq(assets.id, b.assetId), isNull(assets.deletedAt))).limit(1))[0], 'Asset');
  }

  async update(tx: Tx, venue: VenueScope, actor: string, id: string, raw: unknown) {
    const b = parseInput(updateBody, raw);
    const [m] = await tx.select().from(maintenance).where(and(eq(maintenance.venueId, venue.id), eq(maintenance.id, id))).limit(1).for('update');
    if (!m) throw new AppException('NOT_FOUND', 'Maintenance window not found');
    assertVersion(Number(m.version), b.expectedVersion, 'maintenance window');
    if (m.status === 'cancelled' || m.status === 'completed') throw new AppException('INVALID_TRANSITION', `A ${m.status} maintenance window cannot be changed`);
    const startAt = b.startAt ? new Date(b.startAt) : m.startAt;
    const endAt = b.endAt ? new Date(b.endAt) : m.endAt;
    if (endAt <= startAt) throw new AppException('INVALID_INTERVAL', 'endAt must be after startAt');
    if (b.qty && !m.accessoryId) throw new AppException('INVALID_INPUT', 'qty only applies to accessory maintenance', { fieldErrors: [{ path: 'qty', message: 'not allowed', code: 'invalid' }] });
    const status = b.status ?? m.status;
    try {
      const [u] = await tx.update(maintenance).set({ startAt, endAt, qty: b.qty ?? m.qty, reason: b.reason ?? m.reason, status, version: sql`${maintenance.version} + 1`, updatedAt: this.clock.now() }).where(eq(maintenance.id, id)).returning();
      await this.release(tx, id);
      if (status === 'scheduled' || status === 'active') await this.allocate(tx, venue, u!);
      await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'maintenance.updated', entityType: 'maintenance', entityId: id, before: this.out(m), after: this.out(u!) }, tx);
      return this.out(u!);
    } catch (e) {
      if (e instanceof AppException) throw e;
      return mapDbError(e);
    }
  }
}
