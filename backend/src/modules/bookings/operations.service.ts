import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, gt, inArray, isNull, lt, or } from 'drizzle-orm';
import { z } from 'zod';
import type { VenueScope } from '../../common/auth/principal';
import { ClockService } from '../../common/clock';
import type { Tx } from '../../common/db/tx';
import { AppException } from '../../common/errors/app-exception';
import { decodeCursor, encodeCursor, parseLimit } from '../../common/pagination';
import { assertVersion } from '../../common/version';
import { parseInput } from '../../common/zod-body';
import { DB, type Database } from '../../db/db.module';
import { attentionCases, bookings, sessions, stationAllocations, stations } from '../../db/schema';
import { AuditService } from '../audit/audit.service';
import { BookingChangesService } from './booking-changes.service';
import { BookingsService } from './bookings.service';

const resolveBody = z.strictObject({
  action: z.enum(['correct_checkin', 'shift', 'wait', 'cancel_refund', 'confirm_no_show']),
  reason: z.string().trim().min(1).max(500),
  expectedVersion: z.number().int().min(1),
  actionPayload: z.record(z.string(), z.unknown()).optional(),
});

@Injectable()
export class OperationsService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly clock: ClockService,
    private readonly audit: AuditService,
    private readonly bookingsSvc: BookingsService,
    private readonly changes: BookingChangesService,
  ) {}

  private caseOut(c: typeof attentionCases.$inferSelect) {
    return { id: c.id, kind: c.kind, state: c.state, bookingId: c.bookingId, sessionId: c.sessionId, reason: c.reason, resolution: c.resolution, version: Number(c.version), createdAt: c.createdAt.toISOString(), resolvedAt: c.resolvedAt?.toISOString() ?? null };
  }

  async listAttention(venue: VenueScope, q: { state?: string; kind?: string; cursor?: string; limit?: unknown }) {
    const limit = parseLimit(q.limit);
    const cursor = decodeCursor(q.cursor);
    if (q.state && !['open', 'resolved'].includes(q.state)) throw new AppException('INVALID_INPUT', 'state must be open or resolved', { fieldErrors: [{ path: 'state', message: 'invalid' }] });
    const kinds = ['missed_checkin', 'late_arrival', 'overrun', 'payment_mismatch', 'outstanding_dues', 'job_dead', 'other'];
    if (q.kind && !kinds.includes(q.kind)) throw new AppException('INVALID_INPUT', 'unknown kind', { fieldErrors: [{ path: 'kind', message: 'invalid' }] });
    const rows = await this.db.select().from(attentionCases).where(and(
      eq(attentionCases.venueId, venue.id), q.state ? eq(attentionCases.state, q.state as 'open' | 'resolved') : undefined, q.kind ? eq(attentionCases.kind, q.kind as never) : undefined,
      cursor ? or(lt(attentionCases.createdAt, new Date(cursor.t)), and(eq(attentionCases.createdAt, new Date(cursor.t)), lt(attentionCases.id, cursor.id))) : undefined,
    )).orderBy(desc(attentionCases.createdAt), desc(attentionCases.id)).limit(limit + 1);
    const items = rows.slice(0, limit);
    const last = items[items.length - 1];
    return { items: items.map((c) => this.caseOut(c)), nextCursor: rows.length > limit && last ? encodeCursor({ t: last.createdAt.toISOString(), id: last.id }) : null };
  }

  async resolve(tx: Tx, venue: VenueScope, actor: string, caseId: string, raw: unknown) {
    const body = parseInput(resolveBody, raw);
    const [c] = await tx.select().from(attentionCases).where(and(eq(attentionCases.venueId, venue.id), eq(attentionCases.id, caseId))).limit(1).for('update');
    if (!c) throw new AppException('NOT_FOUND', 'Attention case not found');
    if (c.state === 'resolved') return { case: this.caseOut(c), entity: null };
    assertVersion(Number(c.version), body.expectedVersion, 'attention case');
    const payload = body.actionPayload ?? {};
    if (body.action === 'wait') {
      await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'attention.wait', entityType: 'attention_case', entityId: c.id, reason: body.reason }, tx);
      return { case: this.caseOut(c), entity: null };
    }
    if (!c.bookingId) throw new AppException('INVALID_TRANSITION', 'This case is not linked to a booking');
    const bookingVersion = payload['bookingVersion'];
    if (typeof bookingVersion !== 'number') throw new AppException('INVALID_INPUT', 'actionPayload.bookingVersion is required', { fieldErrors: [{ path: 'actionPayload.bookingVersion', message: 'required', code: 'required' }] });
    let entity: unknown;
    switch (body.action) {
      case 'correct_checkin':
        entity = await this.changes.checkIn(tx, venue, actor, c.bookingId, { actualArrivalAt: payload['actualArrivalAt'] ?? this.clock.now().toISOString(), expectedVersion: bookingVersion, reason: body.reason });
        break;
      case 'shift':
        entity = await this.changes.shift(tx, venue, actor, c.bookingId, { startAt: payload['startAt'], expectedVersion: bookingVersion, reason: body.reason });
        break;
      case 'cancel_refund':
        entity = await this.bookingsSvc.cancel(tx, venue, actor, c.bookingId, { expectedVersion: bookingVersion, previewId: payload['previewId'], reason: body.reason });
        break;
      case 'confirm_no_show':
        entity = await this.bookingsSvc.confirmNoShow(tx, venue, actor, c.bookingId, { expectedVersion: bookingVersion, reason: body.reason });
        break;
    }
    const [u] = await tx.select().from(attentionCases).where(eq(attentionCases.id, c.id)).limit(1);
    await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: `attention.${body.action}`, entityType: 'attention_case', entityId: c.id, reason: body.reason }, tx);
    return { case: this.caseOut(u!), entity };
  }

  /** Physical allocation, running sessions and attention are reported separately (a released booking is not a free station). */
  async liveFloor(venue: VenueScope, atRaw?: string) {
    const at = atRaw ? new Date(atRaw) : this.clock.now();
    if (Number.isNaN(at.getTime())) throw new AppException('INVALID_INPUT', 'at must be an ISO instant', { fieldErrors: [{ path: 'at', message: 'invalid' }] });
    const list = await this.db.select().from(stations).where(and(eq(stations.venueId, venue.id), isNull(stations.deletedAt))).orderBy(stations.label);
    const ids = list.map((s) => s.id);
    const allocs = ids.length ? await this.db.select({ a: stationAllocations, b: bookings }).from(stationAllocations).leftJoin(bookings, eq(bookings.id, stationAllocations.bookingId))
      .where(and(inArray(stationAllocations.stationId, ids), eq(stationAllocations.active, true), gt(stationAllocations.endAt, at))) : [];
    const live = await this.db.select().from(sessions).where(and(eq(sessions.venueId, venue.id), eq(sessions.state, 'live')));
    const open = await this.db.select().from(attentionCases).where(and(eq(attentionCases.venueId, venue.id), eq(attentionCases.state, 'open')));
    const liveByBooking = new Map(live.map((s) => [s.bookingId, s]));
    return {
      at: at.toISOString(),
      stations: list.map((s) => {
        const mine = allocs.filter((x) => x.a.stationId === s.id).sort((x, y) => x.a.startAt.getTime() - y.a.startAt.getTime());
        const current = mine.find((x) => x.a.startAt <= at);
        const next = mine.find((x) => x.a.startAt > at);
        const out = (x: (typeof mine)[number]) => ({ allocationId: x.a.id, bookingId: x.a.bookingId, maintenanceId: x.a.maintenanceId, state: x.b?.state ?? 'maintenance', startAt: x.a.startAt.toISOString(), endAt: x.a.endAt.toISOString() });
        const sess = current?.a.bookingId ? liveByBooking.get(current.a.bookingId) : undefined;
        return {
          stationId: s.id, label: s.label, active: s.active,
          allocation: current ? out(current) : null, next: next ? out(next) : null,
          session: sess ? { id: sess.id, bookingId: sess.bookingId, actualStartAt: sess.actualStartAt?.toISOString() ?? null } : null,
        };
      }),
      liveSessions: live.map((l) => ({ id: l.id, bookingId: l.bookingId, actualStartAt: l.actualStartAt?.toISOString() ?? null })),
      attention: open.map((c) => this.caseOut(c)),
    };
  }
}
