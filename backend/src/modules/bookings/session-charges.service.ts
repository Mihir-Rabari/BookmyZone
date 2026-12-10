import { Inject, Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { VenueScope } from '../../common/auth/principal';
import { ClockService } from '../../common/clock';
import type { Tx } from '../../common/db/tx';
import { AppException } from '../../common/errors/app-exception';
import { withinOpeningHours } from '../../common/time';
import { assertVersion } from '../../common/version';
import { parseInput, optionalReason } from '../../common/zod-body';
import { DB, type Database } from '../../db/db.module';
import { bookingCharges, bookings, invoices, sessions } from '../../db/schema';
import { AuditService } from '../audit/audit.service';
import { proRataCreditMinor, refundableCreditMinor, unusedWindow } from '../billing/charge-math';
import { DuesService } from '../billing/dues.service';
import { InvoicesService } from '../billing/invoices.service';
import { ConfigService } from '../config/config.service';
import { PaymentsCoreService } from '../payments/payments-core.service';
import { priceBooking, type PriceResult } from '../pricing/engine';
import { applyReward } from '../benefits/loyalty-engine';
import type { IncludedAllocation } from '../benefits/rule-engine';
import { IncludedUsageService, serializeAllocation } from '../memberships/included-usage.service';
import { MembershipEvalService, type ResourceContext } from '../memberships/membership-eval.service';
import { BookingContextService, type Reader } from './booking-context.service';
import { BookingsService } from './bookings.service';
import { moneyOut } from './money';
import { peakUsage } from './stock';

type BookingRow = typeof bookings.$inferSelect;
type SessionRow = typeof sessions.$inferSelect;
type ChargeRow = typeof bookingCharges.$inferSelect;

/** How far ahead an extension may look for free time. */
const HORIZON_MINUTES = 720;
const CLOCK_SKEW_MS = 60_000;
/** An extension is at least 30 minutes and always a whole number of 30 minute steps (a tariff prices half hours; a shorter extension cannot be priced). */
export const EXTENSION_STEP_MINUTES = 30;

export const extendBody = z.strictObject({ minutes: z.number().int().min(1).max(HORIZON_MINUTES), expectedVersion: z.number().int().min(1), reason: optionalReason });
export const extendPreviewBody = z.strictObject({ minutes: z.number().int().min(1).max(HORIZON_MINUTES).optional() });
export const endPreviewBody = z.strictObject({ actualEndAt: z.iso.datetime() });
export const SETTLEMENTS = ['keep_full', 'credit_unused', 'refund_unused'] as const;
export type Settlement = (typeof SETTLEMENTS)[number];

interface ExtensionQuote {
  price: PriceResult;
  tariffVersionId: string | null;
  /** Tariff price of the extra time, the amount after the membership discount and included minutes (what is charged), and the discount alone. */
  listMinor: number;
  totalMinor: number;
  discountMinor: number;
  lines: { kind: string; amountMinor: number; listMinor: number }[];
  includedMinutes: number;
  allocations: IncludedAllocation[];
  benefits: { membershipVersionIds: string[]; benefitVersionIds: string[]; mode: string; includedAllocations: unknown[]; trace: unknown };
}

interface ExtensionPlan {
  currentEnd: Date;
  stepMinutes: number;
  minMinutes: number;
  maxMinutes: number;
  /** Which constraint set maxMinutes (station, checkout_hold, accessory, opening_hours, duration_rule, horizon). */
  limitedBy: string;
  freeUntil: Date | null;
  allowedMinutes: number[];
  priceFor: (minutes: number) => { price: PriceResult; tariffVersionId: string | null } | { error: AppException };
  /** What the quote engine needs to know about the booking's resource when it evaluates membership benefits for the extra time. */
  resource: { stationId: string; stationTypeId: string; gameId: string | null; accessoryId: string | null };
  limits: { station: number; hold: number; accessory: number; hours: number; rule: number };
  rules: { maxDurationMinutes?: number; allowedDurationsMinutes?: number[] };
  game: { id: string; name: string } | null;
}

@Injectable()
export class SessionChargesService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly ctx: BookingContextService,
    private readonly config: ConfigService,
    private readonly clock: ClockService,
    private readonly audit: AuditService,
    private readonly invoices: InvoicesService,
    private readonly dues: DuesService,
    private readonly bookingsSvc: BookingsService,
    private readonly paymentsCore: PaymentsCoreService,
    private readonly memberships: MembershipEvalService,
    private readonly included: IncludedUsageService,
  ) {}

  // ------------------------------------------------------------ extend: the plan (shared by preview and commit)

  /**
   * What an extension of a live session can be: how many minutes are free after the current end (every station of a bundle, other customers'
   * checkout holds, accessory stock, opening hours, the venue's maximum duration), the steps that can be priced, and a price function.
   * Reads only; the commit calls it again under the resource locks.
   *
   * Pricing: the extra minutes are priced like a booking of that length starting at the current end, at the tariff in force NOW, with the booking's
   * station or bundle, game, accessories and players. The original quote lines keep their own provenance. Membership benefits (discounts and
   * included minutes or sessions) are applied to the extra time by quoteExtension, with the same rule engine a quote uses.
   * An extension is at least 30 minutes, in steps of 30 (EXTENSION_STEP_MINUTES), whatever the slot interval is.
   */
  async planExtension(r: Reader, venue: VenueScope, b: BookingRow): Promise<ExtensionPlan> {
    const now = this.clock.now();
    const rules = await this.config.effectiveRules(venue.id, now, r);
    const rb = rules.booking_rules;
    const step = rb.slotIntervalMinutes;
    const res = await this.ctx.loadResources(r, venue.id, { stationId: b.stationId, bundleId: b.bundleId, gameId: b.gameId, accessoryIds: b.accessoryIds as string[] });
    const currentEnd = b.scheduledEndAt;
    const t0 = currentEnd.getTime();
    const horizonEnd = new Date(t0 + HORIZON_MINUTES * 60_000);
    const memberIds = res.members.map((m) => m.id);
    const floorSteps = (ms: number) => Math.max(0, Math.floor(ms / 60_000 / step) * step);

    // Stations: the next other allocation or maintenance on any member after the current end.
    let nextBusy = Number.POSITIVE_INFINITY;
    for (const sid of memberIds) {
      for (const x of await this.ctx.stationBusy(r, sid, currentEnd, horizonEnd, b.id)) nextBusy = Math.min(nextBusy, Math.max(x.startAt.getTime(), t0));
    }
    // Other customers' checkout holds (the booking's own customer is exempt, like everywhere else).
    let nextHold = Number.POSITIVE_INFINITY;
    for (const h of await this.ctx.checkoutHolds(r, venue.id, memberIds, currentEnd, horizonEnd, b.customerId)) nextHold = Math.min(nextHold, Math.max(h.startAt.getTime(), t0));
    const stationMax = Number.isFinite(nextBusy) ? floorSteps(nextBusy - t0) : HORIZON_MINUTES;
    const holdMax = Number.isFinite(nextHold) ? floorSteps(nextHold - t0) : HORIZON_MINUTES;

    // Accessories: peak concurrent use over the extension window must leave one unit for this booking.
    let accessoryMax = HORIZON_MINUTES;
    for (const a of res.accessories) {
      const allocs = await this.ctx.accessoryAllocs(r, a.id, currentEnd, horizonEnd, b.id);
      let k = 0;
      while ((k + 1) * step <= HORIZON_MINUTES && peakUsage(allocs, currentEnd, new Date(t0 + (k + 1) * step * 60_000)) + 1 <= a.totalQty) k++;
      accessoryMax = Math.min(accessoryMax, k * step);
    }

    // Opening hours: the extension window must lie inside them.
    const sched = await this.config.effectiveSchedule(venue.id, now, r);
    let hoursMax = HORIZON_MINUTES;
    if (sched) {
      let k = 0;
      while ((k + 1) * step <= HORIZON_MINUTES && withinOpeningHours(sched.schedule, venue.timezone, currentEnd, new Date(t0 + (k + 1) * step * 60_000))) k++;
      hoursMax = k * step;
    }

    // Duration rule: only the venue's maximum applies to the total. The list of bookable packages (allowedDurationsMinutes) is for NEW bookings;
    // staff extending a running session in slot-sized steps is not held to it.
    const ruleMax = rb.maxDurationMinutes !== undefined ? floorSteps((rb.maxDurationMinutes - b.reservedMinutes) * 60_000) : HORIZON_MINUTES;

    const limits = { station: stationMax, hold: holdMax, accessory: accessoryMax, hours: hoursMax, rule: ruleMax };
    const ordered = ([['station', stationMax], ['checkout_hold', holdMax], ['accessory', accessoryMax], ['opening_hours', hoursMax], ['duration_rule', ruleMax], ['horizon', HORIZON_MINUTES]] as const).slice().sort((x, y) => x[1] - y[1]);
    const maxMinutes = Math.floor(ordered[0]![1] / EXTENSION_STEP_MINUTES) * EXTENSION_STEP_MINUTES;
    const limitedBy = ordered[0]![0];
    const freeUntil = Number.isFinite(Math.min(nextBusy, nextHold)) ? new Date(Math.min(nextBusy, nextHold)) : null;

    // Session already past its booked end: the extension has to reach at least the present moment.
    const overrunMs = now.getTime() - t0;
    const minMinutes = overrunMs > 0 ? Math.max(EXTENSION_STEP_MINUTES, Math.ceil(overrunMs / 60_000 / EXTENSION_STEP_MINUTES) * EXTENSION_STEP_MINUTES) : EXTENSION_STEP_MINUTES;

    const tariff = await this.config.effectiveTariff(venue.id, now, r);
    const priceFor = (minutes: number) => {
      try {
        const price = priceBooking({
          stationId: res.station.id, stationTypeId: res.station.typeId, gameId: res.game?.id, gameMode: res.game?.pricingMode,
          bundle: res.bundle ? { id: res.bundle.id, ratePerHourMinor: Number(res.bundle.ratePerHourMinor), halfHourPriceMinor: res.bundle.halfHourPriceMinor === null ? null : Number(res.bundle.halfHourPriceMinor) } : null,
          accessories: res.accessories.map((a) => ({ id: a.id, mode: a.pricingMode })), players: b.players, durationMinutes: minutes, tariff: tariff?.lines ?? [],
        });
        return { price, tariffVersionId: tariff?.id ?? null };
      } catch (e) {
        if (e instanceof AppException) return { error: e };
        throw e;
      }
    };
    const allowedMinutes: number[] = [];
    for (let m = minMinutes; m <= maxMinutes; m += EXTENSION_STEP_MINUTES) if (!('error' in priceFor(m))) allowedMinutes.push(m);
    return { currentEnd, stepMinutes: EXTENSION_STEP_MINUTES, resource: { stationId: res.station.id, stationTypeId: res.station.typeId, gameId: b.gameId, accessoryId: b.accessoryId }, minMinutes, maxMinutes, limitedBy, freeUntil, allowedMinutes, priceFor, limits, rules: { ...(rb.maxDurationMinutes !== undefined ? { maxDurationMinutes: rb.maxDurationMinutes } : {}) }, game: res.game ? { id: res.game.id, name: res.game.name } : null };
  }

  /**
   * The price of `minutes` more, with the membership benefits of the customer applied exactly like a quote applies them: the tariff price of the
   * extra time is the list price, then the benefit rules (discounts, stacking) of the memberships that cover the extension window, then included
   * membership minutes or sessions (a session allowance that covers the booking covers its extension). Loyalty reward minutes are chosen by the
   * customer at booking time and are not part of an extension. Reads only; commit() writes the reservation of the included allocations.
   */
  async quoteExtension(r: Reader, venue: VenueScope, b: BookingRow, plan: ExtensionPlan, minutes: number): Promise<ExtensionQuote | { error: AppException }> {
    const base = plan.priceFor(minutes);
    if ('error' in base) return base;
    const rc: ResourceContext = { ...plan.resource, players: b.players, startAt: plan.currentEnd, durationMinutes: minutes };
    const lines = base.price.lines.map((l, i) => ({ lineNo: i + 1, kind: l.kind, amountMinor: l.amountMinor }));
    const ev = await this.memberships.evaluateForExtension(r, venue, b.customerId, rc, lines);
    const inc = await this.included.planExtension(r, venue.id, b.id, ev.covering, ev.ctx, minutes);
    const payable = ev.chosen.result.lines.map((l) => ({ lineNo: l.lineNo, payableMinor: l.payableMinor }));
    const rewarded = applyReward(payable, minutes, inc.coveredMinutes);
    const totalMinor = rewarded.reduce((s, l) => s + l.payableMinor, 0);
    const listMinor = base.price.totalMinor;
    return {
      price: base.price, tariffVersionId: base.tariffVersionId, listMinor, totalMinor, discountMinor: listMinor - ev.chosen.result.totalPayableMinor,
      lines: base.price.lines.map((l, i) => ({ kind: l.kind, amountMinor: rewarded[i]!.payableMinor, listMinor: l.amountMinor })),
      includedMinutes: inc.coveredMinutes, allocations: inc.allocations,
      benefits: { membershipVersionIds: ev.coveringVersionIds.slice().sort(), benefitVersionIds: ev.chosen.selectedVersionIds, mode: ev.chosen.mode, includedAllocations: inc.allocations.map(serializeAllocation), trace: ev.chosen.result.trace },
    };
  }

  /** The first reason `minutes` cannot be extended, or null when it can. */
  private problemFor(plan: ExtensionPlan, minutes: number): AppException | null {
    const step = plan.stepMinutes;
    if (minutes < EXTENSION_STEP_MINUTES) {
      return new AppException('INVALID_INPUT', `An extension is at least ${EXTENSION_STEP_MINUTES} minutes${plan.allowedMinutes.length ? ` (${plan.allowedMinutes.slice(0, 8).join(', ')} minutes are available now)` : ''}`, { fieldErrors: [{ path: 'minutes', message: `at least ${EXTENSION_STEP_MINUTES}`, code: 'too_small' }], details: { stepMinutes: step, minMinutes: Math.max(plan.minMinutes, EXTENSION_STEP_MINUTES), allowedMinutes: plan.allowedMinutes } });
    }
    if (minutes % step !== 0) {
      return new AppException('INVALID_INPUT', `Extend in steps of ${step} minutes${plan.allowedMinutes.length ? ` (${plan.allowedMinutes.slice(0, 8).join(', ')} minutes are available now)` : ''}`, { fieldErrors: [{ path: 'minutes', message: `must be a multiple of ${step}`, code: 'invalid_step' }], details: { stepMinutes: step, allowedMinutes: plan.allowedMinutes } });
    }
    if (minutes < plan.minMinutes) {
      return new AppException('INVALID_INPUT', `The session is already past its end: extend by at least ${plan.minMinutes} minutes to cover the time played`, { fieldErrors: [{ path: 'minutes', message: `at least ${plan.minMinutes}`, code: 'too_small' }], details: { minMinutes: plan.minMinutes, allowedMinutes: plan.allowedMinutes } });
    }
    const freeUntil = plan.freeUntil?.toISOString() ?? null;
    if (minutes > plan.limits.station || minutes > plan.limits.hold) {
      const hold = minutes <= plan.limits.station && minutes > plan.limits.hold;
      return new AppException('STATION_CONFLICT', hold ? 'Another customer is checking out this slot right now, so the session cannot be extended that far' : 'The station is booked or under maintenance right after this session, so it cannot be extended that far', { details: { freeUntil, maxMinutes: plan.maxMinutes, requestedMinutes: minutes, reason: hold ? 'checkout_hold' : 'station_busy' } });
    }
    if (minutes > plan.limits.accessory) return new AppException('ACCESSORY_STOCK_EXHAUSTED', 'The accessory of this booking is reserved by someone else after the current end', { details: { maxMinutes: plan.maxMinutes, requestedMinutes: minutes } });
    if (minutes > plan.limits.hours) return new AppException('OUTSIDE_WORKING_HOURS', 'The extension would run past the venue opening hours', { details: { maxMinutes: plan.maxMinutes, requestedMinutes: minutes } });
    if (minutes > plan.limits.rule) return new AppException('INVALID_DURATION', `The total duration cannot go past the venue maximum${plan.rules.maxDurationMinutes ? ` of ${plan.rules.maxDurationMinutes} minutes` : ''}`, { details: { maxMinutes: plan.maxMinutes, requestedMinutes: minutes, ...plan.rules } });
    if (minutes > HORIZON_MINUTES) return new AppException('INVALID_INPUT', `At most ${HORIZON_MINUTES} minutes at a time`, { fieldErrors: [{ path: 'minutes', message: 'too large', code: 'too_large' }] });
    return null;
  }

  private async liveSession(r: Reader, venue: VenueScope, sessionId: string): Promise<{ s: SessionRow; b: BookingRow }> {
    const [s] = await r.select().from(sessions).where(and(eq(sessions.venueId, venue.id), eq(sessions.id, sessionId))).limit(1);
    if (!s) throw new AppException('NOT_FOUND', 'Session not found');
    const [b] = await r.select().from(bookings).where(and(eq(bookings.venueId, venue.id), eq(bookings.id, s.bookingId))).limit(1);
    if (!b) throw new AppException('NOT_FOUND', 'Booking not found');
    return { s, b };
  }

  // ------------------------------------------------------------ extend: preview

  /** Price and availability of extending a running session; changes nothing. `minutes` omitted: only the limits. */
  async previewExtension(venue: VenueScope, sessionId: string, raw: unknown) {
    const body = parseInput(extendPreviewBody, raw ?? {});
    const { s, b } = await this.liveSession(this.db, venue, sessionId);
    if (s.state !== 'live' || b.state !== 'live') throw new AppException('INVALID_TRANSITION', 'Only a running session can be extended');
    const plan = await this.planExtension(this.db, venue, b);
    let price: { amountMinor: string; currency: string } | null = null;
    let lines: { kind: string; amount: { amountMinor: string; currency: string } }[] = [];
    let conflict: { code: string; message: string; details?: unknown } | null = null;
    let newEndAt: string | null = null;
    let benefits: { listPrice: { amountMinor: string; currency: string }; membershipDiscount: { amountMinor: string; currency: string }; includedMinutes: number } | null = null;
    if (body.minutes !== undefined) {
      const problem = this.problemFor(plan, body.minutes);
      const priced = problem ? null : await this.quoteExtension(this.db, venue, b, plan, body.minutes);
      const err = problem ?? (priced && 'error' in priced ? this.unpriceable(plan, body.minutes, priced.error) : null);
      if (err) conflict = { code: err.code, message: err.message, details: err.extra.details };
      else if (priced && !('error' in priced)) {
        price = moneyOut(priced.totalMinor, venue.currency);
        lines = priced.lines.map((l) => ({ kind: l.kind, amount: moneyOut(l.amountMinor, venue.currency) }));
        benefits = { listPrice: moneyOut(priced.listMinor, venue.currency), membershipDiscount: moneyOut(priced.discountMinor, venue.currency), includedMinutes: priced.includedMinutes };
        newEndAt = new Date(plan.currentEnd.getTime() + body.minutes * 60_000).toISOString();
      }
    }
    return {
      sessionId: s.id, bookingId: b.id, currentEndAt: plan.currentEnd.toISOString(), newEndAt, minutes: body.minutes ?? null, stepMinutes: plan.stepMinutes, minMinutes: plan.minMinutes, maxMinutes: plan.maxMinutes, limitedBy: plan.limitedBy,
      allowedMinutes: plan.allowedMinutes, freeUntil: plan.freeUntil?.toISOString() ?? null, price, lines, benefits, available: body.minutes !== undefined && conflict === null, conflict,
    };
  }

  private unpriceable(plan: ExtensionPlan, minutes: number, e: AppException): AppException {
    return new AppException('INVALID_INPUT', `${minutes} minutes cannot be priced from the current tariff. ${plan.allowedMinutes.length ? `Choose one of ${plan.allowedMinutes.slice(0, 8).join(', ')} minutes` : 'No extension length is priced right now'}`, { fieldErrors: [{ path: 'minutes', message: e.message, code: 'not_priced' }], details: { allowedMinutes: plan.allowedMinutes, stepMinutes: plan.stepMinutes } });
  }

  // ------------------------------------------------------------ extend: commit

  async extend(tx: Tx, venue: VenueScope, actor: string, sessionId: string, idemKey: string, raw: unknown) {
    const body = parseInput(extendBody, raw);
    const [s] = await tx.select().from(sessions).where(and(eq(sessions.venueId, venue.id), eq(sessions.id, sessionId))).limit(1).for('update');
    if (!s) throw new AppException('NOT_FOUND', 'Session not found');
    const b0 = await this.bookingsSvc.lockBooking(tx, venue.id, s.bookingId);
    const key = `extend:${s.id}:${idemKey}`;
    // A replay of the same request (same key) answers with what was done; it never charges twice.
    const [prev] = await tx.select().from(bookingCharges).where(and(eq(bookingCharges.venueId, venue.id), eq(bookingCharges.idempotencyKey, key))).limit(1);
    if (prev) return this.extensionOut(tx, venue, b0, prev, true);
    if (s.state !== 'live' || b0.state !== 'live') throw new AppException('INVALID_TRANSITION', 'Only a running session can be extended');
    assertVersion(Number(s.version), body.expectedVersion, 'session');
    const now = this.clock.now();

    // Locks in the one global order (accessories, then stations by id), then everything is judged under them.
    const res = await this.ctx.loadResources(tx, venue.id, { stationId: b0.stationId, bundleId: b0.bundleId, gameId: b0.gameId, accessoryIds: b0.accessoryIds as string[] });
    await this.ctx.lockResources(tx, venue.id, res.members.map((m) => m.id), res.accessories.map((a) => a.id));
    const plan = await this.planExtension(tx, venue, b0);
    const problem = this.problemFor(plan, body.minutes);
    if (problem) throw problem;
    const priced = await this.quoteExtension(tx, venue, b0, plan, body.minutes);
    if ('error' in priced) throw this.unpriceable(plan, body.minutes, priced.error);

    const oldEnd = b0.scheduledEndAt;
    const newEnd = new Date(oldEnd.getTime() + body.minutes * 60_000);
    await this.ctx.releaseAllocations(tx, b0.id);
    await this.ctx.allocate(tx, venue.id, b0.id, b0.stationId, b0.accessoryId, b0.scheduledStartAt, newEnd);
    const amount = priced.totalMinor; // net of the membership benefits; billed = quote total + SUM(charges) stays the one rule
    const [charge] = await tx.insert(bookingCharges).values({
      orgId: venue.orgId, venueId: venue.id, bookingId: b0.id, kind: 'extension', minutes: body.minutes, amountMinor: amount, currency: venue.currency, reason: body.reason ?? null, createdBy: actor, idempotencyKey: key,
      provenance: { tariffVersionId: priced.tariffVersionId, lines: priced.price.lines, game: plan.game, bundleId: b0.bundleId, players: b0.players, window: { from: oldEnd.toISOString(), to: newEnd.toISOString() },
        benefits: { listMinor: priced.listMinor, discountMinor: priced.discountMinor, includedMinutes: priced.includedMinutes, netMinor: amount, ...priced.benefits } },
    }).returning();
    // Included membership minutes or sessions that cover the extra time join the booking's reservation; it is consumed once, when the session completes.
    await this.included.extendReservation(tx, venue.id, b0, priced.allocations);
    const [ub] = await tx.update(bookings).set({ scheduledEndAt: newEnd, reservedMinutes: b0.reservedMinutes + body.minutes, version: sql`${bookings.version} + 1`, updatedAt: now }).where(eq(bookings.id, b0.id)).returning();
    await tx.update(sessions).set({ version: sql`${sessions.version} + 1`, updatedAt: now }).where(eq(sessions.id, s.id));
    await this.invoices.issueChargeDocument(tx, venue, actor, charge!);
    await this.dues.syncAttention(tx, venue.id, b0.id, actor);
    await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'booking.session_extended', entityType: 'booking', entityId: b0.id, reason: body.reason ?? null,
      before: { endAt: oldEnd, reservedMinutes: b0.reservedMinutes }, after: { endAt: newEnd, reservedMinutes: ub!.reservedMinutes, minutes: body.minutes, amountMinor: amount, chargeId: charge!.id, sessionId: s.id } }, tx);
    return this.extensionOut(tx, venue, ub!, charge!, false);
  }

  private async extensionOut(tx: Tx, venue: VenueScope, b: BookingRow, charge: ChargeRow, replayed: boolean) {
    const booking = await this.bookingsSvc.serialize(tx, venue, b);
    const [doc] = await tx.select({ id: invoices.id, number: invoices.number }).from(invoices).where(and(eq(invoices.venueId, venue.id), eq(invoices.chargeId, charge.id))).limit(1);
    return {
      booking, session: booking.session, replayed,
      charge: { id: charge.id, kind: charge.kind, minutes: charge.minutes, amount: moneyOut(Number(charge.amountMinor), venue.currency), newEndAt: b.scheduledEndAt.toISOString(), documentId: doc?.id ?? null, documentNumber: doc?.number ?? null },
    };
  }

  // ------------------------------------------------------------ end early (settlement)

  /**
   * What ending a session at `end` is worth, for each settlement option. The credit is the proportional share of what was billed for the booked
   * time (quote total, already net of reward and included minutes, plus extensions) that belongs to the minutes left in the booked window.
   */
  async endPlan(r: Reader & Pick<Database, 'execute'>, venue: VenueScope, b: BookingRow, end: Date) {
    const bal = await this.dues.balanceOf(r, venue.id, b.id);
    const { unusedMinutes, playedMinutes } = unusedWindow(b.scheduledEndAt.getTime(), end.getTime(), b.reservedMinutes);
    const creditMinor = proRataCreditMinor(bal.billedMinor, b.reservedMinutes, unusedMinutes);
    const keptMinor = Math.max(0, bal.capturedMinor - bal.refundedMinor);
    const refundMinor = refundableCreditMinor(creditMinor, bal.billedMinor, keptMinor);
    return { reservedMinutes: b.reservedMinutes, playedMinutes, unusedMinutes, billedMinor: bal.billedMinor, keptMinor, creditMinor, refundMinor };
  }

  async previewEnd(venue: VenueScope, sessionId: string, raw: unknown) {
    const body = parseInput(endPreviewBody, raw);
    const { s, b } = await this.liveSession(this.db, venue, sessionId);
    if (s.state !== 'live') throw new AppException('INVALID_TRANSITION', 'Only a running session can be ended');
    const end = new Date(body.actualEndAt);
    if (end.getTime() > this.clock.now().getTime() + CLOCK_SKEW_MS) throw new AppException('INVALID_INTERVAL', 'actualEndAt cannot be in the future');
    if (s.actualStartAt && end < s.actualStartAt) throw new AppException('INVALID_INTERVAL', 'actualEndAt cannot be before the session start');
    const p = await this.endPlan(this.db, venue, b, end);
    const cur = (n: number) => moneyOut(n, venue.currency);
    return {
      sessionId: s.id, bookingId: b.id, actualEndAt: end.toISOString(), reservedMinutes: p.reservedMinutes, playedMinutes: p.playedMinutes, unusedMinutes: p.unusedMinutes, billed: cur(p.billedMinor), paid: cur(p.keptMinor),
      options: [
        { settlement: 'keep_full' as const, credit: cur(0), refund: cur(0), billedAfter: cur(p.billedMinor) },
        { settlement: 'credit_unused' as const, credit: cur(p.creditMinor), refund: cur(0), billedAfter: cur(p.billedMinor - p.creditMinor) },
        { settlement: 'refund_unused' as const, credit: cur(p.creditMinor), refund: cur(p.refundMinor), billedAfter: cur(p.billedMinor - p.creditMinor) },
      ],
    };
  }

  /**
   * Called by completeSession inside its transaction (booking row locked, session being completed). `keep_full` never gets here. Writes the
   * negative charge, its credit note, and for `refund_unused` the refund through the normal refund path (the controller sends gateway refunds after the commit).
   */
  async settleEarlyEnd(tx: Tx, venue: VenueScope, actor: string, b: BookingRow, s: SessionRow, end: Date, settlement: Exclude<Settlement, 'keep_full'>, reason: string | null) {
    const p = await this.endPlan(tx, venue, b, end);
    const out = { settlement, ...p, chargeId: null as string | null, documentId: null as string | null, documentNumber: null as string | null, refundIds: [] as string[], refundedMinor: 0 };
    if (p.creditMinor <= 0) return out;
    const [charge] = await tx.insert(bookingCharges).values({
      orgId: venue.orgId, venueId: venue.id, bookingId: b.id, kind: 'early_end_credit', minutes: -p.unusedMinutes, amountMinor: -p.creditMinor, currency: venue.currency, reason, createdBy: actor, idempotencyKey: `end:${s.id}`,
      provenance: { method: 'pro_rata_of_billed_time', billedMinor: p.billedMinor, reservedMinutes: p.reservedMinutes, playedMinutes: p.playedMinutes, unusedMinutes: p.unusedMinutes, rounding: 'floor', actualEndAt: end.toISOString(), scheduledEndAt: b.scheduledEndAt.toISOString(), settlement },
    }).returning();
    const doc = await this.invoices.issueChargeDocument(tx, venue, actor, charge!);
    out.chargeId = charge!.id;
    out.documentId = doc?.id ?? null;
    out.documentNumber = doc?.number ?? null;
    if (settlement === 'refund_unused' && p.refundMinor > 0) {
      const rows = await this.paymentsCore.refundBooking(tx, venue, actor, b.id, p.refundMinor, reason ?? 'Session ended early: unused time refunded', { source: 'early_end', chargeId: charge!.id, unusedMinutes: p.unusedMinutes }, `early_end:${s.id}`);
      out.refundIds = rows.map((x) => x.id);
      out.refundedMinor = rows.reduce((n, x) => n + Number(x.amountMinor), 0);
    }
    await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'booking.session_ended_early', entityType: 'booking', entityId: b.id, reason,
      after: { sessionId: s.id, settlement, unusedMinutes: p.unusedMinutes, playedMinutes: p.playedMinutes, creditMinor: p.creditMinor, refundMinor: out.refundedMinor, chargeId: charge!.id } }, tx);
    return out;
  }

  /** The settlement a completed session was closed with, for replays. */
  async settlementOf(tx: Tx, venue: VenueScope, sessionId: string, currency: string) {
    const [c] = await tx.select().from(bookingCharges).where(and(eq(bookingCharges.venueId, venue.id), eq(bookingCharges.idempotencyKey, `end:${sessionId}`))).limit(1);
    if (!c) return null;
    return { settlement: (c.provenance as { settlement?: string }).settlement ?? 'credit_unused', unusedMinutes: -c.minutes, playedMinutes: null as number | null, credit: moneyOut(-Number(c.amountMinor), currency), refund: moneyOut(0, currency), chargeId: c.id, documentId: null as string | null, documentNumber: null as string | null, refundIds: [] as string[] };
  }
}
