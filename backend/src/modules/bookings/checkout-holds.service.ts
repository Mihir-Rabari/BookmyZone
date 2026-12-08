import { Injectable } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { parseInput } from '../../common/zod-body';
import type { VenueScope } from '../../common/auth/principal';
import { ClockService } from '../../common/clock';
import { pgCode, type Tx } from '../../common/db/tx';
import { AppException } from '../../common/errors/app-exception';
import { bookings, checkoutHolds, customers, quotes } from '../../db/schema';
import { ConfigService } from '../config/config.service';
import { BookingContextService } from './booking-context.service';

const releaseBody = z.strictObject({ holdId: z.uuid().optional() });

/**
 * The checkout hold, kept apart from the quote. A quote only prices a booking and blocks nothing; the hold is created explicitly when the
 * person reaches the checkout (review) screen and ends when they release it, book, or the timer (hold policy, default 7 minutes) runs out.
 * One unreleased hold per customer per venue: a new hold replaces the previous one (partial unique index checkout_holds_one_active_uq).
 */
@Injectable()
export class CheckoutHoldsService {
  constructor(private readonly ctx: BookingContextService, private readonly config: ConfigService, private readonly clock: ClockService) {}

  /** `ownerCustomerId`: set for the customer API (a customer can only hold their own quote); null for staff. */
  async hold(tx: Tx, venue: VenueScope, quoteId: string, ownerCustomerId: string | null) {
    const now = this.clock.now();
    const [q] = await tx.select().from(quotes).where(and(eq(quotes.venueId, venue.id), eq(quotes.id, quoteId))).limit(1);
    if (!q || (ownerCustomerId && q.customerId !== ownerCustomerId)) throw new AppException('NOT_FOUND', 'Quote not found');
    if (q.expiresAt <= now) throw new AppException('INVALID_INPUT', 'The quote has expired; request a new quote', { fieldErrors: [{ path: 'quoteId', message: 'quote expired', code: 'quote_expired' }] });
    const [used] = await tx.select({ id: bookings.id }).from(bookings).where(eq(bookings.quoteId, q.id)).limit(1);
    if (used) throw new AppException('INVALID_TRANSITION', 'This quote was already used for a booking', { details: { bookingId: used.id } });

    // One customer at a time: serializes a customer's own hold changes (the unique index is the backstop).
    await tx.select({ id: customers.id }).from(customers).where(and(eq(customers.venueId, venue.id), eq(customers.id, q.customerId))).for('no key update');
    const [mine] = await tx.select().from(checkoutHolds).where(and(eq(checkoutHolds.venueId, venue.id), eq(checkoutHolds.quoteId, q.id), isNull(checkoutHolds.releasedAt))).limit(1);
    if (mine && mine.expiresAt > now) return this.out(mine);

    const res = await this.ctx.loadResources(tx, venue.id, { stationId: q.stationId, bundleId: q.bundleId, gameId: q.gameId, accessoryIds: q.accessoryIds as string[] });
    const endAt = new Date(q.startAt.getTime() + q.durationMinutes * 60_000);
    const memberIds = res.members.map((m) => m.id).sort();
    for (const id of memberIds) await this.ctx.lockStation(tx, venue.id, id); // serialize holders of the same station
    for (const id of memberIds) {
      if ((await this.ctx.stationBusy(tx, id, q.startAt, endAt)).length) throw new AppException('STATION_CONFLICT', 'The station is already reserved or under maintenance for part of this interval');
    }
    await this.ctx.assertNoCheckoutHold(tx, venue.id, memberIds, q.startAt, endAt, q.customerId);

    const rules = await this.config.effectiveRules(venue.id, now, tx);
    await this.ctx.releaseCheckoutHolds(tx, venue.id, { customerId: q.customerId }); // a new hold replaces the previous one
    try {
      const [h] = await tx.insert(checkoutHolds).values({ orgId: venue.orgId, venueId: venue.id, quoteId: q.id, customerId: q.customerId, expiresAt: new Date(now.getTime() + rules.hold.holdMinutes * 60_000) }).returning();
      return this.out(h!);
    } catch (e) {
      if (pgCode(e) === '23505') throw new AppException('STATION_CONFLICT', 'You already have a checkout in progress; try again');
      throw e;
    }
  }

  /** `raw.holdId` (optional) releases just that hold: a late release of an older hold never frees a newer one on the same quote. */
  async release(tx: Tx, venue: VenueScope, quoteId: string, ownerCustomerId: string | null, raw: unknown = {}) {
    const b = parseInput(releaseBody, raw ?? {});
    if (ownerCustomerId) {
      const [q] = await tx.select({ id: quotes.id }).from(quotes).where(and(eq(quotes.venueId, venue.id), eq(quotes.id, quoteId), eq(quotes.customerId, ownerCustomerId))).limit(1);
      if (!q) return { quoteId, released: false };
    }
    const n = await this.ctx.releaseCheckoutHolds(tx, venue.id, { quoteId, holdId: b.holdId });
    return { quoteId, released: n > 0 };
  }

  private out(h: typeof checkoutHolds.$inferSelect) {
    return { quoteId: h.quoteId, holdId: h.id, expiresAt: h.expiresAt.toISOString() };
  }
}
