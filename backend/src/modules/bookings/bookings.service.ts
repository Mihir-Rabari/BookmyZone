import { randomBytes, randomInt } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gt, inArray, isNull, lt, lte, ne, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { VenueScope } from '../../common/auth/principal';
import { ClockService } from '../../common/clock';
import { pgCode, pgConstraint, type Tx } from '../../common/db/tx';
import { AppException } from '../../common/errors/app-exception';
import { decodeCursor, encodeCursor, parseLimit } from '../../common/pagination';
import { assertVersion } from '../../common/version';
import { parseInput, optionalReason } from '../../common/zod-body';
import { DB, type Database } from '../../db/db.module';
import {
  attentionCases, auditEvents, bookingAdjustments, bookingCharges, bookingHolds, bookingShifts, bookings, cancellationPreviews, checkoutHolds, customers, payments, quoteLines, quotes, refunds, sessions, stations,
} from '../../db/schema';
import { AuditService } from '../audit/audit.service';
import { ConfigService } from '../config/config.service';
import { APP_CONFIG, type AppConfig } from '../../config/configuration';
import { assertPaymentMethodEnabled } from '../payments/payment-methods';
import { BookingContextService, type Reader } from './booking-context.service';
import { computeCancellation } from './cancellation';
import { LoyaltyLedgerService } from '../loyalty/loyalty-ledger.service';
import { IncludedUsageService, parseAllocation, type SerializedAllocation } from '../memberships/included-usage.service';
import { MembershipEvalService, type ResourceContext } from '../memberships/membership-eval.service';
import { DuesService } from '../billing/dues.service';
import { outstandingMinor } from '../billing/invoice-math';
import { InvoicesService } from '../billing/invoices.service';
import { cancelRefundBlock, PaymentsCoreService } from '../payments/payments-core.service';
import { gameChoiceOf } from './game-choice';
import { moneyOut } from './money';
import { moneyFactsFor, paymentConfirmedOf, paymentStatusOf, ZERO_FACTS, type MoneyFacts } from './payment-status';

type BookingRow = typeof bookings.$inferSelect;
/** Upper bound on checkout holds listed at once; every one lapses within the hold window. */
const CHECKOUT_HOLDS_MAX = 100;

export const confirmPaymentBody = z.strictObject({
  expectedVersion: z.number().int().min(1),
  /** Bank reference of the UPI transfer. Mandatory; stored upper case. */
  utr: z.string().trim().regex(/^[A-Za-z0-9]{6,30}$/, 'UTR must be 6 to 30 letters or digits').optional(),
  note: z.string().trim().max(500).optional(),
  /** upi (default): the UTR is mandatory. cash: staff approve a customer's pay-at-venue booking; amountPaidMinor is what was collected now (default 0, the rest is due). */
  method: z.enum(['upi', 'cash']).default('upi'),
  amountPaidMinor: z.string().regex(/^\d{1,15}$/).optional(),
});

export const createBookingBody = z.strictObject({
  quoteId: z.uuid(),
  paymentMethod: z.enum(['cash', 'upi', 'razorpay']),
  expectedQuoteTotal: z.strictObject({ amountMinor: z.string().regex(/^\d+$/), currency: z.string().regex(/^[A-Z]{3}$/) }),
  walkIn: z.boolean().optional(),
  /** Cash only: amount taken at the desk now (0..total). Omitted means the full total. The rest becomes a due (U-9). */
  amountPaidMinor: z.string().regex(/^\d{1,15}$/).optional(),
  /** Desk bookings only, UPI: the bank reference staff read off the transfer. The payment is then confirmed at create (no payment_confirmation case). */
  utr: z.string().trim().regex(/^[A-Za-z0-9]{6,30}$/, 'UTR must be 6 to 30 letters or digits').optional(),
  note: z.string().trim().max(500).optional(),
});

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export function newReference(): string {
  const bytes = randomBytes(8);
  return 'BMZ-' + [...bytes].map((b) => CROCKFORD[b % 32]).join('');
}

/** States in which the audit trail of how the customer asked to pay is still worth reading. */
const PAYMENT_TRAIL_STATES: string[] = ['confirmed', 'live', 'completed', 'released_attention', 'no_show'];

/** `dueMinor` is the unpaid balance of the booking; only a booking with money owed offers `collect_payment`. */
export function permittedActions(b: Pick<BookingRow, 'state' | 'shiftCount'> & { scheduledEndAt?: Date }, maxShifts = 1, dueMinor = 0, nowMs?: number): string[] {
  switch (b.state) {
    case 'pending_payment': return ['confirm_payment', 'release_hold', 'cancel'];
    case 'confirmed': return ['check_in', 'adjust_arrival', ...(b.shiftCount < maxShifts ? ['shift'] : []), 'cancel', 'no_show'];
    case 'released_attention': return ['check_in_recovery', 'adjust_arrival', ...(b.shiftCount < maxShifts ? ['shift'] : []), 'cancel', 'no_show'];
    // extend_session and change_game: any running session (also one past its end). end_early: only while time is left in the booked window, since that is what an early end settles.
    case 'live': return ['complete_session', ...(b.scheduledEndAt && nowMs !== undefined && b.scheduledEndAt.getTime() > nowMs ? ['end_early'] : []), 'extend_session', 'change_game', 'add_bar_order', ...(dueMinor > 0 ? ['collect_payment'] : [])];
    default: return [];
  }
}

