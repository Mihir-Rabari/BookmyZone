import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, isNull, lt, ne, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { VenueScope } from '../../common/auth/principal';
import { ClockService } from '../../common/clock';
import { pgCode, type Tx } from '../../common/db/tx';
import { AppException } from '../../common/errors/app-exception';
import { decodeCursor, encodeCursor, parseLimit } from '../../common/pagination';
import { assertVersion } from '../../common/version';
import { parseInput } from '../../common/zod-body';
import { DB, type Database } from '../../db/db.module';
import { adminAccess, authUser } from '../../db/schema';
import { AuditService } from '../audit/audit.service';

const role = z.enum(['venue_admin', 'staff']);

type Row = { grant: typeof adminAccess.$inferSelect; email: string; name: string };

/**
 * Venue access grants for people who already have an account. Accounts are created out of band
 * (`bootstrap:admin`); email invitations stay blocked on a delivery provider (BLOCKERS B-003/B-008).
 * Organization-wide grants are visible but never changed here.
 */
@Injectable()
export class StaffService {
  constructor(@Inject(DB) private readonly db: Database, private readonly audit: AuditService, private readonly clock: ClockService) {}

  private out(r: Row, venue: VenueScope) {
    return {
      id: r.grant.id, userId: r.grant.userId, email: r.email, name: r.name, role: r.grant.role, scope: r.grant.venueId === null ? 'organization' : 'venue',
      venueId: r.grant.venueId ?? venue.id, active: r.grant.active, version: Number(r.grant.version), manageable: r.grant.venueId !== null,
      createdAt: r.grant.createdAt.toISOString(), updatedAt: r.grant.updatedAt.toISOString(),
    };
  }

  private scope(venue: VenueScope) {
    return and(eq(adminAccess.orgId, venue.orgId), or(eq(adminAccess.venueId, venue.id), isNull(adminAccess.venueId)));
  }

  async list(venue: VenueScope, q: { cursor?: string; limit?: unknown }) {
    const limit = parseLimit(q.limit);
    const cursor = decodeCursor(q.cursor);
    const rows = await this.db.select({ grant: adminAccess, email: authUser.email, name: authUser.name }).from(adminAccess).innerJoin(authUser, eq(authUser.id, adminAccess.userId))
      .where(and(this.scope(venue), cursor ? or(lt(adminAccess.createdAt, new Date(cursor.t)), and(eq(adminAccess.createdAt, new Date(cursor.t)), lt(adminAccess.id, cursor.id))) : undefined))
      .orderBy(desc(adminAccess.createdAt), desc(adminAccess.id)).limit(limit + 1);
    const items = rows.slice(0, limit);
    const last = items[items.length - 1];
    return { items: items.map((r) => this.out(r, venue)), nextCursor: rows.length > limit && last ? encodeCursor({ t: last.grant.createdAt.toISOString(), id: last.grant.id }) : null };
  }

  async invite(tx: Tx, venue: VenueScope, actor: string, raw: unknown) {
    const b = parseInput(z.strictObject({ email: z.string().trim().toLowerCase().email().max(254), role }), raw);
    const [found] = await tx.select().from(authUser).where(sql`lower(${authUser.email}) = ${b.email}`).limit(1);
    // Accounts that belong to another organization are indistinguishable from missing ones, so the endpoint cannot be used to probe the platform.
    let user = found;
    if (user) {
      const [other] = await tx.select({ id: adminAccess.id }).from(adminAccess).where(and(eq(adminAccess.userId, user.id), ne(adminAccess.orgId, venue.orgId))).limit(1);
      if (other) user = undefined;
    }
    if (!user) throw new AppException('NOT_FOUND', 'No eligible account exists for that email. Create the account first (bootstrap:admin); email invitations are not available yet.');
    if (user.id === actor) throw new AppException('FORBIDDEN', 'You cannot change your own access');
    const [existing] = await tx.select().from(adminAccess).where(and(eq(adminAccess.userId, user.id), eq(adminAccess.orgId, venue.orgId), eq(adminAccess.venueId, venue.id))).limit(1).for('no key update');
    try {
      if (existing) {
        if (existing.active) throw new AppException('INVALID_TRANSITION', 'This person already has active access to the venue; use PATCH to change the role');
        const [u] = await tx.update(adminAccess).set({ role: b.role, active: true, version: sql`${adminAccess.version} + 1`, updatedAt: this.clock.now() }).where(eq(adminAccess.id, existing.id)).returning();
        await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'staff.access_reactivated', entityType: 'admin_access', entityId: existing.id, before: { role: existing.role, active: false }, after: { role: b.role, active: true, email: user.email } }, tx);
        return this.out({ grant: u!, email: user.email, name: user.name }, venue);
      }
      const [g] = await tx.insert(adminAccess).values({ userId: user.id, orgId: venue.orgId, venueId: venue.id, role: b.role }).returning();
      await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'staff.access_granted', entityType: 'admin_access', entityId: g!.id, after: { role: b.role, email: user.email } }, tx);
      return this.out({ grant: g!, email: user.email, name: user.name }, venue);
    } catch (err) {
      if (pgCode(err) === '23505') throw new AppException('VERSION_CONFLICT', 'Access for this person was changed concurrently; reload and retry');
      throw err;
    }
  }

  async update(tx: Tx, venue: VenueScope, actor: string, id: string, raw: unknown) {
    const b = parseInput(z.strictObject({ expectedVersion: z.number().int().min(1), role: role.optional(), active: z.boolean().optional() }).refine((x) => x.role !== undefined || x.active !== undefined, 'nothing to change'), raw);
    const [row] = await tx.select({ grant: adminAccess, email: authUser.email, name: authUser.name }).from(adminAccess).innerJoin(authUser, eq(authUser.id, adminAccess.userId))
      .where(and(eq(adminAccess.id, id), this.scope(venue))).limit(1).for('no key update', { of: adminAccess });
    if (!row) throw new AppException('NOT_FOUND', 'Access grant not found');
    if (row.grant.venueId === null) throw new AppException('FORBIDDEN', 'Organization-wide access is not managed from a venue');
    if (row.grant.userId === actor) throw new AppException('FORBIDDEN', 'You cannot change your own access');
    assertVersion(Number(row.grant.version), b.expectedVersion, 'access grant');
    const [u] = await tx.update(adminAccess).set({ role: b.role ?? row.grant.role, active: b.active ?? row.grant.active, version: sql`${adminAccess.version} + 1`, updatedAt: this.clock.now() }).where(eq(adminAccess.id, id)).returning();
    await this.audit.record({
      orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: b.active === false && row.grant.active ? 'staff.access_deactivated' : 'staff.access_updated', entityType: 'admin_access', entityId: id,
      before: { role: row.grant.role, active: row.grant.active }, after: { role: u!.role, active: u!.active, email: row.email },
    }, tx);
    return this.out({ grant: u!, email: row.email, name: row.name }, venue);
  }
}
