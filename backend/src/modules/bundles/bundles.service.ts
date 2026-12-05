import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, ilike, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { VenueScope } from '../../common/auth/principal';
import { ClockService } from '../../common/clock';
import type { Tx } from '../../common/db/tx';
import { AppException } from '../../common/errors/app-exception';
import { decodeCursor, encodeCursor, parseLimit } from '../../common/pagination';
import { assertVersion } from '../../common/version';
import { parseInput } from '../../common/zod-body';
import { DB, type Database } from '../../db/db.module';
import { bookings, bundleStations, bundles, stations } from '../../db/schema';
import { AuditService } from '../audit/audit.service';
import { mapDbError } from '../catalog/catalog.service';

const money = z.union([z.string().regex(/^\d{1,15}$/), z.number().int().min(0).max(999_999_999_999)]).transform((v) => Number(v));
const fields = {
  name: z.string().trim().min(1).max(120),
  stationIds: z.array(z.uuid()).min(2).max(50),
  playerCount: z.number().int().min(1).max(100),
  ratePerHourMinor: money,
  halfHourPriceMinor: money.nullable(),
  allowAccessory: z.boolean(),
  active: z.boolean(),
};
const createBody = z.strictObject({ name: fields.name, stationIds: fields.stationIds, playerCount: fields.playerCount, ratePerHourMinor: fields.ratePerHourMinor, halfHourPriceMinor: fields.halfHourPriceMinor.optional(), allowAccessory: fields.allowAccessory.optional(), active: fields.active.optional() });
const updateBody = z.strictObject({ expectedVersion: z.number().int().min(1), name: fields.name.optional(), stationIds: fields.stationIds.optional(), playerCount: fields.playerCount.optional(), ratePerHourMinor: fields.ratePerHourMinor.optional(), halfHourPriceMinor: fields.halfHourPriceMinor.optional(), allowAccessory: fields.allowAccessory.optional(), active: fields.active.optional() });
const archiveBody = z.strictObject({ expectedVersion: z.number().int().min(1), reason: z.string().trim().max(500).optional() });
const LIVE = ['pending_payment', 'confirmed', 'live', 'released_attention'] as const;

type Row = typeof bundles.$inferSelect;

@Injectable()
export class BundlesService {
  constructor(@Inject(DB) private readonly db: Database, private readonly audit: AuditService, private readonly clock: ClockService) {}

  private out(b: Row, stationIds: string[]) {
    return {
      id: b.id, version: Number(b.version), name: b.name, stationIds, playerCount: b.playerCount, ratePerHourMinor: String(b.ratePerHourMinor),
      halfHourPriceMinor: b.halfHourPriceMinor === null ? null : String(b.halfHourPriceMinor), allowAccessory: b.allowAccessory, active: b.active,
      archivedAt: b.deletedAt?.toISOString() ?? null, createdAt: b.createdAt.toISOString(), updatedAt: b.updatedAt.toISOString(),
    };
  }

  private async members(r: Pick<Database, 'select'>, ids: string[]): Promise<Map<string, string[]>> {
    const m = new Map<string, string[]>();
    if (!ids.length) return m;
    for (const x of await r.select({ b: bundleStations.bundleId, s: bundleStations.stationId }).from(bundleStations).where(inArray(bundleStations.bundleId, ids))) (m.get(x.b) ?? m.set(x.b, []).get(x.b)!).push(x.s);
    for (const v of m.values()) v.sort();
    return m;
  }

  private async assertStations(tx: Pick<Database, 'select'>, venueId: string, ids: string[]) {
    if (new Set(ids).size !== ids.length) throw new AppException('INVALID_INPUT', 'A station can only be in a bundle once', { fieldErrors: [{ path: 'stationIds', message: 'duplicate station', code: 'duplicate' }] });
    const rows = await tx.select({ id: stations.id, active: stations.active, deletedAt: stations.deletedAt }).from(stations).where(and(eq(stations.venueId, venueId), inArray(stations.id, ids)));
    if (rows.length !== ids.length) throw new AppException('INVALID_INPUT', 'A station does not exist in this venue', { fieldErrors: [{ path: 'stationIds', message: 'not found', code: 'reference' }] });
    if (rows.some((r) => r.deletedAt)) throw new AppException('RESOURCE_INACTIVE', 'A station of the bundle is archived');
  }