@Injectable()
export class BookingsService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly ctx: BookingContextService,
    private readonly config: ConfigService,
    private readonly clock: ClockService,
    private readonly audit: AuditService,
    private readonly memberships: MembershipEvalService,
    private readonly loyalty: LoyaltyLedgerService,
    private readonly included: IncludedUsageService,
    private readonly paymentsCore: PaymentsCoreService,
    private readonly invoices: InvoicesService,
    private readonly dues: DuesService,
    @Inject(APP_CONFIG) private readonly appConfig: AppConfig,
  ) {}

  // ------------------------------------------------------------ serialization

  async serialize(r: Reader, venue: VenueScope, b: BookingRow, facts?: MoneyFacts) {
    const mf = facts ?? (await moneyFactsFor(r, venue.id, [b.id])).get(b.id) ?? ZERO_FACTS;
    const [q] = await r.select({ totalMinor: quotes.totalMinor, currency: quotes.currency, snapshot: quotes.resourceSnapshot }).from(quotes).where(eq(quotes.id, b.quoteId)).limit(1);
    const [s] = await r.select().from(sessions).where(eq(sessions.bookingId, b.id)).limit(1);
    const [chg] = await r.select({ n: sql<string>`coalesce(sum(${bookingCharges.amountMinor}), 0)::text` }).from(bookingCharges).where(and(eq(bookingCharges.venueId, venue.id), eq(bookingCharges.bookingId, b.id)));
    const charged = Number(chg?.n ?? 0);
    const [h] = await r.select().from(bookingHolds).where(and(eq(bookingHolds.bookingId, b.id))).orderBy(desc(bookingHolds.createdAt)).limit(1);
    const rewardMinutes = await this.loyalty.reservedMinutes(r, venue.id, b.id);
    const includedMinutes = (await this.included.forBooking(r, venue.id, b.id)).includedMinutes;
    const money = await this.capturedAndRefunded(r, venue.id, b.id);
    const [upi] = await r.select({ utr: payments.utr, note: payments.note, method: payments.method }).from(payments).where(and(eq(payments.venueId, venue.id), eq(payments.bookingId, b.id), eq(payments.state, 'captured'), sql`${payments.utr} is not null`)).limit(1);
    let claimedUtr: string | null = null;
    let requestedMethod: string | null = null;
    if (b.state === 'pending_payment' || PAYMENT_TRAIL_STATES.includes(b.state)) {
      const evs = await r.select({ action: auditEvents.action, after: auditEvents.afterRedacted }).from(auditEvents)
        .where(and(eq(auditEvents.venueId, venue.id), eq(auditEvents.entityType, 'booking'), eq(auditEvents.entityId, b.id), inArray(auditEvents.action, ['booking.created', 'booking.customer_utr_submitted']))).orderBy(desc(auditEvents.occurredAt));
      for (const e of evs) {
        const a = (e.after ?? {}) as { utr?: string; paymentMethod?: string };
        if (e.action === 'booking.customer_utr_submitted' && claimedUtr === null && a.utr) claimedUtr = a.utr;
        if (e.action === 'booking.created') requestedMethod = a.paymentMethod ?? null;
      }
    }
    // What was actually taken wins over what was asked for; bookings made at the desk have no "requested" record at all.
    const [taken] = await r.select({ method: payments.method }).from(payments).where(and(eq(payments.venueId, venue.id), eq(payments.bookingId, b.id), eq(payments.state, 'captured'))).orderBy(desc(payments.capturedAt)).limit(1);
    if (taken) requestedMethod = taken.method;
    const shifts = await r.select().from(bookingShifts).where(eq(bookingShifts.bookingId, b.id));
    const maxShifts = (await this.config.effectiveRules(venue.id, this.clock.now(), r)).shift.maxSuccessfulShifts;
    const adjustments = await r.select().from(bookingAdjustments).where(eq(bookingAdjustments.bookingId, b.id)).orderBy(asc(bookingAdjustments.createdAt));
    const liveDueMinor = b.state === 'live' ? outstandingMinor(mf) : 0;
    return {
      id: b.id, reference: b.reference, state: b.state, version: Number(b.version), walkIn: b.walkIn,
      customerId: b.customerId, stationId: b.stationId, bundleId: b.bundleId, gameId: b.gameId,
      // 'other' = the customer chose "Other / switch during session" (no specific game). null with no gameId = no game was chosen (staff booking or legacy).
      gameChoice: (await gameChoiceOf(r, venue.id, b)) ? 'other' as const : null,
      accessoryId: b.accessoryId, accessoryIds: b.accessoryIds as string[], players: b.players,
      original: { startAt: b.originalStartAt.toISOString(), endAt: b.originalEndAt.toISOString() },
      current: { startAt: b.scheduledStartAt.toISOString(), endAt: b.scheduledEndAt.toISOString() },
      reservedMinutes: b.reservedMinutes, quoteId: b.quoteId, total: q ? moneyOut(Number(q.totalMinor), q.currency.trim()) : null,
      // The quote total plus every booking charge (extensions, early-end credit): what the booking costs now. `total` stays the immutable quote.
      billed: q ? moneyOut(Number(q.totalMinor) + charged, q.currency.trim()) : null,
      shiftCount: b.shiftCount, rewardMinutes, includedMinutes, requiresCheckinCode: b.checkinCode !== null,
      payment: { captured: moneyOut(money.captured, venue.currency), refunded: moneyOut(money.refunded, venue.currency), confirmed: paymentConfirmedOf(b.state, mf), status: paymentStatusOf(b.state, mf), utr: upi?.utr ?? null, note: upi?.note ?? null, claimedUtr, method: requestedMethod },
      shifts: shifts.map((x) => ({ id: x.id, oldStartAt: x.oldStartAt.toISOString(), newStartAt: x.newStartAt.toISOString(), reason: x.reason, createdAt: x.createdAt.toISOString() })),
      adjustments: adjustments.map((x) => ({ id: x.id, kind: x.kind, oldStartAt: x.oldStartAt.toISOString(), newStartAt: x.newStartAt.toISOString(), reason: x.reason, createdAt: x.createdAt.toISOString() })),
      session: s ? { id: s.id, state: s.state, version: Number(s.version), actualArrivalAt: s.actualArrivalAt?.toISOString() ?? null, actualStartAt: s.actualStartAt?.toISOString() ?? null, actualEndAt: s.actualEndAt?.toISOString() ?? null, earlyStartMinutes: s.earlyStartMinutes } : null,
      hold: h ? { id: h.id, state: h.state, expiresAt: h.expiresAt.toISOString(), version: Number(h.version) } : null,
      due: b.state === 'live' && liveDueMinor > 0 ? moneyOut(liveDueMinor, venue.currency) : null,
      permittedActions: permittedActions(b, maxShifts, liveDueMinor, this.clock.now().getTime()),
      createdAt: b.createdAt.toISOString(), updatedAt: b.updatedAt.toISOString(),
    };
  }

  async lockBooking(tx: Tx, venueId: string, id: string): Promise<BookingRow> {
    const [b] = await tx.select().from(bookings).where(and(eq(bookings.venueId, venueId), eq(bookings.id, id))).limit(1).for('no key update');
    if (!b) throw new AppException('NOT_FOUND', 'Booking not found');
    return b;
  }

  // ------------------------------------------------------------ holds / expiry

  /** Expires pending-payment holds that are due (lazy and callable from a job). Returns the number expired. */
  async expireDueHolds(tx: Tx, venueId: string | null): Promise<number> {
    const now = this.clock.now();
    const due = await tx
      .select({ id: bookingHolds.id, bookingId: bookingHolds.bookingId })
      .from(bookingHolds)
      .where(and(eq(bookingHolds.state, 'active'), lte(bookingHolds.expiresAt, now), venueId ? eq(bookingHolds.venueId, venueId) : undefined))
      .orderBy(asc(bookingHolds.id))
      .limit(500)
      .for('update', { skipLocked: true });
    for (const h of due) {
      await tx.update(bookingHolds).set({ state: 'expired', version: sql`${bookingHolds.version} + 1`, updatedAt: now }).where(eq(bookingHolds.id, h.id));
      await this.ctx.releaseAllocations(tx, h.bookingId);
      await this.resolveCases(tx, h.bookingId, null, 'hold_expired', 'payment_confirmation');
      const [exp] = await tx.update(bookings).set({ state: 'expired', version: sql`${bookings.version} + 1`, updatedAt: now }).where(and(eq(bookings.id, h.bookingId), eq(bookings.state, 'pending_payment'))).returning({ customerId: bookings.customerId, venueId: bookings.venueId, orgId: bookings.orgId });
      if (exp) {
      await this.loyalty.release(tx, { id: exp.venueId, orgId: exp.orgId, timezone: '', currency: '' }, exp.customerId, h.bookingId, 'hold expired');
      await this.included.release(tx, exp.venueId, h.bookingId);
    }
    }
    return due.length;
  }

  /**
   * Checkout holds: a customer on the checkout screen holds the station and slot of their quote until `expiresAt` (the hold policy, default 7
   * minutes), unless they released it or booked. A quote on its own is not listed. Soonest to expire first; bounded, since each lapses within minutes.
   */
  private async checkoutHoldItems(venue: VenueScope) {
    const now = this.clock.now();
    const rows = await this.db
      .select({ q: quotes, holdExpiresAt: checkoutHolds.expiresAt, customerName: customers.displayName, stationLabel: stations.label })
      .from(checkoutHolds)
      .innerJoin(quotes, and(eq(quotes.venueId, checkoutHolds.venueId), eq(quotes.id, checkoutHolds.quoteId)))
      .innerJoin(customers, and(eq(customers.venueId, quotes.venueId), eq(customers.id, quotes.customerId)))
      .innerJoin(stations, eq(stations.id, quotes.stationId))
      .where(and(eq(checkoutHolds.venueId, venue.id), isNull(checkoutHolds.releasedAt), gt(checkoutHolds.expiresAt, now), sql`not exists (select 1 from bookings bk where bk.quote_id = ${quotes.id})`))
      .orderBy(asc(checkoutHolds.expiresAt), asc(quotes.id))
      .limit(CHECKOUT_HOLDS_MAX);
    return rows.map(({ q, holdExpiresAt, customerName, stationLabel }) => {
      const snap = (q.resourceSnapshot ?? {}) as { bundle?: { name?: string } | null };
      return {
        id: q.id, kind: 'checkout' as const, bookingId: null, bookingReference: null, state: 'active', expiresAt: holdExpiresAt.toISOString(), version: 1,
        quoteId: q.id, customerId: q.customerId, customerName, stationId: q.stationId, stationLabel, bundleName: snap.bundle?.name ?? null,
        startAt: q.startAt.toISOString(), endAt: new Date(q.startAt.getTime() + q.durationMinutes * 60_000).toISOString(), total: moneyOut(Number(q.totalMinor), q.currency.trim()),
      };
    });
  }

  /**
   * Active holds of the venue. `kind` narrows the list: `booking` (the held slot of a pending-payment booking, paginated) or `checkout`
   * (a customer who reached checkout, no booking yet). Without it the first page (no cursor) lists the checkout holds, soonest to expire,
   * followed by the booking holds; later pages continue the booking holds.
   */
  async listHolds(venue: VenueScope, q: { cursor?: string; limit?: unknown; kind?: string }) {
    if (q.kind !== undefined && q.kind !== 'booking' && q.kind !== 'checkout') throw new AppException('INVALID_INPUT', 'kind must be booking or checkout', { fieldErrors: [{ path: 'kind', message: 'must be booking or checkout', code: 'invalid_enum_value' }] });
    if (q.kind === 'checkout') return { items: await this.checkoutHoldItems(venue), nextCursor: null, serverNow: this.clock.now().toISOString() };
    const checkout = !q.kind && !q.cursor ? await this.checkoutHoldItems(venue) : [];
    const booking = await this.bookingHolds(venue, q);
    return { items: [...checkout, ...booking.items], nextCursor: booking.nextCursor, serverNow: this.clock.now().toISOString() };
  }

  private async bookingHolds(venue: VenueScope, q: { cursor?: string; limit?: unknown }) {
    const limit = parseLimit(q.limit);
    const cursor = decodeCursor(q.cursor);
    const now = this.clock.now();
    const rows = await this.db
      .select({ h: bookingHolds, ref: bookings.reference })
      .from(bookingHolds)
      .innerJoin(bookings, eq(bookings.id, bookingHolds.bookingId))
      .where(and(eq(bookingHolds.venueId, venue.id), eq(bookingHolds.state, 'active'), gt(bookingHolds.expiresAt, now),
        cursor ? or(lt(bookingHolds.createdAt, new Date(cursor.t)), and(eq(bookingHolds.createdAt, new Date(cursor.t)), lt(bookingHolds.id, cursor.id))) : undefined))
      .orderBy(desc(bookingHolds.createdAt), desc(bookingHolds.id))
      .limit(limit + 1);
    const items = rows.slice(0, limit);
    const last = items[items.length - 1];
    return {
      items: items.map(({ h, ref }) => ({ id: h.id, kind: 'booking' as const, bookingId: h.bookingId, bookingReference: ref, state: h.state, expiresAt: h.expiresAt.toISOString(), version: Number(h.version) })),
      nextCursor: rows.length > limit && last ? encodeCursor({ t: last.h.createdAt.toISOString(), id: last.h.id }) : null,
    };
  }

  async releaseHold(tx: Tx, venue: VenueScope, actor: string, holdId: string, raw: unknown) {
    const body = parseInput(z.strictObject({ expectedVersion: z.number().int().min(1) }), raw);
    const [h] = await tx.select().from(bookingHolds).where(and(eq(bookingHolds.venueId, venue.id), eq(bookingHolds.id, holdId))).limit(1).for('update');
    if (!h) throw new AppException('NOT_FOUND', 'Hold not found');
    if (h.state === 'released') return this.holdOut(h);
    if (h.state !== 'active') throw new AppException('INVALID_TRANSITION', `Hold is already ${h.state}`);
    assertVersion(Number(h.version), body.expectedVersion, 'hold');
    const now = this.clock.now();
    if (h.expiresAt <= now) throw new AppException('HOLD_EXPIRED', 'The hold has already expired');
    const [u] = await tx.update(bookingHolds).set({ state: 'released', version: sql`${bookingHolds.version} + 1`, updatedAt: now }).where(eq(bookingHolds.id, h.id)).returning();
    await this.ctx.releaseAllocations(tx, h.bookingId);
    await this.resolveCases(tx, h.bookingId, actor, 'hold_released', 'payment_confirmation');
    const [rel] = await tx.update(bookings).set({ state: 'cancelled', version: sql`${bookings.version} + 1`, updatedAt: now }).where(and(eq(bookings.id, h.bookingId), eq(bookings.state, 'pending_payment'))).returning({ customerId: bookings.customerId });
    if (rel) {
      await this.loyalty.release(tx, venue, rel.customerId, h.bookingId, 'hold released');
      await this.included.release(tx, venue.id, h.bookingId);
    }
    await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'booking.hold_released', entityType: 'booking', entityId: h.bookingId }, tx);
    return this.holdOut(u!);
  }

  private holdOut(h: typeof bookingHolds.$inferSelect) {
    return { id: h.id, bookingId: h.bookingId, state: h.state, expiresAt: h.expiresAt.toISOString(), version: Number(h.version) };
  }

  // ------------------------------------------------------------ create

  /** `awaitStaff`: a customer-initiated booking. Cash and UPI both wait (pending_payment, held) until staff confirm them; desk bookings do not. */
  async create(tx: Tx, venue: VenueScope, actor: string, raw: unknown, opts: { awaitStaff?: boolean } = {}) {
    const b = parseInput(createBookingBody, raw);
    assertPaymentMethodEnabled(this.appConfig, b.paymentMethod);
    const now = this.clock.now();
    await this.expireDueHolds(tx, venue.id);

    const [quote] = await tx.select().from(quotes).where(and(eq(quotes.venueId, venue.id), eq(quotes.id, b.quoteId))).limit(1).for('update');
    if (!quote) throw new AppException('NOT_FOUND', 'Quote not found');
    const [liveHold] = await tx.select({ id: checkoutHolds.id }).from(checkoutHolds).where(and(eq(checkoutHolds.venueId, venue.id), eq(checkoutHolds.quoteId, quote.id), isNull(checkoutHolds.releasedAt), gt(checkoutHolds.expiresAt, now))).limit(1);
    if (quote.expiresAt <= now && !liveHold) throw new AppException('INVALID_INPUT', 'The quote has expired; request a new quote', { fieldErrors: [{ path: 'quoteId', message: 'quote expired', code: 'quote_expired' }] });
    if (String(quote.totalMinor) !== b.expectedQuoteTotal.amountMinor || quote.currency.trim() !== b.expectedQuoteTotal.currency) {
      throw new AppException('INVALID_INPUT', 'The quote total changed', { fieldErrors: [{ path: 'expectedQuoteTotal', message: 'does not match the quote', code: 'quote_total_mismatch' }], details: { quoteTotal: moneyOut(Number(quote.totalMinor), quote.currency.trim()) } });
    }
    const [used] = await tx.select({ id: bookings.id }).from(bookings).where(eq(bookings.quoteId, quote.id)).limit(1);
    if (used) throw new AppException('INVALID_TRANSITION', 'This quote was already used for a booking', { details: { bookingId: used.id } });

    if (b.utr && (opts.awaitStaff || b.paymentMethod !== 'upi')) throw new AppException('INVALID_INPUT', 'A UTR at booking time is only for UPI bookings made by staff', { fieldErrors: [{ path: 'utr', message: 'upi desk bookings only', code: 'invalid' }] });
    // A walk-in starts when the desk creates it: a start the form stamped earlier (the wizard stamps it on step 2) is replaced by the server time.
    const startAt = b.walkIn && quote.startAt.getTime() <= now.getTime() ? now : quote.startAt;
    // Whole-interval revalidation at write time (quotes are display + price only).
    const v = await this.ctx.validate(tx, venue, {
      stationId: quote.stationId, bundleId: quote.bundleId, gameId: quote.gameId, gameChoice: (quote.resourceSnapshot as { gameChoice?: string | null }).gameChoice === 'other' ? 'other' : null, accessoryId: quote.accessoryId, accessoryIds: quote.accessoryIds as string[], players: quote.players, startAt, durationMinutes: quote.durationMinutes,
    }, { walkIn: b.walkIn });

    // Another customer's live checkout hold on this slot blocks the booking (this customer's own hold is the one being converted).
    await this.ctx.assertNoCheckoutHold(tx, venue.id, v.members.map((m) => m.id), startAt, v.endAt, quote.customerId);

    // Access gate and benefit stability at write time: the quote price is preserved, never silently recomputed.
    const rc: ResourceContext = { stationId: quote.stationId, stationTypeId: v.station.typeId, gameId: quote.gameId, accessoryId: quote.accessoryId, players: quote.players, startAt: quote.startAt, durationMinutes: quote.durationMinutes };
    const snap = quote.resourceSnapshot as { rewardMinutes?: number; benefitPayableMinor?: number; includedAllocations?: SerializedAllocation[] };
    const pv = quote.policyVersions as { benefitVersionIds?: string[]; membershipVersionIds?: string[] };
    const qLines = await tx.select({ lineNo: quoteLines.lineNo, kind: quoteLines.kind, amountMinor: quoteLines.amountMinor }).from(quoteLines).where(eq(quoteLines.quoteId, quote.id)).orderBy(asc(quoteLines.lineNo));
    const ev = await this.memberships.evaluateForQuote(tx, venue, quote.customerId, rc, qLines.map((l) => ({ lineNo: l.lineNo, kind: l.kind, amountMinor: Number(l.amountMinor) })));
    if (ev.chosen.result.totalPayableMinor !== (snap.benefitPayableMinor ?? ev.chosen.result.totalPayableMinor)) {
      throw new AppException('INVALID_INPUT', 'Membership benefits changed since the quote; request a new quote', { fieldErrors: [{ path: 'quoteId', message: 'membership benefits changed', code: 'quote_stale' }], details: { quoteBenefitVersionIds: pv.benefitVersionIds ?? [] } });
    }
    const rewardMinutes = snap.rewardMinutes ?? 0;

    const total = Number(quote.totalMinor);
    const awaitCash = opts.awaitStaff === true && b.paymentMethod === 'cash' && total > 0;
    // Staff entered the UTR at the desk: the transfer is already seen, so the booking is confirmed now and nothing waits in Attention.
    const upiPaidAtDesk = b.paymentMethod === 'upi' && !!b.utr && !opts.awaitStaff && total > 0;
    const state = (b.paymentMethod === 'cash' && !awaitCash) || total === 0 || upiPaidAtDesk ? 'confirmed' : 'pending_payment';
    const row = await this.insertBooking(tx, venue, actor, quote, startAt, state, v.endAt, b.walkIn ?? false, v.rules.versionIds['booking_rules'] ?? null);
    await this.ctx.allocate(tx, venue.id, row.id, quote.stationId, quote.accessoryId, startAt, v.endAt);
    await this.ctx.releaseCheckoutHolds(tx, venue.id, { quoteId: quote.id }); // the booking's own allocation replaces the checkout hold
    // Starting a session ALWAYS needs the customer code, whoever made the booking (admin form, customer app, bundle): every booking gets one at
    // creation, even while pending payment (it only matters from confirmed). The customer sees it in their app under the booking (same phone).
    // Exceptions: a walk-in (the customer is at the desk, staff start at once) gets none; bookings that predate this rule have a null code and stay
    // startable without one (no backfill). Completing a session never needs a code.
    if (!(b.walkIn ?? false)) row.checkinCode = String(randomInt(100_000, 1_000_000)); // set on the row too, so the response below reports requiresCheckinCode
    if (row.checkinCode) await tx.update(bookings).set({ checkinCode: row.checkinCode }).where(eq(bookings.id, row.id));
    // Reserve rewards atomically with the booking (and with the pending checkout hold); released on cancel, expiry or hold release.
    if (rewardMinutes > 0) {
      await this.loyalty.reserve(tx, venue, { id: row.id, customerId: row.customerId, stationId: row.stationId, bundleId: row.bundleId, gameId: row.gameId, accessoryId: row.accessoryId, accessoryIds: row.accessoryIds as string[], players: row.players, startAt: row.scheduledStartAt, endAt: row.scheduledEndAt, reservedMinutes: row.reservedMinutes }, rewardMinutes);
    }
    // Included membership minutes/sessions are reserved in the same transaction under the membership row lock (no double consumption).
    await this.included.reserve(tx, venue.id, { id: row.id, customerId: row.customerId }, (snap.includedAllocations ?? []).map(parseAllocation));
    if (b.amountPaidMinor !== undefined && (b.paymentMethod !== 'cash' || Number(b.amountPaidMinor) > total)) {
      throw new AppException('INVALID_INPUT', 'amountPaidMinor is only for cash bookings and cannot exceed the quote total', { fieldErrors: [{ path: 'amountPaidMinor', message: 'cash only, at most the total', code: 'invalid' }] });
    }
    if (state === 'confirmed' && total > 0) {
      const paidNow = b.paymentMethod === 'cash' ? (b.amountPaidMinor === undefined ? total : Number(b.amountPaidMinor)) : 0;
      if (paidNow > 0) await this.paymentsCore.recordCash(tx, venue, actor, { bookingId: row.id }, paidNow);
      if (upiPaidAtDesk) {
        const utr = b.utr!.toUpperCase();
        const [dup] = await tx.select({ id: payments.id }).from(payments).where(and(eq(payments.venueId, venue.id), eq(payments.utr, utr))).limit(1);
        const duplicate = () => new AppException('DUPLICATE_UTR', 'This UTR was already used for another payment', { fieldErrors: [{ path: 'utr', message: 'already used', code: 'duplicate_utr' }] });
        if (dup) throw duplicate();
        try { await tx.transaction((sp) => this.paymentsCore.recordUpi(sp, venue, actor, { bookingId: row.id }, total, utr, b.note ?? null)); } catch (e) {
          if (pgCode(e) === '23505' && pgConstraint(e) === 'payments_venue_utr_uq') throw duplicate();
          throw e;
        }
      }
      await this.invoices.ensureInvoice(tx, venue, actor, { bookingId: row.id }); // billed from confirmation on; any unpaid rest is a due
    }

    let hold: typeof bookingHolds.$inferSelect | null = null;
    if (state === 'pending_payment') {
      // Manual UPI (U-15): the admin confirms the transfer at the desk or later, so the hold lasts until the booked start (never shorter than the
      // normal hold window, which keeps walk-ins starting now confirmable). Other pending payments keep the capped checkout hold.
      const holdEnd = b.paymentMethod === 'upi' || awaitCash
        ? Math.max(quote.startAt.getTime(), now.getTime() + v.rules.hold.holdMinutes * 60_000)
        : Math.min(now.getTime() + v.rules.hold.holdMinutes * 60_000, quote.startAt.getTime());
      [hold = null] = await tx.insert(bookingHolds).values({ venueId: venue.id, bookingId: row.id, expiresAt: new Date(holdEnd) }).returning();
      // A walk-in at the desk is confirmed by the person standing there (UTR entered in the same step), so it never becomes a to-do. What waits in
      // Attention is a customer's own UPI/cash booking, or a staff-made advance UPI booking whose transfer has not been confirmed yet.
      if (awaitCash || (b.paymentMethod === 'upi' && (opts.awaitStaff || !b.walkIn))) {
        const reason = awaitCash ? 'Cash booking is waiting for admin confirmation (the customer pays at the venue)' : 'UPI payment is waiting for admin confirmation (enter the UTR)';
        await tx.insert(attentionCases).values({ venueId: venue.id, bookingId: row.id, kind: 'payment_confirmation', dedupeKey: `payment_confirmation:${row.id}`, reason }).onConflictDoNothing();
      }
    }
    await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'booking.created', entityType: 'booking', entityId: row.id, after: { reference: row.reference, state, stationId: row.stationId, startAt: row.scheduledStartAt, endAt: row.scheduledEndAt, paymentMethod: b.paymentMethod, rewardMinutes } }, tx);
    return { booking: await this.serialize(tx, venue, row), hold: hold ? this.holdOut(hold) : null, paymentOrder: null };
  }

  private async insertBooking(tx: Tx, venue: VenueScope, actor: string, quote: typeof quotes.$inferSelect, startAt: Date, state: BookingRow['state'], endAt: Date, walkIn: boolean, policyVersionId: string | null): Promise<BookingRow> {
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        // A savepoint keeps the outer transaction usable if the (very unlikely) reference collides.
        return await tx.transaction(async (sp) => {
          const [row] = await sp.insert(bookings).values({
            orgId: venue.orgId, venueId: venue.id, reference: newReference(), customerId: quote.customerId, stationId: quote.stationId, gameId: quote.gameId, accessoryId: quote.accessoryId, bundleId: quote.bundleId, accessoryIds: quote.accessoryIds as string[],
            players: quote.players, originalStartAt: startAt, originalEndAt: endAt, scheduledStartAt: startAt, scheduledEndAt: endAt, reservedMinutes: quote.durationMinutes,
            state, quoteId: quote.id, policyVersionId, walkIn, createdBy: actor,
          }).returning();
          return row!;
        });
      } catch (e) {
        if (pgCode(e) === '23505' && pgConstraint(e) === 'bookings_reference_uq') continue;
        throw e;
      }
    }
    throw new AppException('INTERNAL_ERROR', 'Could not allocate a booking reference');
  }

  /** Payment capture hook (FEAT-003 payments call this inside their transaction). Late capture after expiry never silently confirms. */
  async confirmPendingPayment(tx: Tx, venue: VenueScope, bookingId: string): Promise<BookingRow> {
    const b = await this.lockBooking(tx, venue.id, bookingId);
    if (b.state === 'confirmed') return b;
    if (b.state !== 'pending_payment') throw new AppException('PAYMENT_STATE_CONFLICT', `Booking is ${b.state}; a captured payment must be reconciled (re-allocate or refund)`, { details: { state: b.state } });
    const [h] = await tx.select().from(bookingHolds).where(and(eq(bookingHolds.bookingId, b.id), eq(bookingHolds.state, 'active'))).limit(1).for('update');
    const now = this.clock.now();
    if (!h || h.expiresAt <= now) throw new AppException('HOLD_EXPIRED', 'The hold expired before payment was confirmed');
    await tx.update(bookingHolds).set({ state: 'converted', version: sql`${bookingHolds.version} + 1`, updatedAt: now }).where(eq(bookingHolds.id, h.id));
    const [u] = await tx.update(bookings).set({ state: 'confirmed', version: sql`${bookings.version} + 1`, updatedAt: now }).where(eq(bookings.id, b.id)).returning();
    return u!;
  }

  /**
   * An admin confirms that a UPI transfer arrived. The UTR is mandatory and unique per venue. Records a captured UPI payment for the quote
   * total, confirms the booking, issues the invoice and receipt, resolves the payment_confirmation case. Replays of the same UTR are idempotent.
   */
  async confirmPayment(tx: Tx, venue: VenueScope, actor: string, bookingId: string, raw: unknown) {
    const body = parseInput(confirmPaymentBody, raw);
    if (body.method === 'cash') return this.confirmCash(tx, venue, actor, bookingId, body);
    const utr = body.utr?.toUpperCase() ?? null; // optional for staff: they may confirm a transfer they saw without a reference
    const utrIs = (u: string | null) => (u ? eq(payments.utr, u) : sql`false`);
    const b = await this.lockBooking(tx, venue.id, bookingId);
    const duplicateUtr = () => new AppException('DUPLICATE_UTR', 'This UTR was already used for another payment', { fieldErrors: [{ path: 'utr', message: 'already used', code: 'duplicate_utr' }] });
    const late = b.state === 'expired' || b.state === 'cancelled';
    if (b.state !== 'pending_payment' && !late) {
      const [prev] = await tx.select({ id: payments.id }).from(payments).where(and(eq(payments.venueId, venue.id), eq(payments.bookingId, b.id), eq(payments.method, 'upi'), utrIs(utr), eq(payments.state, 'captured'))).limit(1);
      if (prev) return { booking: await this.serialize(tx, venue, b), paymentId: prev.id, replayed: true, outcome: 'confirmed' as const };
      throw new AppException('INVALID_TRANSITION', `A ${b.state} booking has no payment to confirm`, { details: { state: b.state } });
    }
    if (late) {
      // The same UTR on an already recorded late payment is a replay, never a second payment.
      const [prev] = await tx.select({ id: payments.id }).from(payments).where(and(eq(payments.venueId, venue.id), eq(payments.bookingId, b.id), eq(payments.method, 'upi'), utrIs(utr), eq(payments.state, 'captured'))).limit(1);
      if (prev) return { booking: await this.serialize(tx, venue, b), paymentId: prev.id, replayed: true, outcome: 'recorded_released' as const };
    } else {
      assertVersion(Number(b.version), body.expectedVersion, 'booking');
    }
    if (utr) {
      const [dup] = await tx.select({ id: payments.id }).from(payments).where(and(eq(payments.venueId, venue.id), utrIs(utr))).limit(1);
      if (dup) throw duplicateUtr();
    }
    const [q] = await tx.select({ total: quotes.totalMinor, snapshot: quotes.resourceSnapshot }).from(quotes).where(eq(quotes.id, b.quoteId)).limit(1);
    const record = async () => {
      try {
        // A savepoint keeps the transaction usable when two admins race on the same UTR.
        return await tx.transaction((sp) => this.paymentsCore.recordUpi(sp, venue, actor, { bookingId: b.id }, Number(q!.total), utr, body.note ?? null));
      } catch (e) {
        if (pgCode(e) === '23505' && pgConstraint(e) === 'payments_venue_utr_uq') throw duplicateUtr();
        throw e;
      }
    };
    if (late) {
      // Late UTR (hold expired or released): the money arrived, so it is never lost. Confirm when the same stations are still free,
      // otherwise record the payment, keep the booking released and open a case so staff rebook or refund.
      const now = this.clock.now();
      let reallocated = false;
      // Expiry released reward and included-minute reservations back to the customer. Re-confirming at the discounted total would let
      // them keep both, so a quote that used any benefit is never re-confirmed late: the payment is recorded and staff rebook or refund.
      const qs = (q!.snapshot ?? {}) as { rewardMinutes?: number; includedAllocations?: unknown[] };
      const usedBenefits = (qs.rewardMinutes ?? 0) > 0 || (qs.includedAllocations?.length ?? 0) > 0;
      if (b.state === 'expired' && b.scheduledEndAt > now && !usedBenefits) {
        try {
          await tx.transaction((sp) => this.ctx.allocate(sp, venue.id, b.id, b.stationId, b.accessoryId, b.scheduledStartAt, b.scheduledEndAt));
          reallocated = true;
        } catch (e) {
          if (!(e instanceof AppException) || (e.code !== 'STATION_CONFLICT' && e.code !== 'ACCESSORY_STOCK_EXHAUSTED')) throw e;
        }
      }
      const payment = await record();
      if (reallocated) {
        const [u] = await tx.update(bookings).set({ state: 'confirmed', version: sql`${bookings.version} + 1`, updatedAt: now }).where(eq(bookings.id, b.id)).returning();
        await this.invoices.ensureInvoice(tx, venue, actor, { bookingId: b.id });
        await this.resolveCases(tx, b.id, actor, 'payment_confirmed', 'payment_confirmation');
        await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'booking.payment_confirmed', entityType: 'booking', entityId: b.id, after: { utr, note: body.note ?? null, paymentId: payment.id, amountMinor: Number(q!.total), late: true } }, tx);
        return { booking: await this.serialize(tx, venue, u!), paymentId: payment.id, replayed: false, outcome: 'confirmed' as const };
      }
      await tx.insert(attentionCases).values({ venueId: venue.id, bookingId: b.id, paymentId: payment.id, kind: 'payment_for_released_booking', dedupeKey: `payment_for_released_booking:${b.id}:${payment.id}`, reason: 'Payment received for released booking, rebook or refund' }).onConflictDoNothing();
      await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'booking.late_payment_recorded', entityType: 'booking', entityId: b.id, after: { utr, note: body.note ?? null, paymentId: payment.id, amountMinor: Number(q!.total), bookingState: b.state } }, tx);
      return { booking: await this.serialize(tx, venue, b), paymentId: payment.id, replayed: false, outcome: 'recorded_released' as const };
    }
    const confirmed = await this.confirmPendingPayment(tx, venue, b.id);
    const payment = await record();
    await this.invoices.ensureInvoice(tx, venue, actor, { bookingId: b.id });
    await this.resolveCases(tx, b.id, actor, 'payment_confirmed', 'payment_confirmation');
    await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'booking.payment_confirmed', entityType: 'booking', entityId: b.id, after: { utr, note: body.note ?? null, paymentId: payment.id, amountMinor: Number(q!.total) } }, tx);
    return { booking: await this.serialize(tx, venue, confirmed), paymentId: payment.id, replayed: false, outcome: 'confirmed' as const };
  }

  /** Staff approve a customer's cash booking: it becomes confirmed, billed, and whatever was not collected now stays due at the venue. */
  private async confirmCash(tx: Tx, venue: VenueScope, actor: string, bookingId: string, body: z.infer<typeof confirmPaymentBody>) {
    const b = await this.lockBooking(tx, venue.id, bookingId);
    if (b.state !== 'pending_payment') {
      if (b.state === 'confirmed') return { booking: await this.serialize(tx, venue, b), paymentId: null, replayed: true, outcome: 'confirmed' as const };
      throw new AppException('INVALID_TRANSITION', `A ${b.state} booking has no cash booking to confirm`, { details: { state: b.state } });
    }
    assertVersion(Number(b.version), body.expectedVersion, 'booking');
    const [q] = await tx.select({ total: quotes.totalMinor }).from(quotes).where(eq(quotes.id, b.quoteId)).limit(1);
    const total = Number(q!.total);
    const paid = body.amountPaidMinor === undefined ? 0 : Number(body.amountPaidMinor);
    if (paid > total) throw new AppException('INVALID_INPUT', 'The amount collected cannot exceed the booking total', { fieldErrors: [{ path: 'amountPaidMinor', message: 'at most the total', code: 'invalid' }] });
    const confirmed = await this.confirmPendingPayment(tx, venue, b.id);
    let paymentId: string | null = null;
    if (paid > 0) paymentId = (await this.paymentsCore.recordCash(tx, venue, actor, { bookingId: b.id }, paid)).id;
    await this.invoices.ensureInvoice(tx, venue, actor, { bookingId: b.id });
    await this.resolveCases(tx, b.id, actor, 'cash_booking_confirmed', 'payment_confirmation');
    await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'booking.cash_confirmed', entityType: 'booking', entityId: b.id, after: { note: body.note ?? null, collectedMinor: paid, totalMinor: total } }, tx);
    return { booking: await this.serialize(tx, venue, confirmed), paymentId, replayed: false, outcome: 'confirmed' as const };
  }

  // ------------------------------------------------------------ read

  async get(venue: VenueScope, id: string) {
    const [b] = await this.db.select().from(bookings).where(and(eq(bookings.venueId, venue.id), eq(bookings.id, id))).limit(1);
    if (!b) throw new AppException('NOT_FOUND', 'Booking not found');
    return this.serialize(this.db, venue, b);
  }

  async list(venue: VenueScope, q: { from?: string; to?: string; state?: string; customerId?: string; stationId?: string; cursor?: string; limit?: unknown }) {
    const limit = parseLimit(q.limit);
    const cursor = decodeCursor(q.cursor);
    const states = q.state ? q.state.split(',') : [];
    const valid = ['pending_payment', 'confirmed', 'live', 'completed', 'cancelled', 'no_show', 'expired', 'released_attention'];
    if (states.some((s) => !valid.includes(s))) throw new AppException('INVALID_INPUT', 'Unknown booking state filter', { fieldErrors: [{ path: 'state', message: 'invalid' }] });
    const date = (v: string | undefined, name: string) => {
      if (!v) return undefined;
      const d = new Date(v);
      if (Number.isNaN(d.getTime())) throw new AppException('INVALID_INPUT', `${name} must be an ISO instant`, { fieldErrors: [{ path: name, message: 'invalid' }] });
      return d;
    };
    const from = date(q.from, 'from');
    const to = date(q.to, 'to');
    const uuidOk = (v: string | undefined, name: string) => {
      if (v && !/^[0-9a-f-]{36}$/i.test(v)) throw new AppException('INVALID_INPUT', `${name} must be a UUID`, { fieldErrors: [{ path: name, message: 'invalid' }] });
      return v;
    };
    const rows = await this.db
      .select()
      .from(bookings)
      .where(and(
        eq(bookings.venueId, venue.id),
        from ? gt(bookings.scheduledEndAt, from) : undefined,
        to ? lt(bookings.scheduledStartAt, to) : undefined,
        states.length ? inArray(bookings.state, states as never) : undefined,
        uuidOk(q.customerId, 'customerId') ? eq(bookings.customerId, q.customerId!) : undefined,
        uuidOk(q.stationId, 'stationId') ? eq(bookings.stationId, q.stationId!) : undefined,
        cursor ? or(lt(bookings.scheduledStartAt, new Date(cursor.t)), and(eq(bookings.scheduledStartAt, new Date(cursor.t)), lt(bookings.id, cursor.id))) : undefined,
      ))
      .orderBy(desc(bookings.scheduledStartAt), desc(bookings.id))
      .limit(limit + 1);
    const items = rows.slice(0, limit);
    const last = items[items.length - 1];
    return {
      items: await (async () => {
        const facts = await moneyFactsFor(this.db, venue.id, items.map((b) => b.id));
        return Promise.all(items.map((b) => this.serialize(this.db, venue, b, facts.get(b.id) ?? ZERO_FACTS)));
      })(),
      nextCursor: rows.length > limit && last ? encodeCursor({ t: last.scheduledStartAt.toISOString(), id: last.id }) : null,
    };
  }

  // ------------------------------------------------------------ cancellation / no-show

  private async capturedAndRefunded(r: Reader, venueId: string, bookingId: string) {
    const [cap] = await r.select({ n: sql<string>`coalesce(sum(${payments.amountMinor}), 0)::text` }).from(payments).where(and(eq(payments.venueId, venueId), eq(payments.bookingId, bookingId), eq(payments.state, 'captured')));
    const [ref] = await r.select({ n: sql<string>`coalesce(sum(${refunds.amountMinor}), 0)::text` }).from(refunds).innerJoin(payments, eq(payments.id, refunds.paymentId))
      .where(and(eq(payments.venueId, venueId), eq(payments.bookingId, bookingId), ne(refunds.state, 'failed')));
    return { captured: Number(cap?.n ?? 0), refunded: Number(ref?.n ?? 0) };
  }

  private static CANCELLABLE = ['pending_payment', 'confirmed', 'released_attention'];

  async previewCancellation(tx: Tx, venue: VenueScope, actor: string, bookingId: string, raw: unknown) {
    const body = parseInput(z.strictObject({ reason: z.string().max(500).optional() }), raw);
    const b = await this.lockBooking(tx, venue.id, bookingId);
    if (!BookingsService.CANCELLABLE.includes(b.state)) throw new AppException('INVALID_TRANSITION', `A ${b.state} booking cannot be cancelled`);
    const now = this.clock.now();
    const rules = await this.config.effectiveRules(venue.id, now, tx);
    const { captured, refunded } = await this.capturedAndRefunded(tx, venue.id, b.id);
    const out = computeCancellation({ policy: rules.cancellation, capturedMinor: captured, previousRefundsMinor: refunded, startAt: b.scheduledStartAt, now });
    const [p] = await tx.insert(cancellationPreviews).values({
      venueId: venue.id, bookingId: b.id, bookingVersion: Number(b.version), capturedMinor: captured, feeMinor: out.feeMinor, refundMinor: out.refundMinor,
      policyVersionId: rules.versionIds['cancellation'] ?? null, reason: body.reason ?? null, expiresAt: new Date(now.getTime() + 10 * 60_000), createdBy: actor,
    }).returning();
    return {
      previewId: p!.id, fee: moneyOut(out.feeMinor, venue.currency), refund: moneyOut(out.refundMinor, venue.currency), captured: moneyOut(captured, venue.currency),
      expiresAt: p!.expiresAt.toISOString(), rewardImpact: await this.loyalty.previewRelease(tx, venue.id, b.id, now), includedImpact: { restoredOnCancel: (await this.included.forBooking(tx, venue.id, b.id)).usage.filter((u) => u.state === 'reserved') },
    };
  }

  async cancel(tx: Tx, venue: VenueScope, actor: string, bookingId: string, raw: unknown) {
    const body = parseInput(z.strictObject({ expectedVersion: z.number().int().min(1), previewId: z.uuid(), reason: optionalReason }), raw);
    const b = await this.lockBooking(tx, venue.id, bookingId);
    if (b.state === 'cancelled') return { booking: await this.serialize(tx, venue, b), refund: null };
    if (!BookingsService.CANCELLABLE.includes(b.state)) throw new AppException('INVALID_TRANSITION', `A ${b.state} booking cannot be cancelled`);
    assertVersion(Number(b.version), body.expectedVersion, 'booking');
    const [p] = await tx.select().from(cancellationPreviews).where(and(eq(cancellationPreviews.venueId, venue.id), eq(cancellationPreviews.id, body.previewId), eq(cancellationPreviews.bookingId, b.id))).limit(1);
    if (!p) throw new AppException('NOT_FOUND', 'Cancellation preview not found for this booking');
    const now = this.clock.now();
    if (p.expiresAt <= now || p.bookingVersion !== Number(b.version)) throw new AppException('VERSION_CONFLICT', 'The cancellation preview is stale; preview again', { details: { currentVersion: Number(b.version) } });
    await this.ctx.releaseAllocations(tx, b.id);
    await tx.update(bookingHolds).set({ state: 'released', version: sql`${bookingHolds.version} + 1`, updatedAt: now }).where(and(eq(bookingHolds.bookingId, b.id), eq(bookingHolds.state, 'active')));
    const [u] = await tx.update(bookings).set({ state: 'cancelled', version: sql`${bookings.version} + 1`, updatedAt: now }).where(eq(bookings.id, b.id)).returning();
    await this.resolveCases(tx, b.id, actor, 'cancelled');
    const rewards = await this.loyalty.release(tx, venue, b.customerId, b.id, 'booking cancelled');
    const includedReleased = await this.included.release(tx, venue.id, b.id);
    // Fee and refund come from the preview computed against CAPTURED payments (fixed or percentage, never both); the refund is executed here.
    const refundRows = Number(p.refundMinor) > 0 ? await this.paymentsCore.refundBooking(tx, venue, actor, b.id, Number(p.refundMinor), body.reason ?? null, { feeMinor: Number(p.feeMinor), capturedMinor: Number(p.capturedMinor), previewId: p.id, policyVersionId: p.policyVersionId }) : [];
    await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'booking.cancelled', entityType: 'booking', entityId: b.id, reason: body.reason ?? null, after: { feeMinor: Number(p.feeMinor), refundMinor: Number(p.refundMinor), rewards, includedReleased } }, tx);
    return {
      booking: await this.serialize(tx, venue, u!),
      refund: cancelRefundBlock(refundRows, String(p.refundMinor), String(p.feeMinor), venue.currency),
      rewards,
      includedReleased,
    };
  }

  async confirmNoShow(tx: Tx, venue: VenueScope, actor: string, bookingId: string, raw: unknown) {
    const body = parseInput(z.strictObject({ expectedVersion: z.number().int().min(1), reason: optionalReason }), raw);
    const b = await this.lockBooking(tx, venue.id, bookingId);
    if (b.state === 'no_show') return { booking: await this.serialize(tx, venue, b), forfeiture: { payment: 'forfeited', reward: 'forfeited' } };
    if (b.state !== 'confirmed' && b.state !== 'released_attention') throw new AppException('INVALID_TRANSITION', `A ${b.state} booking cannot be marked no-show`);
    assertVersion(Number(b.version), body.expectedVersion, 'booking');
    const now = this.clock.now();
    const rules = await this.config.effectiveRules(venue.id, b.scheduledStartAt, tx);
    const deadline = Math.min(b.scheduledStartAt.getTime() + rules.showup.graceMinutes * 60_000, b.scheduledEndAt.getTime());
    if (now.getTime() < deadline) throw new AppException('INVALID_TRANSITION', 'No-show can only be confirmed after the show-up deadline', { details: { deadline: new Date(deadline).toISOString() } });
    await this.ctx.releaseAllocations(tx, b.id);
    const forfeitedMinutes = await this.loyalty.forfeit(tx, venue, b.customerId, b.id);
    const includedForfeited = await this.included.forfeit(tx, venue.id, b.id);
    const [u] = await tx.update(bookings).set({ state: 'no_show', version: sql`${bookings.version} + 1`, updatedAt: now }).where(eq(bookings.id, b.id)).returning();
    await this.resolveCases(tx, b.id, actor, 'no_show');
    await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'booking.no_show', entityType: 'booking', entityId: b.id, reason: body.reason ?? null, after: { forfeitedRewardMinutes: forfeitedMinutes, includedForfeited } }, tx);
    return { booking: await this.serialize(tx, venue, u!), forfeiture: { payment: 'forfeited', reward: 'forfeited', forfeitedRewardMinutes: forfeitedMinutes, includedForfeited } };
  }

  /** Resolves the open cases of a booking. `kind` limits it to one case kind so unrelated cases (for example payment_mismatch) stay open. */
  async resolveCases(tx: Tx, bookingId: string, actor: string | null, resolution: string, kind?: typeof attentionCases.$inferSelect['kind']): Promise<void> {
    await tx.update(attentionCases).set({ state: 'resolved', resolution, resolvedBy: actor, resolvedAt: this.clock.now(), version: sql`${attentionCases.version} + 1`, updatedAt: this.clock.now() })
      .where(and(eq(attentionCases.bookingId, bookingId), eq(attentionCases.state, 'open'), kind ? eq(attentionCases.kind, kind) : undefined));
  }
}
