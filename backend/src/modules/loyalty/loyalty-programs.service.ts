import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, ilike, isNotNull, isNull, lt, or, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import type { VenueScope } from '../../common/auth/principal';
import { ClockService } from '../../common/clock';
import type { Tx } from '../../common/db/tx';
import { AppException } from '../../common/errors/app-exception';
import { decodeCursor, encodeCursor, parseLimit } from '../../common/pagination';
import { assertVersion } from '../../common/version';
import { parseInput } from '../../common/zod-body';
import { DB, type Database } from '../../db/db.module';
import { loyaltyPrograms, loyaltyVersions } from '../../db/schema';
import { AuditService } from '../audit/audit.service';
import { mapDbError } from '../catalog/catalog.service';

const archiveBody = z.strictObject({ expectedVersion: z.number().int().min(1), reason: z.string().trim().max(500).optional() });

/** Retired: accumulation-window programs no longer earn rewards. Set up a loyalty on the Loyalty page instead. */
const retired = () => new AppException('RESOURCE_INACTIVE', 'Accumulation-window loyalty programs are retired and can no longer be created, edited or restored. Set up a loyalty on the Loyalty page instead.');

type ProgramRow = typeof loyaltyPrograms.$inferSelect;
type VersionRow = typeof loyaltyVersions.$inferSelect;

@Injectable()
export class LoyaltyProgramsService {
  constructor(@Inject(DB) private readonly db: Database, private readonly audit: AuditService, private readonly clock: ClockService) {}

  private out(p: ProgramRow, v: VersionRow) {
    return {
      id: p.id, version: Number(p.version), name: p.name, active: p.active, programVersionId: v.id, versionNo: v.versionNo,
      thresholdMinutes: v.thresholdMinutes, rewardMinutes: v.rewardMinutes, periodDays: v.periodDays, expiryDays: v.expiryDays, repeatable: v.repeatable,
      predicate: v.predicate, coverage: v.coverage, effectiveAt: v.effectiveAt.toISOString(), archivedAt: p.deletedAt?.toISOString() ?? null, createdAt: p.createdAt.toISOString(), updatedAt: p.updatedAt.toISOString(),
    };
  }

  private async latest(r: Pick<Database, 'select'>, venueId: string, programId: string): Promise<VersionRow> {
    const [v] = await r.select().from(loyaltyVersions).where(and(eq(loyaltyVersions.venueId, venueId), eq(loyaltyVersions.programId, programId))).orderBy(desc(loyaltyVersions.versionNo)).limit(1);
    if (!v) throw new AppException('INTERNAL_ERROR', 'Program has no version');
    return v;
  }

  /** Accumulation-window programs are retired: no new ones, no edits. Archive and read stay so existing ones can be retired and audited. */
  async create(_tx: Tx, _venue: VenueScope, _actor: string, _raw: unknown): Promise<never> {
    throw retired();
  }

  async update(_tx: Tx, _venue: VenueScope, _actor: string, _id: string, _raw: unknown): Promise<never> {
    throw retired();
  }

  async archive(tx: Tx, venue: VenueScope, actor: string, id: string, raw: unknown, restore = false) {
    if (restore) throw retired();
    const b = parseInput(archiveBody, raw);
    const [p] = await tx.select().from(loyaltyPrograms).where(and(eq(loyaltyPrograms.venueId, venue.id), eq(loyaltyPrograms.id, id))).limit(1).for('no key update');
    if (!p) throw new AppException('NOT_FOUND', 'Loyalty program not found');
    const cur = await this.latest(tx, venue.id, p.id);
    if (restore ? !p.deletedAt : !!p.deletedAt) return this.out(p, cur);
    assertVersion(Number(p.version), b.expectedVersion, 'loyalty program');
    try {
      const [u] = await tx.update(loyaltyPrograms).set({ deletedAt: restore ? null : this.clock.now(), deletedBy: restore ? null : actor, version: sql`${loyaltyPrograms.version} + 1`, updatedAt: this.clock.now() }).where(eq(loyaltyPrograms.id, p.id)).returning();
      await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: restore ? 'loyalty_program.restored' : 'loyalty_program.archived', entityType: 'loyalty_program', entityId: p.id, reason: b.reason ?? null }, tx);
      return this.out(u!, cur);
    } catch (e) {
      return mapDbError(e);
    }
  }

  async get(venue: VenueScope, id: string) {
    const [p] = await this.db.select().from(loyaltyPrograms).where(and(eq(loyaltyPrograms.venueId, venue.id), eq(loyaltyPrograms.id, id))).limit(1);
    if (!p) throw new AppException('NOT_FOUND', 'Loyalty program not found');
    return this.out(p, await this.latest(this.db, venue.id, p.id));
  }

  async list(venue: VenueScope, q: { q?: string; status?: string; cursor?: string; limit?: unknown }) {
    const limit = parseLimit(q.limit);
    const cursor = decodeCursor(q.cursor);
    const status = q.status ?? 'active';
    if (!['active', 'archived', 'all'].includes(status)) throw new AppException('INVALID_INPUT', 'status must be active, archived or all', { fieldErrors: [{ path: 'status', message: 'invalid' }] });
    const where: (SQL | undefined)[] = [
      eq(loyaltyPrograms.venueId, venue.id),
      status === 'active' ? isNull(loyaltyPrograms.deletedAt) : status === 'archived' ? isNotNull(loyaltyPrograms.deletedAt) : undefined,
      q.q ? ilike(loyaltyPrograms.name, `%${q.q.replace(/[\\%_]/g, '\\$&')}%`) : undefined,
      cursor ? or(lt(loyaltyPrograms.createdAt, new Date(cursor.t)), and(eq(loyaltyPrograms.createdAt, new Date(cursor.t)), lt(loyaltyPrograms.id, cursor.id))) : undefined,
    ];
    const rows = await this.db.select().from(loyaltyPrograms).where(and(...where)).orderBy(desc(loyaltyPrograms.createdAt), desc(loyaltyPrograms.id)).limit(limit + 1);
    const items = rows.slice(0, limit);
    const last = items[items.length - 1];
    return { items: await Promise.all(items.map(async (p) => this.out(p, await this.latest(this.db, venue.id, p.id)))), nextCursor: rows.length > limit && last ? encodeCursor({ t: last.createdAt.toISOString(), id: last.id }) : null };
  }
}
