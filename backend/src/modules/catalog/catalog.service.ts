import { Inject, Injectable } from '@nestjs/common';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { and, desc, eq, gt, ilike, inArray, isNotNull, isNull, lt, notInArray, or, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import type { VenueScope } from '../../common/auth/principal';
import { ClockService } from '../../common/clock';
import { pgCode, pgConstraint, type Tx } from '../../common/db/tx';
import { AppException } from '../../common/errors/app-exception';
import { decodeCursor, encodeCursor, parseLimit } from '../../common/pagination';
import { assertVersion } from '../../common/version';
import { parseInput } from '../../common/zod-body';
import { DB, type Database } from '../../db/db.module';
import { accessories, accessoryAllocations, accessoryStation, assetCategories, assets, bookings, gameAccessory, gameStation, stationTypes, stations } from '../../db/schema';
import { customerStats } from '../billing/customer-stats';
import { AuditService } from '../audit/audit.service';
import { peakUsage } from '../bookings/stock';
import { MembershipEvalService } from '../memberships/membership-eval.service';
import { column, RESOURCES, type ResourceDef } from './resources';

type Row = Record<string, unknown>;
const LIVE = ['pending_payment', 'confirmed', 'live', 'released_attention'] as const;

export function mapDbError(err: unknown): never {
  const code = pgCode(err);
  if (code === '23505') throw new AppException('INVALID_INPUT', 'A record with the same unique value already exists', { fieldErrors: [{ path: constraintField(pgConstraint(err)), message: 'already exists', code: 'duplicate' }] });
  if (code === '23503') throw new AppException('INVALID_INPUT', 'A referenced record does not exist in this venue', { fieldErrors: [{ path: constraintField(pgConstraint(err)), message: 'reference not found', code: 'reference' }] });
  if (code === '23514') throw new AppException('INVALID_INPUT', 'A value violates a configuration constraint', { fieldErrors: [{ path: constraintField(pgConstraint(err)), message: 'constraint violated', code: 'constraint' }] });
  throw err;
}
const constraintField = (c: string | undefined) => (c ?? 'body').replace(/_(uq|fk|chk)$/, '');

@Injectable()
export class CatalogService {
  constructor(@Inject(DB) private readonly db: Database, private readonly audit: AuditService, private readonly clock: ClockService, private readonly memberships: MembershipEvalService) {}

  def(slug: string): ResourceDef {
    const d = RESOURCES[slug];
    if (!d) throw new Error(`unknown resource ${slug}`);
    return d;
  }

  private createSchema(d: ResourceDef) {
    const shape = Object.fromEntries(Object.entries(d.fields).map(([k, f]) => [k, d.required.includes(k) ? f.schema : f.schema.optional()]));
    return z.strictObject({ ...shape, ...(d.compat ? { compatibleStationIds: z.array(z.uuid()).max(500).optional() } : {}), ...(d.compat === 'game' ? { compatibleAccessoryIds: z.array(z.uuid()).max(500).optional() } : {}) });
  }
  private updateSchema(d: ResourceDef) {
    const shape = Object.fromEntries(Object.entries(d.fields).map(([k, f]) => [k, f.schema.optional()]));
    return z.strictObject({ expectedVersion: z.number().int().min(1), ...shape, ...(d.compat ? { compatibleStationIds: z.array(z.uuid()).max(500).optional() } : {}), ...(d.compat === 'game' ? { compatibleAccessoryIds: z.array(z.uuid()).max(500).optional() } : {}) });
  }

  private toApi(d: ResourceDef, row: Row, compat?: string[], accessoryCompat?: string[]) {
    const out: Record<string, unknown> = { id: row['id'], version: Number(row['version']), createdAt: (row['createdAt'] as Date).toISOString(), updatedAt: (row['updatedAt'] as Date).toISOString() };
    for (const [k, f] of Object.entries(d.fields)) {
      const v = row[f.prop];
      out[k] = f.out ? (f.out as (x: unknown) => unknown)(v) : v instanceof Date ? v.toISOString() : v ?? null;
    }
    out['archivedAt'] = row['deletedAt'] ? (row['deletedAt'] as Date).toISOString() : null;
    if (d.compat) out['compatibleStationIds'] = compat ?? [];
    if (d.compat === 'game') out['compatibleAccessoryIds'] = accessoryCompat ?? [];
    return out;
  }

  /** Customers carry read-only totals (total spend, booking count); other resources pass through untouched. */
  private async withStats<T extends Record<string, unknown>>(d: ResourceDef, venue: VenueScope, items: T[], r: Pick<Database, 'execute'> = this.db): Promise<T[]> {
    if (d.slug !== 'customers' || items.length === 0) return items;
    const stats = await customerStats(r, venue.id, items.map((i) => i['id'] as string));
    return items.map((i) => {
      const x = stats.get(i['id'] as string)!;
      return { ...i, totalSpend: { amountMinor: String(x.totalSpendMinor), currency: venue.currency }, bookingCount: x.bookingCount };
    });
  }

  private async compatMap(d: ResourceDef, venueId: string, ids: string[], r: Pick<Database, 'select'> = this.db): Promise<Map<string, string[]>> {
    const m = new Map<string, string[]>();
    if (!d.compat || ids.length === 0) return m;
    const [t, idCol] = d.compat === 'game' ? [gameStation, gameStation.gameId] : [accessoryStation, accessoryStation.accessoryId];
    const rows = await r.select({ id: idCol, stationId: t.stationId }).from(t).where(and(eq(t.venueId, venueId), inArray(idCol, ids)));
    for (const x of rows) (m.get(x.id) ?? m.set(x.id, []).get(x.id)!).push(x.stationId);
    return m;
  }

  /** Accessories each game works with. Empty means it accepts any accessory that fits the station. */
  private async gameAccessoryMap(d: ResourceDef, venueId: string, ids: string[], r: Pick<Database, 'select'> = this.db): Promise<Map<string, string[]>> {
    const m = new Map<string, string[]>();
    if (d.compat !== 'game' || ids.length === 0) return m;
    const rows = await r.select({ id: gameAccessory.gameId, a: gameAccessory.accessoryId }).from(gameAccessory).where(and(eq(gameAccessory.venueId, venueId), inArray(gameAccessory.gameId, ids)));
    for (const x of rows) (m.get(x.id) ?? m.set(x.id, []).get(x.id)!).push(x.a);
    return m;
  }

  async list(venue: VenueScope, slug: string, q: { q?: string; status?: string; cursor?: string; limit?: unknown }) {
    const d = this.def(slug);
    const t = d.table as never;
    const cols = { id: column(d.table, 'id'), created: column(d.table, 'createdAt'), venue: column(d.table, 'venueId'), deleted: column(d.table, 'deletedAt') };
    const limit = parseLimit(q.limit);
    const cursor = decodeCursor(q.cursor);
    const status = q.status ?? 'active';
    if (!['active', 'archived', 'all'].includes(status)) throw new AppException('INVALID_INPUT', 'status must be active, archived or all', { fieldErrors: [{ path: 'status', message: 'invalid' }] });
    const where: (SQL | undefined)[] = [
      eq(cols.venue, venue.id),
      status === 'active' ? isNull(cols.deleted) : status === 'archived' ? isNotNull(cols.deleted) : undefined,
      q.q ? ilike(column(d.table, d.searchProp), `%${q.q.replace(/[\\%_]/g, '\\$&')}%`) : undefined,
      cursor ? or(lt(cols.created, new Date(cursor.t)), and(eq(cols.created, new Date(cursor.t)), lt(cols.id, cursor.id))) : undefined,
    ];
    const rows = (await this.db.select().from(t).where(and(...where)).orderBy(desc(cols.created), desc(cols.id)).limit(limit + 1)) as Row[];
    const items = rows.slice(0, limit);
    const cm = await this.compatMap(d, venue.id, items.map((r) => r['id'] as string));
    const am = await this.gameAccessoryMap(d, venue.id, items.map((r) => r['id'] as string));
    const last = items[items.length - 1];
    return {
      items: await this.withStats(d, venue, items.map((r) => this.toApi(d, r, cm.get(r['id'] as string), am.get(r['id'] as string)))),
      nextCursor: rows.length > limit && last ? encodeCursor({ t: (last['createdAt'] as Date).toISOString(), id: last['id'] as string }) : null,
    };
  }

  private async fetch(d: ResourceDef, venueId: string, id: string, r: Pick<Database, 'select'> = this.db, lock = false): Promise<Row> {
    const t = d.table as never;
    const q = r.select().from(t).where(and(eq(column(d.table, 'venueId'), venueId), eq(column(d.table, 'id'), id))).limit(1);
    const [row] = (await (lock ? q.for('update') : q)) as Row[];
    if (!row) throw new AppException('NOT_FOUND', 'Resource not found');
    return row;
  }

  async get(venue: VenueScope, slug: string, id: string) {
    const d = this.def(slug);
    const row = await this.fetch(d, venue.id, id);
    const cm = await this.compatMap(d, venue.id, [id]);
    const am = await this.gameAccessoryMap(d, venue.id, [id]);
    return (await this.withStats(d, venue, [this.toApi(d, row, cm.get(id), am.get(id))]))[0]!;
  }

  private mapValues(d: ResourceDef, body: Record<string, unknown>): Row {
    const v: Row = {};
    for (const [k, f] of Object.entries(d.fields)) {
      if (body[k] === undefined) continue;
      v[f.prop] = f.in ? (f.in as (x: unknown) => unknown)(body[k]) : body[k];
    }
    return v;
  }

  /** Cross-field/referential rules the schema alone cannot express. */
  private async checkRefs(tx: Tx, d: ResourceDef, venueId: string, vals: Row): Promise<void> {
    const need = async (table: typeof stationTypes | typeof assetCategories, id: unknown, field: string) => {
      if (typeof id !== 'string') return;
      const [r] = await tx.select({ del: table.deletedAt, active: table.active }).from(table).where(and(eq(table.venueId, venueId), eq(table.id, id))).limit(1);
      if (!r) throw new AppException('INVALID_INPUT', 'Referenced record does not exist in this venue', { fieldErrors: [{ path: field, message: 'not found', code: 'reference' }] });
      if (r.del || !r.active) throw new AppException('RESOURCE_INACTIVE', `Referenced ${field} is archived or inactive`);
    };
    if (d.slug === 'stations') await need(stationTypes, vals['typeId'], 'typeId');
    if (d.slug === 'stations' && Array.isArray(vals['extraTypeIds'])) {
      const extra = [...new Set(vals['extraTypeIds'] as string[])];
      if (extra.includes(vals['typeId'] as string)) throw new AppException('INVALID_INPUT', 'The primary type cannot also be listed as an extra type', { fieldErrors: [{ path: 'extraTypeIds', message: 'same as the primary type', code: 'duplicate' }] });
      for (const id of extra) await need(stationTypes, id, 'extraTypeIds');
      vals['extraTypeIds'] = extra;
    }
    if (d.slug === 'assets') await need(assetCategories, vals['categoryId'], 'categoryId');
    if (d.slug === 'stations' && typeof vals['assetId'] === 'string') {
      const [a] = await tx.select({ id: assets.id }).from(assets).where(and(eq(assets.venueId, venueId), eq(assets.id, vals['assetId']), isNull(assets.deletedAt))).limit(1);
      if (!a) throw new AppException('INVALID_INPUT', 'Referenced asset does not exist in this venue', { fieldErrors: [{ path: 'assetId', message: 'not found', code: 'reference' }] });
    }
  }

  private async setCompat(tx: Tx, d: ResourceDef, venueId: string, id: string, stationIds: string[]): Promise<void> {
    const uniq = [...new Set(stationIds)];
    if (uniq.length) {
      const found = await tx.select({ id: stations.id }).from(stations).where(and(eq(stations.venueId, venueId), inArray(stations.id, uniq), isNull(stations.deletedAt)));
      if (found.length !== uniq.length) throw new AppException('INVALID_INPUT', 'Unknown or archived station in compatibleStationIds', { fieldErrors: [{ path: 'compatibleStationIds', message: 'unknown station', code: 'reference' }] });
    }
    if (d.compat === 'game') {
      await tx.delete(gameStation).where(and(eq(gameStation.venueId, venueId), eq(gameStation.gameId, id)));
      if (uniq.length) await tx.insert(gameStation).values(uniq.map((s) => ({ venueId, gameId: id, stationId: s })));
    } else {
      await tx.delete(accessoryStation).where(and(eq(accessoryStation.venueId, venueId), eq(accessoryStation.accessoryId, id)));
      if (uniq.length) await tx.insert(accessoryStation).values(uniq.map((s) => ({ venueId, accessoryId: id, stationId: s })));
    }
  }

  private async setGameAccessories(tx: Tx, venueId: string, gameId: string, accessoryIds: string[]): Promise<void> {
    const uniq = [...new Set(accessoryIds)];
    if (uniq.length) {
      const found = await tx.select({ id: accessories.id }).from(accessories).where(and(eq(accessories.venueId, venueId), inArray(accessories.id, uniq), isNull(accessories.deletedAt)));
      if (found.length !== uniq.length) throw new AppException('INVALID_INPUT', 'Unknown or archived accessory in compatibleAccessoryIds', { fieldErrors: [{ path: 'compatibleAccessoryIds', message: 'unknown accessory', code: 'reference' }] });
    }
    await tx.delete(gameAccessory).where(and(eq(gameAccessory.venueId, venueId), eq(gameAccessory.gameId, gameId)));
    if (uniq.length) await tx.insert(gameAccessory).values(uniq.map((a) => ({ venueId, gameId, accessoryId: a })));
  }

  async create(tx: Tx, venue: VenueScope, actor: string, slug: string, raw: unknown) {
    const d = this.def(slug);
    const body = parseInput(this.createSchema(d), raw) as Record<string, unknown>;
    const vals = this.mapValues(d, body);
    try {
      await this.checkRefs(tx, d, venue.id, vals);
      const [row] = (await tx.insert(d.table as never).values({ ...vals, orgId: venue.orgId, venueId: venue.id } as never).returning()) as Row[];
      const compat = (body['compatibleStationIds'] as string[] | undefined) ?? [];
      if (d.compat) await this.setCompat(tx, d, venue.id, row!['id'] as string, compat);
      const accCompat = (body['compatibleAccessoryIds'] as string[] | undefined) ?? [];
      if (d.compat === 'game') await this.setGameAccessories(tx, venue.id, row!['id'] as string, accCompat);
      // Default (free) membership plan is assigned transactionally with the customer.
      if (slug === 'customers') await this.memberships.ensureDefault(tx, venue, row!['id'] as string);
      await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: `${slug}.created`, entityType: slug, entityId: row!['id'] as string, after: this.toApi(d, row!, compat, accCompat) }, tx);
      return (await this.withStats(d, venue, [this.toApi(d, row!, compat, accCompat)], tx))[0]!;
    } catch (e) {
      if (e instanceof AppException) throw e;
      return mapDbError(e);
    }
  }

  async update(tx: Tx, venue: VenueScope, actor: string, slug: string, id: string, raw: unknown) {
    const d = this.def(slug);
    const body = parseInput(this.updateSchema(d), raw) as Record<string, unknown>;
    const before = await this.fetch(d, venue.id, id, tx, true);
    if (before['deletedAt']) throw new AppException('RESOURCE_INACTIVE', `This ${d.entity} is archived; restore it first`);
    assertVersion(before['version'] as number, body['expectedVersion'] as number, d.entity);
    const vals = this.mapValues(d, body);
    try {
      await this.checkRefs(tx, d, venue.id, vals);
      if (d.slug === 'accessories' && typeof vals['totalQty'] === 'number') await this.assertStockCoversFuture(tx, venue.id, id, vals['totalQty']);
      if (d.compat && body['compatibleStationIds']) await this.assertCompatShrinkSafe(tx, d, venue.id, id, body['compatibleStationIds'] as string[]);
      const [row] = (await tx
        .update(d.table as never)
        .set({ ...vals, version: sql`${column(d.table, 'version')} + 1`, updatedAt: new Date() } as never)
        .where(and(eq(column(d.table, 'id'), id), eq(column(d.table, 'venueId'), venue.id)))
        .returning()) as Row[];
      if (d.compat && body['compatibleStationIds']) await this.setCompat(tx, d, venue.id, id, body['compatibleStationIds'] as string[]);
      if (d.compat === 'game' && body['compatibleAccessoryIds']) await this.setGameAccessories(tx, venue.id, id, body['compatibleAccessoryIds'] as string[]);
      const cm = await this.compatMap(d, venue.id, [id], tx);
      const am = await this.gameAccessoryMap(d, venue.id, [id], tx);
      await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: `${slug}.updated`, entityType: slug, entityId: id, before: this.toApi(d, before), after: this.toApi(d, row!, cm.get(id), am.get(id)) }, tx);
      return (await this.withStats(d, venue, [this.toApi(d, row!, cm.get(id), am.get(id))], tx))[0]!;
    } catch (e) {
      if (e instanceof AppException) throw e;
      return mapDbError(e);
    }
  }

  /** Reducing total quantity below what future bookings need is rejected (never silently shortens a confirmed reservation). */
  private async assertStockCoversFuture(tx: Tx, venueId: string, accessoryId: string, newTotal: number): Promise<void> {
    const rows = await tx.select({ startAt: accessoryAllocations.startAt, endAt: accessoryAllocations.endAt, qty: accessoryAllocations.qty }).from(accessoryAllocations)
      .where(and(eq(accessoryAllocations.venueId, venueId), eq(accessoryAllocations.accessoryId, accessoryId), eq(accessoryAllocations.active, true), gt(accessoryAllocations.endAt, this.clock.now())));
    if (rows.length === 0) return;
    const from = new Date(Math.min(...rows.map((r) => r.startAt.getTime())));
    const to = new Date(Math.max(...rows.map((r) => r.endAt.getTime())));
    const peak = peakUsage(rows, from, to);
    if (peak > newTotal) throw new AppException('CONFIG_BOOKING_CONFLICT', 'Future reservations or maintenance already need more units than the new total', { details: { peakReserved: peak, requestedTotal: newTotal } });
  }

  private async assertCompatShrinkSafe(tx: Tx, d: ResourceDef, venueId: string, id: string, stationIds: string[]): Promise<void> {
    const col = d.compat === 'game' ? bookings.gameId : bookings.accessoryId;
    const rows = await tx.select({ id: bookings.id }).from(bookings).where(and(eq(bookings.venueId, venueId), eq(col, id), inArray(bookings.state, [...LIVE]), gt(bookings.scheduledEndAt, this.clock.now()),
      stationIds.length ? notInArray(bookings.stationId, stationIds) : undefined));
    if (rows.length) throw new AppException('CONFIG_BOOKING_CONFLICT', 'Future bookings use this combination of stations', { details: { affectedBookingIds: rows.map((r) => r.id) } });
  }

  private async blockers(tx: Tx, d: ResourceDef, venueId: string, id: string): Promise<{ bookingIds: string[]; other: string | null }> {
    const now = this.clock.now();
    type AnyCol = AnyPgColumn;
    const future = (col: AnyCol) => tx.select({ id: bookings.id }).from(bookings).where(and(eq(bookings.venueId, venueId), eq(col, id), inArray(bookings.state, [...LIVE]), gt(bookings.scheduledEndAt, now)));
    switch (d.slug) {
      case 'stations': return { bookingIds: (await future(bookings.stationId)).map((r) => r.id), other: null };
      case 'games': return { bookingIds: (await future(bookings.gameId)).map((r) => r.id), other: null };
      case 'accessories': return { bookingIds: (await future(bookings.accessoryId)).map((r) => r.id), other: null };
      case 'customers': return { bookingIds: (await future(bookings.customerId)).map((r) => r.id), other: null };
      case 'station-types': {
        const n = await tx.select({ id: stations.id }).from(stations).where(and(eq(stations.venueId, venueId), or(eq(stations.typeId, id), sql`${stations.extraTypeIds} @> ${JSON.stringify([id])}::jsonb`), isNull(stations.deletedAt)));
        return { bookingIds: [], other: n.length ? `${n.length} active station(s) use this type` : null };
      }
      case 'asset-categories': {
        const n = await tx.select({ id: assets.id }).from(assets).where(and(eq(assets.venueId, venueId), eq(assets.categoryId, id), isNull(assets.deletedAt)));
        return { bookingIds: [], other: n.length ? `${n.length} active asset(s) use this category` : null };
      }
      default: return { bookingIds: [], other: null };
    }
  }

  async archive(tx: Tx, venue: VenueScope, actor: string, slug: string, id: string, raw: unknown) {
    const d = this.def(slug);
    const body = parseInput(z.strictObject({ expectedVersion: z.number().int().min(1), reason: z.string().trim().max(500).optional() }), raw);
    const before = await this.fetch(d, venue.id, id, tx, true);
    assertVersion(before['version'] as number, body.expectedVersion, d.entity);
    if (before['deletedAt']) return (await this.withStats(d, venue, [this.toApi(d, before)], tx))[0]!;
    const b = await this.blockers(tx, d, venue.id, id);
    if (b.bookingIds.length || b.other) {
      throw new AppException('CONFIG_BOOKING_CONFLICT', `Cannot archive this ${d.entity}: ${b.other ?? 'future bookings depend on it'}`, { details: { affectedBookingIds: b.bookingIds.slice(0, 200), affectedCount: b.bookingIds.length } });
    }
    const [row] = (await tx.update(d.table as never).set({ deletedAt: this.clock.now(), deletedBy: actor, version: sql`${column(d.table, 'version')} + 1`, updatedAt: new Date() } as never)
      .where(eq(column(d.table, 'id'), id)).returning()) as Row[];
    await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: `${slug}.archived`, entityType: slug, entityId: id, reason: body.reason ?? null }, tx);
    return (await this.withStats(d, venue, [this.toApi(d, row!)], tx))[0]!;
  }

  async restore(tx: Tx, venue: VenueScope, actor: string, slug: string, id: string, raw: unknown) {
    const d = this.def(slug);
    const body = parseInput(z.strictObject({ expectedVersion: z.number().int().min(1) }), raw);
    const before = await this.fetch(d, venue.id, id, tx, true);
    assertVersion(before['version'] as number, body.expectedVersion, d.entity);
    if (!before['deletedAt']) return (await this.withStats(d, venue, [this.toApi(d, before)], tx))[0]!;
    try {
      await this.checkRefs(tx, d, venue.id, { typeId: before['typeId'], categoryId: before['categoryId'] });
      const [row] = (await tx.update(d.table as never).set({ deletedAt: null, deletedBy: null, version: sql`${column(d.table, 'version')} + 1`, updatedAt: new Date() } as never)
        .where(eq(column(d.table, 'id'), id)).returning()) as Row[];
      await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: `${slug}.restored`, entityType: slug, entityId: id }, tx);
      const cm = await this.compatMap(d, venue.id, [id], tx);
      return (await this.withStats(d, venue, [this.toApi(d, row!, cm.get(id))], tx))[0]!;
    } catch (e) {
      if (e instanceof AppException) throw e;
      return mapDbError(e);
    }
  }
}