  private check(halfHour: number | null, rate: number) {
    if (halfHour !== null && halfHour > rate) throw new AppException('INVALID_INPUT', 'The 30 minute price cannot be higher than the hourly price', { fieldErrors: [{ path: 'halfHourPriceMinor', message: 'higher than the hourly price', code: 'invalid' }] });
  }

  async list(venue: VenueScope, q: { q?: string; status?: string; cursor?: string; limit?: unknown }) {
    const limit = parseLimit(q.limit);
    const cursor = decodeCursor(q.cursor);
    const status = q.status ?? 'active';
    if (!['active', 'archived', 'all'].includes(status)) throw new AppException('INVALID_INPUT', 'status must be active, archived or all', { fieldErrors: [{ path: 'status', message: 'invalid' }] });
    const rows = await this.db.select().from(bundles).where(and(
      eq(bundles.venueId, venue.id),
      status === 'active' ? isNull(bundles.deletedAt) : status === 'archived' ? isNotNull(bundles.deletedAt) : undefined,
      q.q ? ilike(bundles.name, `%${q.q.replace(/[\\%_]/g, '\\$&')}%`) : undefined,
      cursor ? or(lt(bundles.createdAt, new Date(cursor.t)), and(eq(bundles.createdAt, new Date(cursor.t)), lt(bundles.id, cursor.id))) : undefined,
    )).orderBy(desc(bundles.createdAt), desc(bundles.id)).limit(limit + 1);
    const items = rows.slice(0, limit);
    const m = await this.members(this.db, items.map((x) => x.id));
    const last = items[items.length - 1];
    return { items: items.map((b) => this.out(b, m.get(b.id) ?? [])), nextCursor: rows.length > limit && last ? encodeCursor({ t: last.createdAt.toISOString(), id: last.id }) : null };
  }

  async get(venue: VenueScope, id: string) {
    const [b] = await this.db.select().from(bundles).where(and(eq(bundles.venueId, venue.id), eq(bundles.id, id))).limit(1);
    if (!b) throw new AppException('NOT_FOUND', 'Bundle not found');
    return this.out(b, (await this.members(this.db, [id])).get(id) ?? []);
  }

