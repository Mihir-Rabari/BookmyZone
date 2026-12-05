import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, ilike, isNotNull, isNull, lt, or, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import type { VenueScope } from '../../common/auth/principal';
import { ClockService } from '../../common/clock';
import { canonicalJson } from '../../common/db/idempotency.service';
import type { Tx } from '../../common/db/tx';
import { AppException } from '../../common/errors/app-exception';
import { decodeCursor, encodeCursor, parseLimit } from '../../common/pagination';
import { assertVersion } from '../../common/version';
import { parseInput } from '../../common/zod-body';
import { DB, type Database } from '../../db/db.module';
import { loyaltyPrograms, loyaltyVersions } from '../../db/schema';
import { AuditService } from '../audit/audit.service';
import { validateCoverage } from '../benefits/loyalty-engine';
import { validatePredicate } from '../benefits/predicate';
import { mapDbError } from '../catalog/catalog.service';

const pos = z.number().int().min(1).max(100000);
const f = { name: z.string().trim().min(1).max(120), thresholdMinutes: pos, rewardMinutes: pos, periodDays: pos, expiryDays: pos, repeatable: z.boolean(), predicate: z.looseObject({}), coverage: z.looseObject({}) };
const createBody = z.strictObject({ name: f.name, thresholdMinutes: f.thresholdMinutes, rewardMinutes: f.rewardMinutes, periodDays: f.periodDays, expiryDays: f.expiryDays, repeatable: f.repeatable.optional(), predicate: f.predicate.optional(), coverage: f.coverage.optional() });
const updateBody = z.strictObject({ expectedVersion: z.number().int().min(1), name: f.name.optional(), thresholdMinutes: pos.optional(), rewardMinutes: pos.optional(), periodDays: pos.optional(), expiryDays: pos.optional(), repeatable: f.repeatable.optional(), predicate: f.predicate.optional(), coverage: f.coverage.optional() });
const archiveBody = z.strictObject({ expectedVersion: z.number().int().min(1), reason: z.string().trim().max(500).optional() });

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

  private check(predicate: unknown, coverage: unknown) {
    const problems = [...validatePredicate(predicate, 'predicate'), ...validateCoverage(coverage)];
    if (problems.length) throw new AppException('INVALID_INPUT', 'The loyalty program is invalid', { fieldErrors: problems.map((x) => ({ path: x.path, message: x.message, code: x.code })) });
  }

  private async latest(r: Pick<Database, 'select'>, venueId: string, programId: string): Promise<VersionRow> {
    const [v] = await r.select().from(loyaltyVersions).where(and(eq(loyaltyVersions.venueId, venueId), eq(loyaltyVersions.programId, programId))).orderBy(desc(loyaltyVersions.versionNo)).limit(1);
    if (!v) throw new AppException('INTERNAL_ERROR', 'Program has no version');
    return v;
  }

  async create(tx: Tx, venue: VenueScope, actor: string, raw: unknown) {
    const b = parseInput(createBody, raw);
    const predicate = b.predicate ?? { all: [] };
    const coverage = b.coverage ?? {};
    this.check(predicate, coverage);
    try {
      const [p] = await tx.insert(loyaltyPrograms).values({ orgId: venue.orgId, venueId: venue.id, name: b.name }).returning();
      const [v] = await tx.insert(loyaltyVersions).values({ venueId: venue.id, programId: p!.id, versionNo: 1, thresholdMinutes: b.thresholdMinutes, rewardMinutes: b.rewardMinutes, periodDays: b.periodDays, expiryDays: b.expiryDays, repeatable: b.repeatable ?? false, predicate: predicate as never, coverage: coverage as never, effectiveAt: this.clock.now() }).returning();
      await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'loyalty_program.created', entityType: 'loyalty_program', entityId: p!.id, after: this.out(p!, v!) }, tx);
      return this.out(p!, v!);
    } catch (e) {
      if (e instanceof AppException) throw e;
      return mapDbError(e);
    }
  }

  async update(tx: Tx, venue: VenueScope, actor: string, id: string, raw: unknown) {
    const b = parseInput(updateBody, raw);
    const [p] = await tx.select().from(loyaltyPrograms).where(and(eq(loyaltyPrograms.venueId, venue.id), eq(loyaltyPrograms.id, id))).limit(1).for('no key update');
    if (!p) throw new AppException('NOT_FOUND', 'Loyalty program not found');
    if (p.deletedAt) throw new AppException('RESOURCE_INACTIVE', 'This loyalty program is archived; restore it first');
    assertVersion(Number(p.version), b.expectedVersion, 'loyalty program');
    const cur = await this.latest(tx, venue.id, p.id);
    const n = {
      thresholdMinutes: b.thresholdMinutes ?? cur.thresholdMinutes, rewardMinutes: b.rewardMinutes ?? cur.rewardMinutes, periodDays: b.periodDays ?? cur.periodDays, expiryDays: b.expiryDays ?? cur.expiryDays,
      repeatable: b.repeatable ?? cur.repeatable, predicate: b.predicate ?? cur.predicate, coverage: b.coverage ?? cur.coverage,
    };
    this.check(n.predicate, n.coverage);
    const versioned = canonicalJson({ ...n }) !== canonicalJson({ thresholdMinutes: cur.thresholdMinutes, rewardMinutes: cur.rewardMinutes, periodDays: cur.periodDays, expiryDays: cur.expiryDays, repeatable: cur.repeatable, predicate: cur.predicate, coverage: cur.coverage });
    const renamed = (b.name ?? p.name) !== p.name;
    if (!versioned && !renamed) return this.out(p, cur);
    try {
      // Versions are immutable. Earned grants and quotes keep the version they were created under.
      const [v] = versioned ? await tx.insert(loyaltyVersions).values({ venueId: venue.id, programId: p.id, versionNo: cur.versionNo + 1, ...n, predicate: n.predicate as never, coverage: n.coverage as never, effectiveAt: this.clock.now() }).returning() : [cur];
      const [u] = await tx.update(loyaltyPrograms).set({ name: b.name ?? p.name, version: sql`${loyaltyPrograms.version} + 1`, updatedAt: this.clock.now() }).where(eq(loyaltyPrograms.id, p.id)).returning();
      await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'loyalty_program.updated', entityType: 'loyalty_program', entityId: p.id, before: this.out(p, cur), after: this.out(u!, v!) }, tx);
      return this.out(u!, v!);
    } catch (e) {
      return mapDbError(e);
    }
  }

  async archive(tx: Tx, venue: VenueScope, actor: string, id: string, raw: unknown, restore = false) {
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
