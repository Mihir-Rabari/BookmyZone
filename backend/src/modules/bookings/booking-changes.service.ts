import { timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { VenueScope } from '../../common/auth/principal';
import { ClockService } from '../../common/clock';
import { pgCode, pgConstraint, TxService, type Tx } from '../../common/db/tx';
import { AppException } from '../../common/errors/app-exception';
import { assertVersion } from '../../common/version';
import { parseInput, optionalReason, NO_REASON } from '../../common/zod-body';
import { withinOpeningHours } from '../../common/time';
import { DB, type Database } from '../../db/db.module';
import { accessories, attentionCases, bundleStations, bookingAdjustments, bookingShifts, bookings, sessions } from '../../db/schema';
import { AuditService } from '../audit/audit.service';
import { DuesService } from '../billing/dues.service';
import { BarService } from './bar.service';
import { ConfigService } from '../config/config.service';
import { BookingContextService } from './booking-context.service';
import { BookingsService } from './bookings.service';
import { SessionChargesService, SETTLEMENTS } from './session-charges.service';
import { peakUsage } from './stock';
import { quotes } from '../../db/schema';
import { LoyaltyLedgerService } from '../loyalty/loyalty-ledger.service';
import { IncludedUsageService } from '../memberships/included-usage.service';
import { MembershipEvalService, type ResourceContext } from '../memberships/membership-eval.service';

type BookingRow = typeof bookings.$inferSelect;
import { overrunNeedsAttention } from './session-tolerance';
const CLOCK_SKEW_MS = 60_000;
const checkInBody = z.strictObject({ actualArrivalAt: z.iso.datetime(), expectedVersion: z.number().int().min(1), reason: optionalReason, code: z.string().trim().regex(/^\d{6}$/, 'The code has 6 digits').optional() });
const MAX_CODE_ATTEMPTS = 5;
const adjustBody = z.strictObject({ actualArrivalAt: z.iso.datetime(), expectedVersion: z.number().int().min(1), reason: optionalReason });
const shiftBody = z.strictObject({ startAt: z.iso.datetime(), expectedVersion: z.number().int().min(1), reason: optionalReason });
const shiftSearchBody = z.strictObject({ from: z.iso.datetime(), to: z.iso.datetime() });
/** `settlement` decides what happens to the unused minutes of an early end: keep_full (default, nothing changes), credit_unused (credit note, the bill shrinks) or refund_unused (credit note plus the refund of what was paid). */
const completeBody = z.strictObject({ actualEndAt: z.iso.datetime(), expectedVersion: z.number().int().min(1), settlement: z.enum(SETTLEMENTS).optional(), reason: optionalReason });

@Injectable()
export class BookingChangesService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly txs: TxService,
    private readonly ctx: BookingContextService,
    private readonly bookingsSvc: BookingsService,
    private readonly config: ConfigService,
    private readonly clock: ClockService,
    private readonly audit: AuditService,
    private readonly memberships: MembershipEvalService,
    private readonly loyalty: LoyaltyLedgerService,
    private readonly included: IncludedUsageService,
    private readonly dues: DuesService,
    private readonly bar: BarService,
    private readonly charges: SessionChargesService,
  ) {}

  /**
   * Every booking that is not a walk-in has a six digit code (see BookingsService.create; older bookings with a null code need none) the customer shows at the desk. It is checked before anything is locked, on its own
   * connection, so a wrong guess is counted even though the check-in itself fails; after five wrong guesses the booking refuses more.
   */
  private async verifyCheckinCode(venueId: string, bookingId: string, given: string | undefined): Promise<void> {
    const [b] = await this.db.select({ code: bookings.checkinCode, attempts: bookings.checkinAttempts, state: bookings.state }).from(bookings).where(and(eq(bookings.venueId, venueId), eq(bookings.id, bookingId))).limit(1);
    if (!b || !b.code || b.state === 'live') return; // not found is reported by the lock below; no code on desk bookings; a replay of a finished check-in needs none
    if (b.attempts >= MAX_CODE_ATTEMPTS) throw new AppException('RATE_LIMITED', 'Too many wrong codes. Ask the customer to contact the venue manager.');
    const bad = () => new AppException('INVALID_INPUT', 'The customer code is wrong', { fieldErrors: [{ path: 'code', message: given ? 'does not match the customer code' : 'the customer code is required', code: given ? 'code_invalid' : 'code_required' }] });
    if (!given) throw bad();
    const a = Buffer.from(given);
    const e = Buffer.from(b.code);
    if (a.length !== e.length || !timingSafeEqual(a, e)) {
      await this.db.update(bookings).set({ checkinAttempts: sql`${bookings.checkinAttempts} + 1` }).where(eq(bookings.id, bookingId));
      throw bad();
    }
  }

  /**
   * Policy 9 and shift/adjust rules: the quote and duration are preserved, but access, membership coverage of the WHOLE new
   * interval and reward validity are revalidated; an ineligible change is rejected (admin resolves with refund/cancel), never repriced.
   */
  private async revalidateBenefits(tx: Tx, venue: VenueScope, b: BookingRow, typeId: string, start: Date, end: Date): Promise<void> {
    const rc: ResourceContext = { stationId: b.stationId, stationTypeId: typeId, gameId: b.gameId, accessoryId: b.accessoryId, players: b.players, startAt: start, durationMinutes: b.reservedMinutes };
    await this.memberships.assertAccess(tx, venue, b.customerId, rc);
    const [q] = await tx.select({ pv: quotes.policyVersions }).from(quotes).where(eq(quotes.id, b.quoteId)).limit(1);
    await this.memberships.assertBenefitsCover(tx, venue, b.customerId, (q?.pv as { benefitVersionIds?: string[] } | undefined)?.benefitVersionIds ?? [], rc);
    await this.loyalty.assertReservationsCover(tx, venue.id, b.id, end);
  }

  // ------------------------------------------------------------ show-up expiry

  private showupDeadline(b: BookingRow, graceMinutes: number): Date {
    return new Date(Math.min(b.scheduledStartAt.getTime() + graceMinutes * 60_000, b.scheduledEndAt.getTime()));
  }

  /** Releases the allocation and opens an attention case. Must run with the booking row locked. */
  private async expireShowupLocked(tx: Tx, b: BookingRow): Promise<BookingRow> {
    const now = this.clock.now();
    await this.ctx.releaseAllocations(tx, b.id);
    const [u] = await tx.update(bookings).set({ state: 'released_attention', version: sql`${bookings.version} + 1`, updatedAt: now }).where(eq(bookings.id, b.id)).returning();
    const dedupeKey = `missed_checkin:${b.id}`;
    const [open] = await tx.select({ id: attentionCases.id }).from(attentionCases).where(and(eq(attentionCases.venueId, b.venueId), eq(attentionCases.dedupeKey, dedupeKey), eq(attentionCases.state, 'open'))).limit(1);
    if (!open) await tx.insert(attentionCases).values({ venueId: b.venueId, bookingId: b.id, kind: 'missed_checkin', dedupeKey, reason: 'Show-up deadline passed without check-in' });
    await this.audit.record({ orgId: b.orgId, venueId: b.venueId, actorLabel: 'system:showup-expiry', action: 'booking.showup_expired', entityType: 'booking', entityId: b.id }, tx);
    return u!;
  }

  /** Serialized with check-in by the booking row lock. Returns true if the booking was expired by this call. */
  async expireShowupIfDue(venueId: string, bookingId: string): Promise<boolean> {
    return this.txs.run(async (tx) => {
      const [b] = await tx.select().from(bookings).where(and(eq(bookings.venueId, venueId), eq(bookings.id, bookingId))).limit(1).for('update');
      if (!b || b.state !== 'confirmed' || b.walkIn) return false; // a walk-in is started by the desk (create + start); old unstarted ones are never auto-released
      const rules = await this.config.effectiveRules(venueId, b.scheduledStartAt, tx);
      if (this.clock.now() <= this.showupDeadline(b, rules.showup.graceMinutes)) return false;
      await this.expireShowupLocked(tx, b);
      return true;
    });
  }

  /** Job entry point (scheduled by FEAT-004): expires every due confirmed booking. Skips rows other workers hold. */
  async sweepShowups(limit = 200): Promise<number> {
    const now = this.clock.now();
    const candidates = await this.db.select({ id: bookings.id, venueId: bookings.venueId }).from(bookings)
      .where(and(eq(bookings.state, 'confirmed'), lte(bookings.scheduledStartAt, now))).orderBy(asc(bookings.scheduledStartAt)).limit(limit);
    let n = 0;
    for (const c of candidates) if (await this.expireShowupIfDue(c.venueId, c.id)) n++;
    return n;
  }

  // ------------------------------------------------------------ check-in

  /** `staffCorrection`: an audited correction made by staff from an attention case does not need the code the customer shows at the desk. */
  async checkIn(tx: Tx, venue: VenueScope, actor: string, bookingId: string, raw: unknown, opts: { staffCorrection?: boolean } = {}) {
    const body = parseInput(checkInBody, raw);
    if (!opts.staffCorrection) await this.verifyCheckinCode(venue.id, bookingId, body.code);
    const now = this.clock.now();
    const arrival = new Date(body.actualArrivalAt);
    if (arrival.getTime() > now.getTime() + CLOCK_SKEW_MS) throw new AppException('INVALID_INTERVAL', 'Arrival time cannot be in the future');
    const b = await this.bookingsSvc.lockBooking(tx, venue.id, bookingId);
    if (b.state === 'live') return this.respond(tx, venue, b); // idempotent: already checked in
    if (b.state !== 'confirmed' && b.state !== 'released_attention') throw new AppException('INVALID_TRANSITION', `A ${b.state} booking cannot be checked in`);
    assertVersion(Number(b.version), body.expectedVersion, 'booking');
    const rules = await this.config.effectiveRules(venue.id, b.scheduledStartAt, tx);

    let earlyStartMinutes: number | null = null;
    let moved: { startAt: Date; endAt: Date } | null = null;
    let lateStart: { lateMinutes: number; lostMinutes: number; fullEndAt: Date } | null = null;
    if (b.state === 'confirmed') {
      // An early start MOVES the booking: the window becomes [now, now + reservedMinutes] (the paid duration), so the station is not blocked
      // until the booked end. The new window is checked first (stations of a bundle, accessory stock, other customers' checkout holds), and
      // nothing changes when it is not free. The price is never recomputed. A LATE start moves the booking the same way (a session always runs the
      // purchased minutes from its actual start); its tail is checked too but never refuses the start: it is cut at the next collision instead.
      const memberIdsAll = b.bundleId ? (await tx.select({ s: bundleStations.stationId }).from(bundleStations).where(eq(bundleStations.bundleId, b.bundleId))).map((x) => x.s) : [b.stationId];
      if (now > b.scheduledStartAt) {
        const fullEnd = new Date(now.getTime() + b.reservedMinutes * 60_000);
        let end = fullEnd;
        const cut = (t: Date) => { if (t > now && t < end) end = t; };
        for (const sid of memberIdsAll) for (const x of await this.ctx.stationBusy(tx, sid, now, fullEnd, b.id)) cut(x.startAt);
        for (const h of await this.ctx.checkoutHolds(tx, venue.id, memberIdsAll, now, fullEnd, b.customerId)) cut(h.startAt);
        if (end < b.scheduledEndAt && b.scheduledEndAt > now) end = b.scheduledEndAt; // never shorter than what was already booked
        const accIds = [...new Set((b.accessoryIds as string[] | null)?.length ? (b.accessoryIds as string[]) : b.accessoryId ? [b.accessoryId] : [])];
        for (const a of accIds) {
          try { await this.ctx.lockAndCheckStock(tx, venue.id, a, now, end, 1, b.id); } catch (e) {
            if (!(e instanceof AppException) || e.code !== 'ACCESSORY_STOCK_EXHAUSTED') throw e;
            if (b.scheduledEndAt > now) end = b.scheduledEndAt; // the accessory is taken after the booked end: keep what was held
          }
        }
        if (end <= now) throw new AppException('STATION_CONFLICT', 'The station is already taken by the next booking, so this booking cannot start now');
        await this.ctx.releaseAllocations(tx, b.id);
        await this.ctx.allocate(tx, venue.id, b.id, b.stationId, b.accessoryId, now, end);
        moved = { startAt: now, endAt: end };
        lateStart = { lateMinutes: Math.max(1, Math.round((now.getTime() - b.scheduledStartAt.getTime()) / 60_000)), lostMinutes: Math.round((fullEnd.getTime() - end.getTime()) / 60_000), fullEndAt: fullEnd };
      }
      if (now < b.scheduledStartAt) {
        const newEnd = new Date(now.getTime() + b.reservedMinutes * 60_000);
        const memberIds = b.bundleId ? (await tx.select({ s: bundleStations.stationId }).from(bundleStations).where(eq(bundleStations.bundleId, b.bundleId))).map((x) => x.s) : [b.stationId];
        for (const sid of memberIds) {
          const busy = (await this.ctx.stationBusy(tx, sid, now, newEnd, b.id)).sort((x, y) => x.startAt.getTime() - y.startAt.getTime());
          if (busy.length) {
            const freeAt = busy.reduce((m, x) => (x.endAt > m ? x.endAt : m), busy[0]!.endAt);
            const startsAt = busy[0]!.startAt > now ? busy[0]!.startAt : null;
            const msg = startsAt
              ? `The station is booked from ${startsAt.toISOString()}, which is inside the ${b.reservedMinutes} minutes this early start needs, so the booking cannot start early`
              : `The previous session on this station has not ended yet (it frees up at ${freeAt.toISOString()}), so this booking cannot start early`;
            throw new AppException('STATION_CONFLICT', msg, { details: { opensAt: b.scheduledStartAt.toISOString(), stationFreeAt: freeAt.toISOString(), earlyStartEndsAt: newEnd.toISOString() } });
          }
        }
        await this.ctx.assertNoCheckoutHold(tx, venue.id, memberIds, now, newEnd, b.customerId);
        if (b.accessoryId) await this.ctx.lockAndCheckStock(tx, venue.id, b.accessoryId, now, newEnd, 1, b.id);
        await this.ctx.releaseAllocations(tx, b.id);
        await this.ctx.allocate(tx, venue.id, b.id, b.stationId, b.accessoryId, now, newEnd);
        earlyStartMinutes = Math.max(1, Math.round((b.scheduledStartAt.getTime() - now.getTime()) / 60_000));
        moved = { startAt: now, endAt: newEnd };
      }
      if (!b.walkIn && now > this.showupDeadline(b, rules.showup.graceMinutes)) { // a walk-in is at the desk: staff starting it is never refused for lateness
        throw new AppException('SHOWUP_EXPIRED', 'The show-up deadline has passed; the booking is released to attention', { details: { deadline: this.showupDeadline(b, rules.showup.graceMinutes).toISOString() } });
      }
    } else {
      // Audited recovery: needs a fresh, conflict-free allocation of the original interval.
      if (now >= b.scheduledEndAt) throw new AppException('SHOWUP_EXPIRED', 'The booked interval has already ended');
      await this.ctx.allocate(tx, venue.id, b.id, b.stationId, b.accessoryId, b.scheduledStartAt, b.scheduledEndAt);
      await this.bookingsSvc.resolveCases(tx, b.id, actor, 'correct_checkin');
    }
    await tx.insert(sessions).values({ venueId: venue.id, bookingId: b.id, actualArrivalAt: arrival, actualStartAt: now, state: 'live', earlyStartMinutes });
    const [u] = await tx.update(bookings).set({ ...(moved ? { scheduledStartAt: moved.startAt, scheduledEndAt: moved.endAt } : {}), state: 'live', version: sql`${bookings.version} + 1`, updatedAt: now }).where(eq(bookings.id, b.id)).returning();
    // Unpaid money while the session runs is shown as a badge, not as an Attention case: Attention opens only when the session completes with dues.
    await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: b.state === 'released_attention' ? 'booking.checkin_recovered' : 'booking.checked_in', entityType: 'booking', entityId: b.id, reason: body.reason ?? null, after: { actualArrivalAt: arrival, actualStartAt: now } }, tx);
    if (moved) await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'booking.early_start', entityType: 'booking', entityId: b.id, reason: 'early start', before: { startAt: b.scheduledStartAt, endAt: b.scheduledEndAt }, after: { startAt: moved.startAt, endAt: moved.endAt, earlyStartMinutes } }, tx);
    if (lateStart && moved) await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'booking.late_start', entityType: 'booking', entityId: b.id, reason: 'late start', before: { startAt: b.scheduledStartAt, endAt: b.scheduledEndAt }, after: { startAt: moved.startAt, endAt: moved.endAt, lateMinutes: lateStart.lateMinutes, lostMinutes: lateStart.lostMinutes, fullEndAt: lateStart.fullEndAt } }, tx);
    return { ...(await this.respond(tx, venue, u!)), lostMinutes: lateStart?.lostMinutes ?? 0, lateStartMinutes: lateStart?.lateMinutes ?? 0 };
  }

  private async respond(tx: Tx, venue: VenueScope, b: BookingRow) {
    const booking = await this.bookingsSvc.serialize(tx, venue, b);
    return { booking, session: booking.session };
  }

  // ------------------------------------------------------------ shift

  private async shiftCandidates(venue: VenueScope, b: BookingRow, from: Date, to: Date) {
    const rules = await this.config.effectiveRules(venue.id, this.clock.now(), this.db);
    const sched = await this.config.effectiveSchedule(venue.id, this.clock.now(), this.db);
    const duration = b.reservedMinutes;
    const step = rules.booking_rules.slotIntervalMinutes * 60_000;
    const now = this.clock.now();
    const lower = Math.max(from.getTime(), now.getTime(), b.scheduledStartAt.getTime() + 1);
    const upper = Math.min(to.getTime(), Math.max(now.getTime(), b.scheduledStartAt.getTime()) + rules.shift.searchHorizonHours * 3_600_000);
    const memberIds = b.bundleId ? (await this.db.select({ s: bundleStations.stationId }).from(bundleStations).where(eq(bundleStations.bundleId, b.bundleId))).map((x) => x.s) : [b.stationId];
    const busy = (await Promise.all(memberIds.map((id) => this.ctx.stationBusy(this.db, id, new Date(lower), new Date(upper + duration * 60_000), b.id)))).flat();
    const stock = b.accessoryId ? await this.ctx.accessoryAllocs(this.db, b.accessoryId, new Date(lower), new Date(upper + duration * 60_000), b.id) : [];
    const accTotal = b.accessoryId ? (await this.db.select({ total: accessories.totalQty }).from(accessories).where(eq(accessories.id, b.accessoryId)).limit(1))[0] : undefined;
    const slots: { startAt: string; endAt: string; stationId: string; status: 'full' | 'partial' | 'unavailable'; availableMinutes: number; reasons: string[] }[] = [];
    for (let t = Math.ceil(lower / step) * step; t <= upper && slots.length < 300; t += step) {
      const start = new Date(t);
      const end = new Date(t + duration * 60_000);
      const reasons: string[] = [];
      let free = BookingContextService.freeMinutesFrom(busy, start, duration);
      if (free < duration) reasons.push('station_busy');
      if (sched && !withinOpeningHours(sched.schedule, venue.timezone, start, end)) { reasons.push('outside_hours'); free = 0; }
      if (accTotal && peakUsage(stock, start, end) + 1 > accTotal.total) { reasons.push('accessory_unavailable'); free = Math.min(free, 0); }
      slots.push({ startAt: start.toISOString(), endAt: end.toISOString(), stationId: b.stationId, status: free >= duration ? 'full' : free > 0 ? 'partial' : 'unavailable', availableMinutes: free, reasons });
    }
    return slots;
  }

  async searchShift(venue: VenueScope, bookingId: string, raw: unknown) {
    const body = parseInput(shiftSearchBody, raw);
    const from = new Date(body.from);
    const to = new Date(body.to);
    if (to <= from) throw new AppException('INVALID_INTERVAL', 'to must be after from');
    const [b] = await this.db.select().from(bookings).where(and(eq(bookings.venueId, venue.id), eq(bookings.id, bookingId))).limit(1);
    if (!b) throw new AppException('NOT_FOUND', 'Booking not found');
    if (b.state !== 'confirmed' && b.state !== 'released_attention') throw new AppException('INVALID_TRANSITION', `A ${b.state} booking cannot be shifted`);
    return { originalDurationMinutes: b.reservedMinutes, slots: await this.shiftCandidates(venue, b, from, to) };
  }

  async shift(tx: Tx, venue: VenueScope, actor: string, bookingId: string, raw: unknown) {
    const body = parseInput(shiftBody, raw);
    const b = await this.bookingsSvc.lockBooking(tx, venue.id, bookingId);
    if (b.state !== 'confirmed' && b.state !== 'released_attention') throw new AppException('INVALID_TRANSITION', `A ${b.state} booking cannot be shifted`);
    const now = this.clock.now();
    const rules = await this.config.effectiveRules(venue.id, now, tx);
    const maxShifts = rules.shift.maxSuccessfulShifts;
    if (b.shiftCount >= maxShifts) {
      throw new AppException('SHIFT_LIMIT', maxShifts === 0 ? 'Manual shifts are disabled by the shift policy' : 'This booking has already used its single manual shift', { details: { maxSuccessfulShifts: maxShifts } });
    }
    assertVersion(Number(b.version), body.expectedVersion, 'booking');
    const newStart = new Date(body.startAt);
    if (newStart <= b.scheduledStartAt) throw new AppException('INVALID_INTERVAL', 'A shift must move the booking to a later start');
    if (newStart < now) throw new AppException('INVALID_INTERVAL', 'A shift cannot start in the past');
    if (newStart.getTime() > Math.max(now.getTime(), b.scheduledStartAt.getTime()) + rules.shift.searchHorizonHours * 3_600_000) {
      throw new AppException('INVALID_INTERVAL', `A shift can move at most ${rules.shift.searchHorizonHours} hours ahead`);
    }
    const duration = b.reservedMinutes; // full original duration only, never shortened
    const v = await this.ctx.validate(tx, venue, { stationId: b.stationId, bundleId: b.bundleId, gameId: b.gameId, accessoryId: b.accessoryId, accessoryIds: b.accessoryIds as string[], players: b.players, startAt: newStart, durationMinutes: duration }, { admin: true });
    if (Math.floor(newStart.getTime() / 60_000) % rules.booking_rules.slotIntervalMinutes !== 0) throw new AppException('INVALID_INTERVAL', 'Start must fall on a slot boundary', { details: { reason: 'slot_alignment' } });
    await this.revalidateBenefits(tx, venue, b, v.station.typeId, newStart, v.endAt);
    const busy = await this.ctx.stationBusy(tx, b.stationId, newStart, v.endAt, b.id);
    const free = BookingContextService.freeMinutesFrom(busy, newStart, duration);
    if (free === 0) throw new AppException('STATION_CONFLICT', 'The station is not free at the selected start');
    if (free < duration) throw new AppException('SHIFT_PARTIAL_ONLY', 'Only part of the original duration is free at that start; shifts require the full duration', { details: { availableMinutes: free, requiredMinutes: duration } });

    await this.ctx.releaseAllocations(tx, b.id);
    await this.ctx.allocate(tx, venue.id, b.id, b.stationId, b.accessoryId, newStart, v.endAt);
    let shiftId: string;
    try {
      const [s] = await tx.insert(bookingShifts).values({ venueId: venue.id, bookingId: b.id, oldStartAt: b.scheduledStartAt, oldEndAt: b.scheduledEndAt, newStartAt: newStart, newEndAt: v.endAt, actorUserId: actor, reason: body.reason ?? NO_REASON }).returning({ id: bookingShifts.id });
      shiftId = s!.id;
    } catch (e) {
      if (pgCode(e) === '23505' && pgConstraint(e) === 'booking_shifts_one_success_uq') throw new AppException('SHIFT_LIMIT', 'This booking has already used its single manual shift');
      throw e;
    }
    const [u] = await tx.update(bookings).set({ scheduledStartAt: newStart, scheduledEndAt: v.endAt, shiftCount: b.shiftCount + 1, state: 'confirmed', version: sql`${bookings.version} + 1`, updatedAt: now }).where(eq(bookings.id, b.id)).returning();
    if (b.state === 'released_attention') await this.bookingsSvc.resolveCases(tx, b.id, actor, 'shift');
    await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'booking.shifted', entityType: 'booking', entityId: b.id, reason: body.reason ?? null, before: { startAt: b.scheduledStartAt, endAt: b.scheduledEndAt }, after: { startAt: newStart, endAt: v.endAt, shiftId } }, tx);
    return { booking: await this.bookingsSvc.serialize(tx, venue, u!), shiftUid: shiftId };
  }

  // ------------------------------------------------------------ late arrival adjustment

  async adjustArrival(tx: Tx, venue: VenueScope, actor: string, bookingId: string, raw: unknown) {
    const body = parseInput(adjustBody, raw);
    const b = await this.bookingsSvc.lockBooking(tx, venue.id, bookingId);
    if (b.state !== 'confirmed' && b.state !== 'released_attention') throw new AppException('INVALID_TRANSITION', `A ${b.state} booking cannot be adjusted`);
    assertVersion(Number(b.version), body.expectedVersion, 'booking');
    const now = this.clock.now();
    const arrival = new Date(body.actualArrivalAt);
    if (arrival > new Date(now.getTime() + CLOCK_SKEW_MS)) throw new AppException('INVALID_INTERVAL', 'Arrival time cannot be in the future');
    if (arrival <= b.scheduledStartAt) throw new AppException('INVALID_INTERVAL', 'Adjustment only applies to arrivals later than the scheduled start');
    const end = new Date(arrival.getTime() + b.reservedMinutes * 60_000);
    // Full original duration from the actual arrival; the whole new interval is revalidated.
    const av = await this.ctx.validate(tx, venue, { stationId: b.stationId, bundleId: b.bundleId, gameId: b.gameId, accessoryId: b.accessoryId, accessoryIds: b.accessoryIds as string[], players: b.players, startAt: arrival, durationMinutes: b.reservedMinutes }, { admin: true });
    await this.revalidateBenefits(tx, venue, b, av.station.typeId, arrival, end);
    await this.ctx.releaseAllocations(tx, b.id);
    await this.ctx.allocate(tx, venue.id, b.id, b.stationId, b.accessoryId, arrival, end);
    await tx.insert(bookingAdjustments).values({ venueId: venue.id, bookingId: b.id, oldStartAt: b.scheduledStartAt, oldEndAt: b.scheduledEndAt, newStartAt: arrival, newEndAt: end, actorUserId: actor, reason: body.reason ?? NO_REASON });
    const [u] = await tx.update(bookings).set({ scheduledStartAt: arrival, scheduledEndAt: end, state: 'confirmed', version: sql`${bookings.version} + 1`, updatedAt: now }).where(eq(bookings.id, b.id)).returning();
    if (b.state === 'released_attention') await this.bookingsSvc.resolveCases(tx, b.id, actor, 'late_arrival_adjusted');
    await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'booking.arrival_adjusted', entityType: 'booking', entityId: b.id, reason: body.reason ?? null, before: { startAt: b.scheduledStartAt, endAt: b.scheduledEndAt }, after: { startAt: arrival, endAt: end } }, tx);
    return this.bookingsSvc.serialize(tx, venue, u!);
  }

  // ------------------------------------------------------------ complete session

  async completeSession(tx: Tx, venue: VenueScope, actor: string, sessionId: string, idemKey: string, raw: unknown) {
    const body = parseInput(completeBody, raw);
    const [s] = await tx.select().from(sessions).where(and(eq(sessions.venueId, venue.id), eq(sessions.id, sessionId))).limit(1).for('update');
    if (!s) throw new AppException('NOT_FOUND', 'Session not found');
    const b = await this.bookingsSvc.lockBooking(tx, venue.id, s.bookingId);
    if (s.state === 'completed') return { session: this.sessionOut(s), booking: await this.bookingsSvc.serialize(tx, venue, b), ledger: await this.ledgerSummary(tx, venue, b.id), settlement: await this.charges.settlementOf(tx, venue, s.id, venue.currency) };
    assertVersion(Number(s.version), body.expectedVersion, 'session');
    const now = this.clock.now();
    const end = new Date(body.actualEndAt);
    if (end.getTime() > now.getTime() + CLOCK_SKEW_MS) throw new AppException('INVALID_INTERVAL', 'actualEndAt cannot be in the future');
    if (s.actualStartAt && end < s.actualStartAt) throw new AppException('INVALID_INTERVAL', 'actualEndAt cannot be before the session start');
    await this.bar.assertSettled(tx, venue, b.id); // the bar tab is paid before the session can end
    // An early end can give the unused time back (credit note, optionally refunded). It is written BEFORE the balance is synced and before loyalty is earned, so both see the settled booking.
    const settlement = body.settlement ?? 'keep_full';
    const settled = settlement === 'keep_full' ? null : await this.charges.settleEarlyEnd(tx, venue, actor, b, s, end, settlement, body.reason ?? null);
    const [us] = await tx.update(sessions).set({ state: 'completed', actualEndAt: end, completionKey: idemKey, version: sql`${sessions.version} + 1`, updatedAt: now }).where(eq(sessions.id, s.id)).returning();
    const [ub] = await tx.update(bookings).set({ state: 'completed', version: sql`${bookings.version} + 1`, updatedAt: now }).where(eq(bookings.id, b.id)).returning();
    // Root cause of issue #4: ending a session must free the station and accessory immediately, not at the booked end.
    await this.ctx.releaseAllocations(tx, b.id);
    await this.dues.syncAttention(tx, venue.id, b.id, actor); // opens an outstanding_dues case when the session ends unpaid (U-9)
    // Overrun is surfaced for staff; it never extends billing and never overwrites the next reservation.
    if (overrunNeedsAttention(end, b.scheduledEndAt)) { // up to SESSION_TOLERANCE_MINUTES over is allowed and opens no case
      await tx.insert(attentionCases).values({ venueId: venue.id, bookingId: b.id, sessionId: s.id, kind: 'overrun', dedupeKey: `overrun:${s.id}`, reason: `Session ran ${Math.round((end.getTime() - b.scheduledEndAt.getTime()) / 60_000)} min past the booked end` }).onConflictDoNothing();
    }
    // Reservation is consumed (not a new redemption) and paid RESERVED minutes earn exactly once; overrun never earns.
    // When the unused time was credited or refunded, reward and included minutes follow the same rule as money: only the share actually played stays consumed, the rest goes back.
    const unusedShare = settled && settled.unusedMinutes > 0 ? { unusedMinutes: settled.unusedMinutes, reservedMinutes: settled.reservedMinutes } : undefined;
    const consumedMinutes = await this.loyalty.consume(tx, venue, b.customerId, b.id, unusedShare);
    // Included membership minutes/sessions are consumed once (the reservation becomes consumed); they are not paid minutes and never earn.
    const includedConsumed = await this.included.consume(tx, venue.id, b.id, unusedShare);
    const [q] = await tx.select({ pv: quotes.policyVersions }).from(quotes).where(eq(quotes.id, b.quoteId)).limit(1);
    const pv = (q?.pv ?? {}) as { loyaltyVersionIds?: string[]; membershipVersionIds?: string[] };
    // Earn rules look at the interval that was booked and paid for, so an early start does not change what is earned.
    const shiftMs = (s.earlyStartMinutes ?? 0) * 60_000;
    const paidStart = new Date(b.scheduledStartAt.getTime() + shiftMs);
    // When unused time was credited or refunded, only the minutes actually played are paid minutes: loyalty follows what was consumed.
    const playedMinutes = unusedShare && settled ? settled.playedMinutes : b.reservedMinutes;
    const paidEnd = new Date(b.scheduledEndAt.getTime() + shiftMs - (b.reservedMinutes - playedMinutes) * 60_000);
    const earned = await this.loyalty.earn(tx, venue, { id: b.id, customerId: b.customerId, stationId: b.stationId, bundleId: b.bundleId, gameId: b.gameId, accessoryId: b.accessoryId, accessoryIds: b.accessoryIds as string[], players: b.players, startAt: paidStart, endAt: paidEnd, reservedMinutes: playedMinutes }, consumedMinutes + includedConsumed.coveredMinutes,
      { loyaltyVersionIds: pv.loyaltyVersionIds ?? [], membershipVersions: await this.memberships.loadVersions(tx, venue.id, pv.membershipVersionIds ?? []) }, end);
    await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'session.completed', entityType: 'session', entityId: s.id, after: { actualEndAt: end, consumedRewardMinutes: consumedMinutes, consumedIncluded: includedConsumed, earnedGrants: earned.grants, settlement } }, tx);
    const cur = (n: number) => ({ amountMinor: String(n), currency: venue.currency });
    return {
      session: this.sessionOut(us!), booking: await this.bookingsSvc.serialize(tx, venue, ub!), ledger: { consumedRewardMinutes: consumedMinutes, consumedIncluded: includedConsumed, creditedPaidMinutes: earned.credited, earnedGrants: earned.grants },
      settlement: settled ? { settlement: settled.settlement, unusedMinutes: settled.unusedMinutes, playedMinutes: settled.playedMinutes, credit: cur(settled.creditMinor), refund: cur(settled.refundedMinor), chargeId: settled.chargeId, documentId: settled.documentId, documentNumber: settled.documentNumber, refundIds: settled.refundIds } : null,
    };
  }

  private async ledgerSummary(tx: Tx, venue: VenueScope, bookingId: string) {
    return { consumedRewardMinutes: await this.loyalty.reservedMinutes(tx, venue.id, bookingId), replayed: true };
  }

  private sessionOut(s: typeof sessions.$inferSelect) {
    return { id: s.id, bookingId: s.bookingId, state: s.state, version: Number(s.version), actualArrivalAt: s.actualArrivalAt?.toISOString() ?? null, actualStartAt: s.actualStartAt?.toISOString() ?? null, actualEndAt: s.actualEndAt?.toISOString() ?? null, earlyStartMinutes: s.earlyStartMinutes };
  }
}
