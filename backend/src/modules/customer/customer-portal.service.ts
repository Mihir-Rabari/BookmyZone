import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gt, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { VenueScope } from '../../common/auth/principal';
import { ClockService } from '../../common/clock';
import { TxService, type Tx } from '../../common/db/tx';
import { AppException } from '../../common/errors/app-exception';
import { parseInput, optionalReason } from '../../common/zod-body';
import { DB, type Database } from '../../db/db.module';
import {
  accessories, accessoryStation, attentionCases, auditEvents, bookingHolds, payments, bookings, cancellationPreviews, customers, gameAccessory, gameStation, games, quotes, stationTypes, stations, venues,
} from '../../db/schema';
import { AvailabilityService } from '../bookings/availability.service';
import { BarService, customerOrderBody } from '../bookings/bar.service';
import { BookingsService } from '../bookings/bookings.service';
import { cancelRefundBlock } from '../payments/payments-core.service';
import { PaymentIntentsService } from '../payments/payment-intents.service';
import { CheckoutHoldsService } from '../bookings/checkout-holds.service';
import { moneyFactsFor, paymentStatusOf, ZERO_FACTS } from '../bookings/payment-status';
import { QuotesService } from '../bookings/quotes.service';
import { AuditService } from '../audit/audit.service';
import { ConfigService } from '../config/config.service';
import { LoyaltyLedgerService } from '../loyalty/loyalty-ledger.service';
import { MembershipsService } from '../memberships/memberships.service';
import { phoneVariants, type CustomerPrincipal } from './customer-auth.service';

/** Customer-facing booking lifecycle buckets. */
export const BOOKING_SCOPES = ['upcoming', 'current', 'past'] as const;
type BookingScope = (typeof BOOKING_SCOPES)[number];

const TERMINAL = ['completed', 'cancelled', 'no_show', 'expired'] as const;
const OPEN = ['pending_payment', 'confirmed', 'released_attention'] as const;

const availabilityBody = z.strictObject({
  stationTypeId: z.uuid().optional(),
  stationId: z.uuid().optional(),
  players: z.number().int().min(1).max(100).optional(),
  gameId: z.uuid().optional(),
  accessoryId: z.uuid().optional(),
  from: z.iso.datetime(),
  to: z.iso.datetime(),
  durationMinutes: z.number().int().min(1),
});

/** A customer can quote like staff, minus the staff-only switches (walk-in bypasses lead time and slot alignment). */
const mapBody = z.strictObject({
  startAt: z.iso.datetime(),
  durationMinutes: z.number().int().min(1).max(1440),
  players: z.number().int().min(1).max(100).optional(),
  gameId: z.uuid().optional(),
});

const quoteBody = z.strictObject({
  stationId: z.uuid(),
  players: z.number().int().min(1).max(100),
  gameId: z.uuid().optional(),
  /** 'other' = no specific game; the game can be changed at the venue. */
  gameChoice: z.literal('other').optional(),
  accessoryIds: z.array(z.uuid()).max(20).optional(),
  startAt: z.iso.datetime(),
  durationMinutes: z.number().int().min(1),
  rewardMinutes: z.number().int().min(1).optional(),
});

const utrField = z.string().trim().regex(/^[A-Za-z0-9]{6,30}$/, 'The UTR is 6 to 30 letters or digits');
const bookBody = z.strictObject({
  quoteId: z.uuid(),
  expectedQuoteTotal: z.strictObject({ amountMinor: z.string().regex(/^\d+$/), currency: z.string().regex(/^[A-Z]{3}$/) }),
  /** upi: paid by transfer, the customer gives the UTR. cash: pay at the venue desk. */
  paymentMethod: z.enum(['upi', 'cash']).default('upi'),
  utr: utrField.optional(),
});
const utrBody = z.strictObject({ utr: utrField });