  async create(tx: Tx, venue: VenueScope, actor: string, raw: unknown) {
    const b = parseInput(createBody, raw);
    await this.assertStations(tx, venue.id, b.stationIds);
    this.check(b.halfHourPriceMinor ?? null, b.ratePerHourMinor);
    try {
      const [row] = await tx.insert(bundles).values({ orgId: venue.orgId, venueId: venue.id, name: b.name, playerCount: b.playerCount, ratePerHourMinor: b.ratePerHourMinor, halfHourPriceMinor: b.halfHourPriceMinor ?? null, allowAccessory: b.allowAccessory ?? false, active: b.active ?? true }).returning();
      await tx.insert(bundleStations).values(b.stationIds.map((s) => ({ venueId: venue.id, bundleId: row!.id, stationId: s })));
      const out = this.out(row!, [...b.stationIds].sort());
      await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'bundle.created', entityType: 'bundle', entityId: row!.id, after: out }, tx);
      return out;
    } catch (e) {
      if (e instanceof AppException) throw e;
      return mapDbError(e);
    }
  }

  async update(tx: Tx, venue: VenueScope, actor: string, id: string, raw: unknown) {
    const b = parseInput(updateBody, raw);
    const [cur] = await tx.select().from(bundles).where(and(eq(bundles.venueId, venue.id), eq(bundles.id, id))).limit(1).for('no key update');
    if (!cur) throw new AppException('NOT_FOUND', 'Bundle not found');
    assertVersion(Number(cur.version), b.expectedVersion, 'bundle');
    const rate = b.ratePerHourMinor ?? Number(cur.ratePerHourMinor);
    const half = b.halfHourPriceMinor !== undefined ? b.halfHourPriceMinor : cur.halfHourPriceMinor === null ? null : Number(cur.halfHourPriceMinor);
    this.check(half, rate);
    // Open bookings were validated against the current members, player count and accessory flag; admin shift and adjust re-validate them.
    const breaking = Boolean(b.stationIds) || (b.playerCount !== undefined && b.playerCount !== cur.playerCount) || (b.allowAccessory === false && cur.allowAccessory);
    if (b.stationIds) await this.assertStations(tx, venue.id, b.stationIds);
    if (breaking) {
      const [n] = await tx.select({ n: sql<number>`count(*)::int` }).from(bookings).where(and(eq(bookings.venueId, venue.id), eq(bookings.bundleId, id), inArray(bookings.state, [...LIVE])));
      if ((n?.n ?? 0) > 0) throw new AppException('CONFIG_BOOKING_CONFLICT', 'Open bookings use this bundle; its stations, player count and accessory permission cannot change until they finish', { details: { openBookings: n!.n } });
    }
    try {
      const [row] = await tx.update(bundles).set({
        ...(b.name !== undefined ? { name: b.name } : {}), ...(b.playerCount !== undefined ? { playerCount: b.playerCount } : {}), ratePerHourMinor: rate, halfHourPriceMinor: half,
        ...(b.allowAccessory !== undefined ? { allowAccessory: b.allowAccessory } : {}), ...(b.active !== undefined ? { active: b.active } : {}),
        version: sql`${bundles.version} + 1`, updatedAt: this.clock.now(),
      }).where(eq(bundles.id, id)).returning();
      if (b.stationIds) {
        await tx.delete(bundleStations).where(eq(bundleStations.bundleId, id));
        await tx.insert(bundleStations).values(b.stationIds.map((s) => ({ venueId: venue.id, bundleId: id, stationId: s })));
      }
      const out = this.out(row!, (await this.members(tx, [id])).get(id) ?? []);
      await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'bundle.updated', entityType: 'bundle', entityId: id, after: out }, tx);
      return out;
    } catch (e) {
      if (e instanceof AppException) throw e;
      return mapDbError(e);
    }
  }

  async archive(tx: Tx, venue: VenueScope, actor: string, id: string, raw: unknown, restore = false) {
    const b = parseInput(restore ? archiveBody.omit({ reason: true }) : archiveBody, raw);
    const [cur] = await tx.select().from(bundles).where(and(eq(bundles.venueId, venue.id), eq(bundles.id, id))).limit(1).for('no key update');
    if (!cur) throw new AppException('NOT_FOUND', 'Bundle not found');
    assertVersion(Number(cur.version), b.expectedVersion, 'bundle');
    if (!restore) {
      const [n] = await tx.select({ n: sql<number>`count(*)::int` }).from(bookings).where(and(eq(bookings.venueId, venue.id), eq(bookings.bundleId, id), inArray(bookings.state, [...LIVE])));
      if ((n?.n ?? 0) > 0) throw new AppException('CONFIG_BOOKING_CONFLICT', 'Open bookings use this bundle; archive it after they finish', { details: { openBookings: n!.n } });
    }
    try {
      const [row] = await tx.update(bundles).set({ deletedAt: restore ? null : this.clock.now(), deletedBy: restore ? null : actor, version: sql`${bundles.version} + 1`, updatedAt: this.clock.now() }).where(eq(bundles.id, id)).returning();
      await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: restore ? 'bundle.restored' : 'bundle.archived', entityType: 'bundle', entityId: id }, tx);
      return this.out(row!, (await this.members(tx, [id])).get(id) ?? []);
    } catch (e) {
      return mapDbError(e);
    }
  }
}
