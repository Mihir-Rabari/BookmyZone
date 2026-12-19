import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, gt, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { VenueScope } from '../../common/auth/principal';
import { ClockService } from '../../common/clock';
import type { Tx } from '../../common/db/tx';
import { AppException } from '../../common/errors/app-exception';
import { addDays, zonedToUtc } from '../../common/time';
import { decodeCursor, encodeCursor, parseLimit } from '../../common/pagination';
import { assertVersion } from '../../common/version';
import { parseInput, optionalReason } from '../../common/zod-body';
import { DB, type Database } from '../../db/db.module';
import { attentionCases, bookings, sessions, stationAllocations, stations } from '../../db/schema';
import { MembershipReminderService } from '../memberships/membership-reminder.service';
import { AuditService } from '../audit/audit.service';
import { ConfigService } from '../config/config.service';
import { DuesService } from '../billing/dues.service';
import { moneyOut } from './money';
import { BookingChangesService } from './booking-changes.service';
import { BookingsService } from './bookings.service';

const resolveBody = z.strictObject({
  action: z.enum(['correct_checkin', 'shift', 'wait', 'cancel_refund', 'confirm_no_show', 'dismiss']),
  reason: optionalReason,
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
    private readonly membershipReminders: MembershipReminderService,
    private readonly config: ConfigService,
    private readonly dues: DuesService,
  ) {}

  private caseOut(c: typeof attentionCases.$inferSelect) {
    return { id: c.id, kind: c.kind, state: c.state, bookingId: c.bookingId, sessionId: c.sessionId, paymentId: c.paymentId, membershipId: c.membershipId, reason: c.reason, resolution: c.resolution, version: Number(c.version), createdAt: c.createdAt.toISOString(), resolvedAt: c.resolvedAt?.toISOString() ?? null };
  }

  async listAttention(venue: VenueScope, q: { state?: string; kind?: string; cursor?: string; limit?: unknown }) {
    const limit = parseLimit(q.limit);
    const cursor = decodeCursor(q.cursor);
    if (q.state && !['open', 'resolved'].includes(q.state)) throw new AppException('INVALID_INPUT', 'state must be open or resolved', { fieldErrors: [{ path: 'state', message: 'invalid' }] });
    const kinds = ['missed_checkin', 'late_arrival', 'overrun', 'payment_mismatch', 'outstanding_dues', 'job_dead', 'other', 'payment_confirmation', 'payment_for_released_booking', 'membership_upi_unconfirmed', 'membership_expiring'];
    if (q.kind && !kinds.includes(q.kind)) throw new AppException('INVALID_INPUT', 'unknown kind', { fieldErrors: [{ path: 'kind', message: 'invalid' }] });
    await this.membershipReminders.sync(venue.id); // renewal reminders are on-read as well as daily
    const rows = await this.db.select().from(attentionCases).where(and(
      eq(attentionCases.venueId, venue.id), q.state ? eq(attentionCases.state, q.state as 'open' | 'resolved') : undefined, q.kind ? eq(attentionCases.kind, q.kind as never) : undefined,
      // Dues of a running session are a badge on the session; a leftover case from the old reminder is not an exception yet.
      sql`not (${attentionCases.kind} = 'outstanding_dues' and exists (select 1 from bookings lb where lb.id = ${attentionCases.bookingId} and lb.state = 'live'))`,
      cursor ? or(lt(attentionCases.createdAt, new Date(cursor.t)), and(eq(attentionCases.createdAt, new Date(cursor.t)), lt(attentionCases.id, cursor.id))) : undefined,
    )).orderBy(desc(attentionCases.createdAt), desc(attentionCases.id)).limit(limit + 1);
    const items = rows.slice(0, limit);
    const last = items[items.length - 1];
    return { items: items.map((c) => this.caseOut(c)), nextCursor: rows.length > limit && last ? encodeCursor({ t: last.createdAt.toISOString(), id: last.id }) : null };
  }

  /**
   * Venue sessions, newest first. `date` is the venue-local calendar date of the session start
   * (actual start, else arrival, else the booked start), converted to a UTC range with the venue time zone.
   */
  async listSessions(venue: VenueScope, q: { status?: string; stationId?: string; bookingId?: string; date?: string; cursor?: string; limit?: unknown }) {
    const limit = parseLimit(q.limit);
    const cursor = decodeCursor(q.cursor);
    if (q.status && !['live', 'completed'].includes(q.status)) throw new AppException('INVALID_INPUT', 'status must be live or completed', { fieldErrors: [{ path: 'status', message: 'invalid' }] });
    for (const [name, v] of [['stationId', q.stationId], ['bookingId', q.bookingId]] as const) {
      if (v !== undefined && !z.uuid().safeParse(v).success) throw new AppException('INVALID_INPUT', `${name} must be a UUID`, { fieldErrors: [{ path: name, message: 'invalid' }] });
    }
    let range: [Date, Date] | undefined;
    if (q.date !== undefined) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(q.date) || Number.isNaN(Date.parse(`${q.date}T00:00:00Z`))) throw new AppException('INVALID_INPUT', 'date must be YYYY-MM-DD', { fieldErrors: [{ path: 'date', message: 'invalid' }] });
      range = [zonedToUtc(q.date, 0, venue.timezone), zonedToUtc(addDays(q.date, 1), 0, venue.timezone)];
    }
    const at = sql`coalesce(${sessions.actualStartAt}, ${sessions.actualArrivalAt}, ${bookings.scheduledStartAt})`;
    const rows = await this.db
      .select({ s: sessions, b: bookings, label: stations.label })
      .from(sessions)
      .innerJoin(bookings, and(eq(bookings.venueId, sessions.venueId), eq(bookings.id, sessions.bookingId)))
      .innerJoin(stations, and(eq(stations.venueId, bookings.venueId), eq(stations.id, bookings.stationId)))
      .where(and(
        eq(sessions.venueId, venue.id),
        q.status ? eq(sessions.state, q.status as 'live' | 'completed') : undefined,
        q.stationId ? eq(bookings.stationId, q.stationId) : undefined,
        q.bookingId ? eq(sessions.bookingId, q.bookingId) : undefined,
        range ? sql`${at} >= ${range[0]} and ${at} < ${range[1]}` : undefined,
        cursor ? or(lt(sessions.createdAt, new Date(cursor.t)), and(eq(sessions.createdAt, new Date(cursor.t)), lt(sessions.id, cursor.id))) : undefined,
      ))
      .orderBy(desc(sessions.createdAt), desc(sessions.id))
      .limit(limit + 1);
    const items = rows.slice(0, limit);
    const last = items[items.length - 1];
    const dueOf = new Map<string, number>();
    for (const { s, b } of items) if (s.state === 'live') dueOf.set(s.id, (await this.dues.balanceOf(this.db, venue.id, b.id)).dueMinor);
    return {
      items: items.map(({ s, b, label }) => ({
        id: s.id, state: s.state, version: Number(s.version), bookingId: b.id, bookingReference: b.reference, customerId: b.customerId, stationId: b.stationId, stationLabel: label,
        scheduled: { startAt: b.scheduledStartAt.toISOString(), endAt: b.scheduledEndAt.toISOString() },
        actualArrivalAt: s.actualArrivalAt?.toISOString() ?? null, actualStartAt: s.actualStartAt?.toISOString() ?? null, actualEndAt: s.actualEndAt?.toISOString() ?? null,
        due: (dueOf.get(s.id) ?? 0) > 0 ? moneyOut(dueOf.get(s.id)!, venue.currency) : null,
        createdAt: s.createdAt.toISOString(), updatedAt: s.updatedAt.toISOString(),
      })),
      nextCursor: rows.length > limit && last ? encodeCursor({ t: last.s.createdAt.toISOString(), id: last.s.id }) : null,
    };
  }

  async resolve(tx: Tx, venue: VenueScope, actor: string, caseId: string, raw: unknown) {
    const body = parseInput(resolveBody, raw);
    const [c] = await tx.select().from(attentionCases).where(and(eq(attentionCases.venueId, venue.id), eq(attentionCases.id, caseId))).limit(1).for('update');
    if (!c) throw new AppException('NOT_FOUND', 'Attention case not found');
    if (c.state === 'resolved') return { case: this.caseOut(c), entity: null };
    assertVersion(Number(c.version), body.expectedVersion, 'attention case');
    const payload = body.actionPayload ?? {};
    if (body.action === 'wait') {
      await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'attention.wait', entityType: 'attention_case', entityId: c.id, reason: body.reason ?? null }, tx);
      return { case: this.caseOut(c), entity: null };
    }
    if (body.action === 'dismiss') {
      // An overrun is informational: the session is handled on the floor, so staff may simply dismiss the alert.
      if (c.kind !== 'overrun') throw new AppException('INVALID_TRANSITION', 'Only overrun alerts can be dismissed');
      const now = this.clock.now();
      const [u] = await tx.update(attentionCases).set({ state: 'resolved', resolution: 'dismissed', resolvedBy: actor, resolvedAt: now, version: sql`${attentionCases.version} + 1`, updatedAt: now }).where(eq(attentionCases.id, c.id)).returning();
      await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'attention.dismiss', entityType: 'attention_case', entityId: c.id, reason: body.reason ?? null }, tx);
      return { case: this.caseOut(u!), entity: null };
    }
    if (!c.bookingId) throw new AppException('INVALID_TRANSITION', 'This case is not linked to a booking');
    const bookingVersion = payload['bookingVersion'];
    if (typeof bookingVersion !== 'number') throw new AppException('INVALID_INPUT', 'actionPayload.bookingVersion is required', { fieldErrors: [{ path: 'actionPayload.bookingVersion', message: 'required', code: 'required' }] });
    let entity: unknown;
    switch (body.action) {
      case 'correct_checkin':
        entity = await this.changes.checkIn(tx, venue, actor, c.bookingId, { actualArrivalAt: payload['actualArrivalAt'] ?? this.clock.now().toISOString(), expectedVersion: bookingVersion, reason: body.reason }, { staffCorrection: true });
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
    await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: `attention.${body.action}`, entityType: 'attention_case', entityId: c.id, reason: body.reason ?? null }, tx);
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
    const rules = await this.config.effectiveRules(venue.id, at);
    return {
      at: at.toISOString(),
      showupGraceMinutes: rules.showup.graceMinutes,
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