@Injectable()
export class CustomerPortalService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly txs: TxService,
    private readonly clock: ClockService,
    private readonly config: ConfigService,
    private readonly availability: AvailabilityService,
    private readonly quotes: QuotesService,
    private readonly checkoutHolds: CheckoutHoldsService,
    private readonly bookings: BookingsService,
    private readonly loyalty: LoyaltyLedgerService,
    private readonly memberships: MembershipsService,
    private readonly intents: PaymentIntentsService,
    private readonly audit: AuditService,
    private readonly bar: BarService,
  ) {}

  // ------------------------------------------------------------------ venues / catalog

  async listVenues() {
    const rows = await this.db.select({ id: venues.id, name: venues.name, timezone: venues.timezone, currency: venues.currency })
      .from(venues).where(and(eq(venues.active, true), isNull(venues.deletedAt))).orderBy(asc(venues.name));
    return { items: rows };
  }

  async venueScope(venueId: string): Promise<VenueScope & { name: string }> {
    const [v] = await this.db.select({ id: venues.id, orgId: venues.orgId, name: venues.name, timezone: venues.timezone, currency: venues.currency })
      .from(venues).where(and(eq(venues.id, venueId), eq(venues.active, true), isNull(venues.deletedAt))).limit(1);
    if (!v) throw new AppException('NOT_FOUND', 'Venue not found');
    return { ...v, currency: v.currency.trim() };
  }

  /** Booking rules and opening hours the booking form needs. */
  async venueInfo(venueId: string) {
    const venue = await this.venueScope(venueId);
    const now = this.clock.now();
    const rules = await this.config.effectiveRules(venue.id, now);
    const sched = await this.config.effectiveSchedule(venue.id, now);
    const br = rules.booking_rules;
    return {
      id: venue.id, name: venue.name, timezone: venue.timezone, currency: venue.currency,
      booking: {
        slotIntervalMinutes: br.slotIntervalMinutes, leadTimeMinutes: br.leadTimeMinutes, horizonDays: br.horizonDays,
        allowedDurationsMinutes: br.allowedDurationsMinutes ?? null, minDurationMinutes: br.minDurationMinutes ?? null, maxDurationMinutes: br.maxDurationMinutes ?? null,
        maxAccessoriesPerBooking: br.maxAccessoriesPerBooking, requireGame: br.requireGame,
      },
      schedule: sched?.schedule ?? null,
      payment: { methods: ['upi'], note: 'Pay by UPI. The venue confirms your payment and your booking is then confirmed.' },
    };
  }

  /** Station types (with their stations and a starting hourly rate), games and accessories that can be booked. */
  async catalog(venueId: string) {
    const venue = await this.venueScope(venueId);
    const now = this.clock.now();
    const [types, stationRows, gameRows, accRows, gs, as, ga, tariff] = await Promise.all([
      this.db.select().from(stationTypes).where(and(eq(stationTypes.venueId, venue.id), eq(stationTypes.active, true), isNull(stationTypes.deletedAt))).orderBy(asc(stationTypes.name)),
      this.db.select().from(stations).where(and(eq(stations.venueId, venue.id), eq(stations.active, true), isNull(stations.deletedAt))).orderBy(asc(stations.label)),
      this.db.select().from(games).where(and(eq(games.venueId, venue.id), eq(games.active, true), isNull(games.deletedAt))).orderBy(asc(games.name)),
      this.db.select().from(accessories).where(and(eq(accessories.venueId, venue.id), eq(accessories.active, true), isNull(accessories.deletedAt))).orderBy(asc(accessories.name)),
      this.db.select({ g: gameStation.gameId, s: gameStation.stationId }).from(gameStation).where(eq(gameStation.venueId, venue.id)),
      this.db.select({ a: accessoryStation.accessoryId, s: accessoryStation.stationId }).from(accessoryStation).where(eq(accessoryStation.venueId, venue.id)),
      this.db.select({ g: gameAccessory.gameId, a: gameAccessory.accessoryId }).from(gameAccessory).where(eq(gameAccessory.venueId, venue.id)),
      this.config.effectiveTariff(venue.id, now),
    ]);
    const perHour = (l: { amountMinor: number; durationMinutes: number }) => Math.round((l.amountMinor * 60) / l.durationMinutes);
    const group = <T>(rows: T[], key: (r: T) => string, val: (r: T) => string) => {
      const m = new Map<string, string[]>();
      for (const r of rows) (m.get(key(r)) ?? m.set(key(r), []).get(key(r))!).push(val(r));
      return m;
    };
    const gameStations = group(gs, (r) => r.g, (r) => r.s);
    const accStations = group(as, (r) => r.a, (r) => r.s);
    const gameAccs = group(ga, (r) => r.g, (r) => r.a);
    const lines = (tariff?.lines ?? []).filter((l) => l.mode !== 'addon' && l.durationMinutes > 0);
    return {
      venue: { id: venue.id, name: venue.name, currency: venue.currency },
      stationTypes: types.map((t) => {
        const mine = stationRows.filter((s) => s.typeId === t.id || s.extraTypeIds.includes(t.id));
        // A station listed under this type only as an extra category (the console that also takes the VR headset) is priced here by the
        // accessory that defines the category, not by its own base line.
        const extra = mine.filter((s) => s.typeId !== t.id);
        const rates = [
          ...lines.filter((l) => (l.targetKind === 'station_type' && l.targetId === t.id) || (l.targetKind === 'station' && mine.some((s) => s.typeId === t.id && s.id === l.targetId))),
          ...lines.filter((l) => l.targetKind === 'accessory' && l.mode === 'own' && extra.some((s) => (accStations.get(l.targetId) ?? []).includes(s.id))),
        ].map(perHour);
        return {
          id: t.id, name: t.name, description: t.description,
          stations: mine.map((s) => ({ id: s.id, label: s.label, maxPlayers: s.maxPlayers })),
          maxPlayers: mine.reduce((m, s) => Math.max(m, s.maxPlayers), 0),
          startingRatePerHourMinor: rates.length ? String(Math.min(...rates)) : null,
        };
      }),
      games: gameRows.map((g) => ({ id: g.id, name: g.name, pricingMode: g.pricingMode, stationIds: gameStations.get(g.id) ?? [], accessoryIds: gameAccs.get(g.id) ?? [] })),
      accessories: accRows.map((a) => ({ id: a.id, name: a.name, pricingMode: a.pricingMode, stationIds: accStations.get(a.id) ?? [] })),
    };
  }

  /**
   * Availability map: every bookable station grouped into zones by station type (PC, console, VR, racing wheel, ...), each marked
   * free, busy or unsuitable (free but too small for the party or not set up for the chosen game) for the interval. Display only.
   */
  async stationMap(venueId: string, p: CustomerPrincipal, raw: unknown) {
    const b = parseInput(mapBody, raw);
    const venue = await this.venueScope(venueId);
    const viewer = await this.findVenueCustomer(venue, p);
    const base = { startAt: b.startAt, durationMinutes: b.durationMinutes };
    const open = await this.availability.freeStations(venue, base, viewer);
    const fit = b.players || b.gameId ? await this.availability.freeStations(venue, { ...base, ...(b.players ? { players: b.players } : {}), ...(b.gameId ? { gameId: b.gameId } : {}) }, viewer) : open;
    const closed = open.reason === 'outside_hours';
    const freeIds = new Set(open.stations.map((x) => x.stationId));
    const fitIds = new Set(fit.stations.map((x) => x.stationId));
    const [types, rows] = await Promise.all([
      this.db.select().from(stationTypes).where(and(eq(stationTypes.venueId, venue.id), eq(stationTypes.active, true), isNull(stationTypes.deletedAt))).orderBy(asc(stationTypes.name)),
      this.db.select().from(stations).where(and(eq(stations.venueId, venue.id), eq(stations.active, true), isNull(stations.deletedAt))).orderBy(asc(stations.label)),
    ]);
    const zones = types.map((t) => ({
      typeId: t.id, name: t.name,
      stations: rows.filter((s) => s.typeId === t.id || s.extraTypeIds.includes(t.id)).map((s) => ({
        id: s.id, label: s.label, maxPlayers: s.maxPlayers,
        status: closed ? 'closed' as const : !freeIds.has(s.id) ? 'busy' as const : fitIds.has(s.id) ? 'free' as const : 'unsuitable' as const,
      })),
    })).filter((z) => z.stations.length > 0);
    const all = zones.flatMap((z) => z.stations);
    return {
      startAt: open.startAt, endAt: open.endAt, closed, zones,
      counts: { free: all.filter((x) => x.status === 'free').length, busy: all.filter((x) => x.status === 'busy').length, total: all.length },
    };
  }

  // ------------------------------------------------------------------ booking flow

  async searchAvailability(venueId: string, p: CustomerPrincipal, raw: unknown) {
    const venue = await this.venueScope(venueId);
    return this.availability.search(venue, parseInput(availabilityBody, raw), await this.findVenueCustomer(venue, p));
  }

  /** The customer's record at the venue when one exists (never creates it): lets availability show their own checkout hold as theirs. */
  private async findVenueCustomer(venue: VenueScope, p: CustomerPrincipal): Promise<string | null> {
    const [found] = await this.db.select({ id: customers.id }).from(customers)
      .where(and(eq(customers.venueId, venue.id), inArray(customers.phoneNormalized, phoneVariants(p.phone)), isNull(customers.deletedAt)))
      .orderBy(asc(customers.createdAt)).limit(1);
    return found?.id ?? null;
  }

  async holdQuote(venueId: string, p: CustomerPrincipal, quoteId: string) {
    const venue = await this.venueScope(venueId);
    return this.txs.run(async (tx) => this.checkoutHolds.hold(tx, venue, quoteId, await this.ensureVenueCustomer(tx, venue, p)));
  }

  async releaseQuoteHold(venueId: string, p: CustomerPrincipal, quoteId: string, body: unknown) {
    const venue = await this.venueScope(venueId);
    return this.txs.run(async (tx) => this.checkoutHolds.release(tx, venue, quoteId, await this.ensureVenueCustomer(tx, venue, p), body));
  }

  /** The signed-in customer's record at a venue, created on first use. Matched on phone so staff-created records are reused. */
  private async ensureVenueCustomer(tx: Tx, venue: VenueScope, p: CustomerPrincipal): Promise<string> {
    const [found] = await tx.select({ id: customers.id }).from(customers)
      .where(and(eq(customers.venueId, venue.id), inArray(customers.phoneNormalized, phoneVariants(p.phone)), isNull(customers.deletedAt)))
      .orderBy(asc(customers.createdAt)).limit(1);
    if (found) return found.id;
    const [c] = await tx.insert(customers).values({ orgId: venue.orgId, venueId: venue.id, displayName: p.name, phoneNormalized: p.phone, emailNormalized: p.email }).returning({ id: customers.id });
    return c!.id;
  }

  async createQuote(venueId: string, p: CustomerPrincipal, raw: unknown) {
    const b = parseInput(quoteBody, raw);
    const venue = await this.venueScope(venueId);
    const { rewardMinutes, ...rest } = b;
    return this.txs.run(async (tx) => {
      const customerId = await this.ensureVenueCustomer(tx, venue, p);
      return this.quotes.create(tx, venue, p.userId, { ...rest, customerId, ...(rewardMinutes ? { rewardSelection: { minutes: rewardMinutes } } : {}) });
    });
  }

  /** Books against a quote. Customers pay by UPI: the booking is held until the venue confirms the transfer (zero-total bookings confirm at once). */
  async createBooking(venueId: string, p: CustomerPrincipal, raw: unknown) {
    const b = parseInput(bookBody, raw);
    const venue = await this.venueScope(venueId);
    const created = await this.txs.run(async (tx) => {
      const customerId = await this.ensureVenueCustomer(tx, venue, p);
      const [q] = await tx.select({ id: quotes.id }).from(quotes).where(and(eq(quotes.venueId, venue.id), eq(quotes.id, b.quoteId), eq(quotes.customerId, customerId))).limit(1);
      if (!q) throw new AppException('NOT_FOUND', 'Quote not found');
      const total = Number(b.expectedQuoteTotal.amountMinor);
      // A transfer needs its UTR so staff can match it; a zero-total booking needs no payment at all.
      if (b.paymentMethod === 'upi' && total > 0 && !b.utr) {
        throw new AppException('INVALID_INPUT', 'Enter the UPI transaction reference (UTR) of your payment', { fieldErrors: [{ path: 'utr', message: 'required for UPI', code: 'utr_required' }] });
      }
      if (b.paymentMethod === 'upi' && b.utr) await this.assertUtrFree(tx, venue.id, b.utr);
      // Cash and UPI both wait for staff: the booking is held and appears under Attention needed until an admin confirms it.
      const res = await this.bookings.create(tx, venue, p.userId, b.paymentMethod === 'cash'
        ? { quoteId: b.quoteId, paymentMethod: 'cash', expectedQuoteTotal: b.expectedQuoteTotal }
        : { quoteId: b.quoteId, paymentMethod: 'upi', expectedQuoteTotal: b.expectedQuoteTotal }, { awaitStaff: true });
      if (b.paymentMethod === 'upi' && b.utr && total > 0) await this.attachUtr(tx, venue, p, res.booking.id, res.booking.reference, b.utr);
      return res;
    });
    return this.bookingDetail(p, created.booking.id);
  }

  /** A UTR already recorded as a payment, or already claimed by another booking, is refused (staff would otherwise confirm one transfer twice). */
  private async assertUtrFree(tx: Tx, venueId: string, utr: string, exceptBookingId?: string): Promise<void> {
    const u = utr.toUpperCase();
    const dupErr = () => new AppException('DUPLICATE_UTR', 'This UTR was already used for another payment', { fieldErrors: [{ path: 'utr', message: 'already used', code: 'duplicate_utr' }] });
    const [paid] = await tx.select({ id: payments.id }).from(payments).where(and(eq(payments.venueId, venueId), eq(payments.utr, u))).limit(1);
    if (paid) throw dupErr();
    const claims = await tx.select({ entityId: auditEvents.entityId }).from(auditEvents)
      .where(and(eq(auditEvents.venueId, venueId), eq(auditEvents.action, 'booking.customer_utr_submitted'), sql`${auditEvents.afterRedacted} ->> 'utr' = ${u}`));
    if (claims.some((c) => c.entityId !== exceptBookingId)) throw dupErr();
  }

  /** Records the UTR the customer says they paid with, on the open payment_confirmation case staff work from, and in the audit trail. */
  private async attachUtr(tx: Tx, venue: VenueScope, p: CustomerPrincipal, bookingId: string, reference: string, utrRaw: string): Promise<void> {
    const utr = utrRaw.toUpperCase();
    const reason = `UPI payment is waiting for admin confirmation. Customer ${p.name} (${p.phone}) says they paid with UTR ${utr}. Check it against the bank statement, then confirm with this UTR.`;
    await tx.update(attentionCases).set({ reason, updatedAt: this.clock.now() })
      .where(and(eq(attentionCases.venueId, venue.id), eq(attentionCases.bookingId, bookingId), eq(attentionCases.kind, 'payment_confirmation'), eq(attentionCases.state, 'open')));
    await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: p.userId, action: 'booking.customer_utr_submitted', entityType: 'booking', entityId: bookingId, after: { reference, utr } }, tx);
  }

  /** Lets the customer give or correct the UTR while their UPI booking is still waiting for confirmation. */
  async submitUtr(p: CustomerPrincipal, id: string, raw: unknown) {
    const b = parseInput(utrBody, raw);
    const booking = await this.bookingDetail(p, id);
    if (booking.state !== 'pending_payment') throw new AppException('INVALID_TRANSITION', 'This booking is not waiting for a payment');
    const venue = await this.venueScope(booking.venue.id);
    await this.txs.run(async (tx) => {
      await this.assertUtrFree(tx, venue.id, b.utr, id);
      await this.attachUtr(tx, venue, p, id, booking.reference, b.utr);
    });
    return this.bookingDetail(p, id);
  }

  // ------------------------------------------------------------------ my bookings

  private ownedBookingsQuery(p: CustomerPrincipal) {
    return this.db
      .select({
        b: bookings, venueName: venues.name, timezone: venues.timezone, stationLabel: stations.label, stationType: stationTypes.name, gameName: games.name,
        totalMinor: quotes.totalMinor, currency: quotes.currency, snapshot: quotes.resourceSnapshot,
      })
      .from(bookings)
      .innerJoin(customers, and(eq(customers.venueId, bookings.venueId), eq(customers.id, bookings.customerId)))
      .innerJoin(venues, eq(venues.id, bookings.venueId))
      .innerJoin(stations, and(eq(stations.venueId, bookings.venueId), eq(stations.id, bookings.stationId)))
      .innerJoin(stationTypes, and(eq(stationTypes.venueId, stations.venueId), eq(stationTypes.id, stations.typeId)))
      .leftJoin(games, and(eq(games.venueId, bookings.venueId), eq(games.id, bookings.gameId)))
      .innerJoin(quotes, eq(quotes.id, bookings.quoteId))
      .where(inArray(customers.phoneNormalized, phoneVariants(p.phone)));
  }

  private async decorate(rows: Awaited<ReturnType<CustomerPortalService['ownedBookingsQuery']>>) {
    const pendingIds = rows.filter((r) => r.b.state === 'pending_payment').map((r) => r.b.id);
    const holds = pendingIds.length
      ? await this.db.select({ bookingId: bookingHolds.bookingId, expiresAt: bookingHolds.expiresAt }).from(bookingHolds).where(and(inArray(bookingHolds.bookingId, pendingIds), eq(bookingHolds.state, 'active')))
      : [];
    // What the money says, per booking, from one grouped query; the booking state alone never says whether it was paid.
    const factsBy = new Map<string, Awaited<ReturnType<typeof moneyFactsFor>>>();
    for (const venueId of new Set(rows.map((r) => r.b.venueId))) factsBy.set(venueId, await moneyFactsFor(this.db, venueId, rows.filter((r) => r.b.venueId === venueId).map((r) => r.b.id)));
    // How a still-waiting booking will be paid, so the app can say "show up and pay" for cash versus "we are checking your transfer" for UPI.
    const methodBy = new Map<string, string>();
    if (pendingIds.length) {
      const created = await this.db.select({ id: auditEvents.entityId, after: auditEvents.afterRedacted }).from(auditEvents)
        .where(and(eq(auditEvents.action, 'booking.created'), inArray(auditEvents.entityId, pendingIds)));
      for (const e of created) if (e.id) methodBy.set(e.id, ((e.after ?? {}) as { paymentMethod?: string }).paymentMethod ?? 'upi');
    }
    const holdBy = new Map(holds.map((h) => [h.bookingId, h.expiresAt]));
    const now = this.clock.now();
    return rows.map((r) => {
      const b = r.b;
      const snap = (r.snapshot ?? {}) as { accessories?: { id: string; name: string }[]; rewardMinutes?: number; includedMinutes?: number; gameChoice?: string | null };
      const bucket: BookingScope = (TERMINAL as readonly string[]).includes(b.state) || (b.scheduledEndAt <= now && b.state !== 'live') ? 'past'
        : b.state === 'live' || b.scheduledStartAt <= now ? 'current' : 'upcoming';
      const paymentStatus = paymentStatusOf(b.state, factsBy.get(b.venueId)?.get(b.id) ?? ZERO_FACTS);
      return {
        id: b.id, reference: b.reference, state: b.state, bucket, paymentStatus,
        venue: { id: b.venueId, name: r.venueName, timezone: r.timezone },
        station: { label: r.stationLabel, type: r.stationType },
        game: r.gameName ?? (snap.gameChoice === 'other' ? 'Other' : null),
        gameChoice: snap.gameChoice === 'other' ? 'other' as const : null,
        accessories: (snap.accessories ?? []).map((a) => a.name),
        players: b.players,
        startAt: b.scheduledStartAt.toISOString(), endAt: b.scheduledEndAt.toISOString(), durationMinutes: b.reservedMinutes,
        total: { amountMinor: String(r.totalMinor), currency: r.currency.trim() },
        rewardMinutes: snap.rewardMinutes ?? 0, includedMinutes: snap.includedMinutes ?? 0,
        awaitingPayment: b.state === 'pending_payment',
        // The code the customer shows at the desk once the booking is confirmed; staff cannot check in without it.
        checkInCode: b.state === 'confirmed' ? b.checkinCode : null,
        // The bar tab unlocks once staff have checked the customer in.
        barOpen: b.state === 'live',
        awaitingMethod: b.state === 'pending_payment' ? (methodBy.get(b.id) === 'cash' ? 'cash' : 'upi') : null,
        paymentDueAtVenue: b.state === 'confirmed' && (paymentStatus === 'unpaid' || paymentStatus === 'part_paid'),
        canCancel: (OPEN as readonly string[]).includes(b.state) && b.scheduledStartAt > now,
        payBy: holdBy.get(b.id)?.toISOString() ?? null,
        createdAt: b.createdAt.toISOString(),
      };
    });
  }

  async listBookings(p: CustomerPrincipal, q: { scope?: string; cursor?: string; limit?: string }) {
    const scope = (q.scope ?? 'upcoming') as BookingScope;
    if (!BOOKING_SCOPES.includes(scope)) throw new AppException('INVALID_INPUT', 'scope must be upcoming, current or past', { fieldErrors: [{ path: 'scope', message: 'invalid' }] });
    const limit = Math.min(Math.max(Number.parseInt(q.limit ?? '20', 10) || 20, 1), 50);
    const offset = Math.max(Number.parseInt(q.cursor ?? '0', 10) || 0, 0);
    const now = this.clock.now();
    const terminal = inArray(bookings.state, [...TERMINAL]);
    const open = inArray(bookings.state, [...OPEN]);
    const cond = {
      upcoming: and(open, gt(bookings.scheduledStartAt, now)),
      current: or(eq(bookings.state, 'live'), and(open, lte(bookings.scheduledStartAt, now), gt(bookings.scheduledEndAt, now))),
      past: or(terminal, and(open, lte(bookings.scheduledEndAt, now))),
    }[scope];
    const rows = await this.ownedBookingsQuery(p).$dynamic().where(and(inArray(customers.phoneNormalized, phoneVariants(p.phone)), cond))
      .orderBy(scope === 'past' ? desc(bookings.scheduledStartAt) : asc(bookings.scheduledStartAt), asc(bookings.id)).limit(limit + 1).offset(offset);
    const items = await this.decorate(rows.slice(0, limit));
    return { scope, items, nextCursor: rows.length > limit ? String(offset + limit) : null };
  }

  async bookingCounts(p: CustomerPrincipal) {
    const now = this.clock.now();
    const rows = await this.ownedBookingsQuery(p);
    const out = { upcoming: 0, current: 0, past: 0 };
    for (const r of rows) {
      const b = r.b;
      const bucket: BookingScope = (TERMINAL as readonly string[]).includes(b.state) || (b.scheduledEndAt <= now && b.state !== 'live') ? 'past'
        : b.state === 'live' || b.scheduledStartAt <= now ? 'current' : 'upcoming';
      out[bucket]++;
    }
    return out;
  }

  async bookingDetail(p: CustomerPrincipal, id: string) {
    const rows = await this.ownedBookingsQuery(p).$dynamic().where(and(inArray(customers.phoneNormalized, phoneVariants(p.phone)), eq(bookings.id, id))).limit(1);
    if (rows.length === 0) throw new AppException('NOT_FOUND', 'Booking not found');
    return (await this.decorate(rows))[0]!;
  }

  // ------------------------------------------------------------------ bar

  private async ownedBooking(p: CustomerPrincipal, id: string) {
    const [row] = await this.ownedBookingsQuery(p).$dynamic().where(and(inArray(customers.phoneNormalized, phoneVariants(p.phone)), eq(bookings.id, id))).limit(1);
    if (!row) throw new AppException('NOT_FOUND', 'Booking not found');
    return row.b;
  }

  /** The bar for one of the customer's own bookings: the menu while the session is live, and their tab. */
  async barView(p: CustomerPrincipal, id: string) {
    const b = await this.ownedBooking(p, id);
    return this.bar.customerView(await this.venueScope(b.venueId), b);
  }

  /** The customer orders from the menu; it is added to their tab and paid at the desk before the session ends. */
  async barOrder(p: CustomerPrincipal, id: string, raw: unknown) {
    const body = parseInput(customerOrderBody, raw);
    const b = await this.ownedBooking(p, id);
    const venue = await this.venueScope(b.venueId);
    await this.txs.run((tx) => this.bar.placeOrder(tx, venue, p.userId, 'customer', b.id, body.lines));
    return this.bar.customerView(venue, { id: b.id, state: 'live' });
  }

  // ------------------------------------------------------------------ cancellation

  /** Loads a booking the customer owns that can still be cancelled (open and not yet started). */
  private async cancellable(p: CustomerPrincipal, id: string) {
    const [row] = await this.ownedBookingsQuery(p).$dynamic().where(and(inArray(customers.phoneNormalized, phoneVariants(p.phone)), eq(bookings.id, id))).limit(1);
    if (!row) throw new AppException('NOT_FOUND', 'Booking not found');
    if (row.b.state === 'cancelled') return row.b;
    if (!(OPEN as readonly string[]).includes(row.b.state)) throw new AppException('INVALID_TRANSITION', 'This booking can no longer be cancelled');
    if (row.b.scheduledStartAt <= this.clock.now()) throw new AppException('INVALID_TRANSITION', 'This booking has already started. Please speak to the venue.');
    return row.b;
  }

  /** Shows what a cancellation costs before it happens: the fee, the refund and the free hours that come back. Valid for 10 minutes. */
  async cancelPreview(p: CustomerPrincipal, id: string) {
    const b = await this.cancellable(p, id);
    if (b.state === 'cancelled') throw new AppException('INVALID_TRANSITION', 'This booking is already cancelled');
    const venue = await this.venueScope(b.venueId);
    const out = await this.txs.run((tx) => this.bookings.previewCancellation(tx, venue, p.userId, id, {}));
    return {
      previewId: out.previewId, expiresAt: out.expiresAt,
      paid: out.captured, fee: out.fee, refund: out.refund,
      freeHoursReturnedMinutes: out.rewardImpact.releasableMinutes,
      freeHoursExpiredMinutes: out.rewardImpact.expiredMinutes,
      note: Number(out.refund.amountMinor) > 0 ? 'The venue will return your refund to your UPI after you cancel. They may contact you on your registered number.' : Number(out.captured.amountMinor) === 0 ? 'No payment was received for this booking, so nothing is charged.' : 'This cancellation is outside the free window, so no refund is due.',
    };
  }

  /** Cancels using a preview the customer has seen. The refund is started at once and its status is returned. */
  async cancelBooking(p: CustomerPrincipal, id: string, raw: unknown) {
    const body = parseInput(z.strictObject({ previewId: z.uuid(), reason: optionalReason }), raw);
    const b = await this.cancellable(p, id);
    const venue = await this.venueScope(b.venueId);
    if (b.state === 'cancelled') return { booking: await this.bookingDetail(p, id), refund: null };
    const [prev] = await this.db.select({ bookingVersion: cancellationPreviews.bookingVersion }).from(cancellationPreviews)
      .where(and(eq(cancellationPreviews.id, body.previewId), eq(cancellationPreviews.bookingId, id), eq(cancellationPreviews.venueId, venue.id))).limit(1);
    if (!prev) throw new AppException('NOT_FOUND', 'Cancellation preview not found. Review the cancellation again.');
    const out = await this.txs.run((tx) => this.bookings.cancel(tx, venue, p.userId, id, { expectedVersion: prev.bookingVersion, previewId: body.previewId, reason: body.reason ? `Customer: ${body.reason}` : undefined }));
    let refund: ReturnType<typeof cancelRefundBlock> | null;
    if (out.refund && out.refund.refunds.length > 0) {
      // The cancellation committed with its refunds as requested; the payment provider is called now, outside any transaction.
      const rows = await this.intents.settleRefunds(out.refund.refunds.map((r) => r.id));
      refund = cancelRefundBlock(rows, out.refund.requiredMinor, out.refund.feeMinor, venue.currency);
    } else refund = out.refund;
    // Refunds for UPI payments are handed back by the venue, so staff get an open case with the customer's reason and the amount to return.
    const due = refund ? Number(refund.refundedMinor) : 0;
    if (due > 0) {
      await this.db.insert(attentionCases).values({
        venueId: venue.id, bookingId: id, kind: 'other', dedupeKey: `customer_refund:${id}`,
        reason: `Customer cancelled ${b.reference}. Refund due: ${venue.currency} ${(due / 100).toFixed(2)} to ${p.name} (${p.phone}). Reason: ${body.reason ?? 'not given'}`,
      }).onConflictDoNothing();
    }
    return {
      booking: await this.bookingDetail(p, id),
      refund: refund && { state: refund.state, refunded: { amountMinor: refund.refundedMinor, currency: venue.currency }, fee: { amountMinor: refund.feeMinor, currency: venue.currency } },
    };
  }

  // ------------------------------------------------------------------ loyalty / memberships

  /** Venues where this phone already has a customer record (that is where balances and memberships live). */
  private async customerVenues(p: CustomerPrincipal) {
    const rows = await this.db
      .select({ customerId: customers.id, venueId: venues.id, orgId: venues.orgId, name: venues.name, timezone: venues.timezone, currency: venues.currency })
      .from(customers).innerJoin(venues, eq(venues.id, customers.venueId))
      .where(and(inArray(customers.phoneNormalized, phoneVariants(p.phone)), isNull(customers.deletedAt), eq(venues.active, true), isNull(venues.deletedAt)))
      .orderBy(asc(venues.name), asc(customers.createdAt));
    const seen = new Set<string>();
    return rows.filter((r) => (seen.has(r.venueId) ? false : (seen.add(r.venueId), true)))
      .map((r) => ({ customerId: r.customerId, venue: { id: r.venueId, orgId: r.orgId, name: r.name, timezone: r.timezone, currency: r.currency.trim() } }));
  }

  async loyaltySummary(p: CustomerPrincipal) {
    const mine = await this.customerVenues(p);
    const venuesOut = [];
    for (const m of mine) {
      const r = await this.loyalty.listRewards(this.db, m.venue, m.customerId);
      venuesOut.push({
        venue: { id: m.venue.id, name: m.venue.name },
        availableMinutes: r.balances.availableMinutes, reservedMinutes: r.balances.reservedMinutes,
        grants: r.grants.filter((g) => !g.expired && g.availableMinutes > 0).map((g) => ({ id: g.id, availableMinutes: g.availableMinutes, expiresAt: g.expiresAt })),
        pools: r.pools,
      });
    }
    return { totalAvailableMinutes: venuesOut.reduce((s, v) => s + v.availableMinutes, 0), venues: venuesOut };
  }

  async loyaltyLedger(p: CustomerPrincipal, venueId: string, q: { cursor?: string; limit?: string }) {
    const m = (await this.customerVenues(p)).find((x) => x.venue.id === venueId);
    if (!m) return { items: [], nextCursor: null };
    const l = await this.loyalty.listLedger(this.db, m.venue, m.customerId, q);
    return { items: l.items.map(({ idempotencyKey: _k, ...rest }) => rest), nextCursor: l.nextCursor };
  }

  async membershipsSummary(p: CustomerPrincipal) {
    const mine = await this.customerVenues(p);
    const all = (await this.listVenues()).items;
    const out = [];
    for (const v of all) {
      const venue: VenueScope = { id: v.id, orgId: mine.find((m) => m.venue.id === v.id)?.venue.orgId ?? (await this.venueScope(v.id)).orgId, timezone: v.timezone, currency: v.currency.trim() };
      const own = mine.find((m) => m.venue.id === v.id);
      const held = own ? (await this.memberships.listCustomerMemberships(venue, own.customerId, { limit: 50 })).items : [];
      const plans = (await this.memberships.listPlans(venue, { status: 'active', limit: 50 })).items.filter((pl) => !pl.isDefault && pl.active);
      out.push({
        venue: { id: v.id, name: v.name },
        memberships: held.filter((h) => !h.isDefaultPlan && h.state !== 'cancelled').map((h) => ({
          id: h.id, planName: h.planName, state: h.state, startsAt: h.startsAt, endsAt: h.endsAt, expiringToday: h.expiringToday, priceMinor: h.priceMinor, currency: h.priceCurrency,
        })),
        plans: plans.map((pl) => ({
          id: pl.id, name: pl.name, priceMinor: pl.priceMinor, currency: venue.currency, validityDays: pl.validityDays, renewable: pl.renewable,
          benefits: pl.rules.filter((r) => r.enabled).map((r) => ({ kind: r.ruleKind, name: r.name })),
        })),
      });
    }
    return { venues: out };
  }
}
