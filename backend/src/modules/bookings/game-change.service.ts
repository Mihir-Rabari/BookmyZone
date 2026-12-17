import { Inject, Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { VenueScope } from '../../common/auth/principal';
import { ClockService } from '../../common/clock';
import type { Tx } from '../../common/db/tx';
import { AppException } from '../../common/errors/app-exception';
import { assertVersion } from '../../common/version';
import { optionalReason, parseInput } from '../../common/zod-body';
import { DB, type Database } from '../../db/db.module';
import { bookingCharges, bookings, games, invoices, sessions } from '../../db/schema';
import { AuditService } from '../audit/audit.service';
import { DuesService } from '../billing/dues.service';
import { InvoicesService } from '../billing/invoices.service';
import { ConfigService } from '../config/config.service';
import { priceBooking } from '../pricing/engine';
import { BookingContextService, type Reader } from './booking-context.service';
import { BookingsService } from './bookings.service';
import { gameChoiceOf } from './game-choice';
import { moneyOut } from './money';

type BookingRow = typeof bookings.$inferSelect;
type SessionRow = typeof sessions.$inferSelect;
type ChargeRow = typeof bookingCharges.$inferSelect;

/** The tariff prices half hours, so the remaining time is priced rounded up to whole 30 minute steps (never more than the booked time). */
const PRICING_STEP_MINUTES = 30;

const target = {
  gameId: z.uuid().optional(),
  gameChoice: z.literal('other').optional(),
  otherGameName: z.string().trim().min(1).max(80).optional(),
};
const oneTarget = (b: { gameId?: string; gameChoice?: string; otherGameName?: string }) => (b.gameId !== undefined) !== (b.gameChoice !== undefined) && !(b.gameId !== undefined && b.otherGameName !== undefined);
const oneTargetIssue = { path: ['gameId'], message: 'choose a game, or Other (with an optional name), not both' };

export const changeGamePreviewBody = z.strictObject(target).refine(oneTarget, oneTargetIssue);
export const changeGameBody = z.strictObject({ ...target, expectedVersion: z.number().int().min(1), reason: optionalReason }).refine(oneTarget, oneTargetIssue);

/** The game of a booking as the desk sees it: a catalogue game, "Other" (priced at the plain station rate) or none. */
interface GameRef { kind: 'game' | 'other' | 'none'; id: string | null; name: string | null }

interface GameChangePlan {
  from: GameRef;
  to: GameRef;
  /** Minutes of the booked window that are still ahead (0 when the session is past its end) and the minutes the difference is priced for. */
  remainingMinutes: number;
  pricedMinutes: number;
  fromMinor: number;
  toMinor: number;
  differenceMinor: number;
  tariffVersionId: string | null;
  fromLines: unknown;
  toLines: unknown;
}

/**
 * Changing the game of a running session. The minutes already played keep the old game's rate; only the booked time that is still ahead is
 * re-priced: the charge is price(new game, remaining) - price(old game, remaining), both at the tariff in force now with the booking's station
 * or bundle, accessories and players. It goes through the append-only booking_charges ledger like an extension (a positive difference gets a
 * supplementary invoice, a negative one a credit note), so billed = quote total + SUM(charges) stays the one rule. "Other" is priced at the plain
 * station rate (no game line). A zero difference changes the game and writes no charge or document.
 */
@Injectable()
export class GameChangeService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly ctx: BookingContextService,
    private readonly config: ConfigService,
    private readonly clock: ClockService,
    private readonly audit: AuditService,
    private readonly invoices: InvoicesService,
    private readonly dues: DuesService,
    private readonly bookingsSvc: BookingsService,
  ) {}

  /** What the booking is playing now: the latest game change wins over the original quote ("Other" lives in the quote, or in a later change). */
  async currentGame(r: Reader, venue: VenueScope, b: BookingRow): Promise<GameRef> {
    if (b.gameId) {
      const [g] = await r.select({ name: games.name }).from(games).where(and(eq(games.venueId, venue.id), eq(games.id, b.gameId))).limit(1);
      return { kind: 'game', id: b.gameId, name: g?.name ?? null };
    }
    const choice = await gameChoiceOf(r, venue.id, b);
    return choice ? { kind: 'other', id: null, name: choice.name ?? 'Other' } : { kind: 'none', id: null, name: null };
  }

  private async liveSession(r: Reader, venue: VenueScope, sessionId: string): Promise<{ s: SessionRow; b: BookingRow }> {
    const [s] = await r.select().from(sessions).where(and(eq(sessions.venueId, venue.id), eq(sessions.id, sessionId))).limit(1);
    if (!s) throw new AppException('NOT_FOUND', 'Session not found');
    const [b] = await r.select().from(bookings).where(and(eq(bookings.venueId, venue.id), eq(bookings.id, s.bookingId))).limit(1);
    if (!b) throw new AppException('NOT_FOUND', 'Booking not found');
    return { s, b };
  }

  /** Reads only; the commit calls it again under the booking lock. Throws when the game cannot be changed (not live, same game, not playable on the station). */
  async plan(r: Reader, venue: VenueScope, s: SessionRow, b: BookingRow, body: { gameId?: string; gameChoice?: 'other'; otherGameName?: string }): Promise<GameChangePlan> {
    if (s.state !== 'live' || b.state !== 'live') throw new AppException('INVALID_TRANSITION', 'The game can only be changed while the session is running');
    const now = this.clock.now();
    const from = await this.currentGame(r, venue, b);
    // loadResources is the one compatibility check: active game, playable on every station of the booking, accessory rules of the game.
    const res = await this.ctx.loadResources(r, venue.id, { stationId: b.stationId, bundleId: b.bundleId, gameId: body.gameId ?? null, accessoryIds: b.accessoryIds as string[] });
    const to: GameRef = res.game ? { kind: 'game', id: res.game.id, name: res.game.name } : { kind: 'other', id: null, name: body.otherGameName ?? 'Other' };
    if (to.kind === 'game' && from.id === to.id) throw new AppException('INVALID_INPUT', 'The session is already playing this game', { fieldErrors: [{ path: 'gameId', message: 'already the current game', code: 'same_game' }] });
    if (to.kind === 'other' && from.kind === 'other' && (from.name ?? 'Other') === to.name) throw new AppException('INVALID_INPUT', 'The session is already playing Other', { fieldErrors: [{ path: 'gameChoice', message: 'already the current game', code: 'same_game' }] });

    const remainingMs = b.scheduledEndAt.getTime() - now.getTime();
    const remainingMinutes = Math.max(0, Math.min(b.reservedMinutes, Math.ceil(remainingMs / 60_000)));
    const pricedMinutes = Math.min(Math.ceil(remainingMinutes / PRICING_STEP_MINUTES) * PRICING_STEP_MINUTES, Math.ceil(b.reservedMinutes / PRICING_STEP_MINUTES) * PRICING_STEP_MINUTES);
    const tariff = await this.config.effectiveTariff(venue.id, now, r);
    let oldMode: 'free' | 'addon' | 'own' | null = null;
    if (from.id) {
      const [og] = await r.select({ mode: games.pricingMode }).from(games).where(and(eq(games.venueId, venue.id), eq(games.id, from.id))).limit(1);
      oldMode = og?.mode ?? null;
    }
    const priceOf = (gameId: string | null, gameMode: 'free' | 'addon' | 'own' | null) => {
      if (pricedMinutes === 0) return { totalMinor: 0, lines: [] as unknown[] };
      const p = priceBooking({
        stationId: res.station.id, stationTypeId: res.station.typeId, gameId, gameMode,
        bundle: res.bundle ? { id: res.bundle.id, ratePerHourMinor: Number(res.bundle.ratePerHourMinor), halfHourPriceMinor: res.bundle.halfHourPriceMinor === null ? null : Number(res.bundle.halfHourPriceMinor) } : null,
        accessories: res.accessories.map((a) => ({ id: a.id, mode: a.pricingMode })), players: b.players, durationMinutes: pricedMinutes, tariff: tariff?.lines ?? [],
      });
      return { totalMinor: p.totalMinor, lines: p.lines as unknown[] };
    };
    const oldPrice = priceOf(from.id, oldMode);
    const newPrice = priceOf(res.game?.id ?? null, res.game?.pricingMode ?? null);
    return { from, to, remainingMinutes, pricedMinutes, fromMinor: oldPrice.totalMinor, toMinor: newPrice.totalMinor, differenceMinor: newPrice.totalMinor - oldPrice.totalMinor, tariffVersionId: tariff?.id ?? null, fromLines: oldPrice.lines, toLines: newPrice.lines };
  }

  async preview(venue: VenueScope, sessionId: string, raw: unknown) {
    const body = parseInput(changeGamePreviewBody, raw);
    const { s, b } = await this.liveSession(this.db, venue, sessionId);
    const p = await this.plan(this.db, venue, s, b, body);
    const cur = (n: number) => moneyOut(n, venue.currency);
    return {
      sessionId: s.id, bookingId: b.id, from: p.from, to: p.to, remainingMinutes: p.remainingMinutes, pricedMinutes: p.pricedMinutes,
      fromPrice: cur(p.fromMinor), toPrice: cur(p.toMinor), difference: cur(p.differenceMinor), documentKind: p.differenceMinor > 0 ? 'supplementary_invoice' as const : p.differenceMinor < 0 ? 'credit_note' as const : null,
    };
  }

  async change(tx: Tx, venue: VenueScope, actor: string, sessionId: string, idemKey: string, raw: unknown) {
    const body = parseInput(changeGameBody, raw);
    const [s] = await tx.select().from(sessions).where(and(eq(sessions.venueId, venue.id), eq(sessions.id, sessionId))).limit(1).for('update');
    if (!s) throw new AppException('NOT_FOUND', 'Session not found');
    const b0 = await this.bookingsSvc.lockBooking(tx, venue.id, s.bookingId);
    const key = `game_change:${s.id}:${idemKey}`;
    // A replay of the same request (same key) answers with what was done; it never charges twice.
    const [prev] = await tx.select().from(bookingCharges).where(and(eq(bookingCharges.venueId, venue.id), eq(bookingCharges.idempotencyKey, key))).limit(1);
    if (prev) return this.out(tx, venue, b0, prev, true, await this.currentGame(tx, venue, b0), null);
    assertVersion(Number(s.version), body.expectedVersion, 'session');
    const p = await this.plan(tx, venue, s, b0, body);
    const now = this.clock.now();

    const provenance = {
      from: p.from, to: p.to, tariffVersionId: p.tariffVersionId, remainingMinutes: p.remainingMinutes, pricedMinutes: p.pricedMinutes, at: now.toISOString(),
      method: 'new_game_price_minus_old_game_price_for_remaining_minutes', fromMinor: p.fromMinor, toMinor: p.toMinor, fromLines: p.fromLines, toLines: p.toLines, players: b0.players, bundleId: b0.bundleId,
    };
    let charge: ChargeRow | null = null;
    if (p.differenceMinor !== 0) {
      [charge = null] = await tx.insert(bookingCharges).values({
        orgId: venue.orgId, venueId: venue.id, bookingId: b0.id, kind: 'game_change', minutes: p.pricedMinutes, amountMinor: p.differenceMinor, currency: venue.currency, reason: body.reason ?? null, createdBy: actor, idempotencyKey: key, provenance,
      }).returning();
    }
    const [ub] = await tx.update(bookings).set({ gameId: p.to.id, version: sql`${bookings.version} + 1`, updatedAt: now }).where(eq(bookings.id, b0.id)).returning();
    await tx.update(sessions).set({ version: sql`${sessions.version} + 1`, updatedAt: now }).where(eq(sessions.id, s.id));
    if (charge) {
      await this.invoices.issueChargeDocument(tx, venue, actor, charge);
      await this.dues.syncAttention(tx, venue.id, b0.id, actor);
    }
    // The audit event is the record of which game was played before (the booking row only holds the current one), and where "Other" was typed.
    await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'booking.game_changed', entityType: 'booking', entityId: b0.id, reason: body.reason ?? null,
      before: { gameId: b0.gameId, game: p.from }, after: { gameId: ub!.gameId, game: p.to, gameChoice: p.to.kind === 'other' ? 'other' : null, otherGameName: p.to.kind === 'other' ? p.to.name : null, differenceMinor: p.differenceMinor, remainingMinutes: p.remainingMinutes, chargeId: charge?.id ?? null, sessionId: s.id } }, tx);
    return this.out(tx, venue, ub!, charge, false, p.to, p);
  }

  private async out(tx: Tx, venue: VenueScope, b: BookingRow, charge: ChargeRow | null, replayed: boolean, game: GameRef, p: GameChangePlan | null) {
    const booking = await this.bookingsSvc.serialize(tx, venue, b);
    const [doc] = charge ? await tx.select({ id: invoices.id, number: invoices.number }).from(invoices).where(and(eq(invoices.venueId, venue.id), eq(invoices.chargeId, charge.id))).limit(1) : [];
    const prov = (charge?.provenance ?? null) as { from?: GameRef; to?: GameRef } | null;
    return {
      booking, session: booking.session, replayed, game,
      change: { from: p?.from ?? prov?.from ?? null, to: p?.to ?? prov?.to ?? game, remainingMinutes: p?.remainingMinutes ?? null },
      charge: charge ? { id: charge.id, kind: charge.kind, minutes: charge.minutes, amount: moneyOut(Number(charge.amountMinor), venue.currency), documentId: doc?.id ?? null, documentNumber: doc?.number ?? null } : null,
    };
  }
}
