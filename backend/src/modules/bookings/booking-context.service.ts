import { Injectable } from '@nestjs/common';
import { and, eq, gt, inArray, isNull, lt, ne, sql } from 'drizzle-orm';
import type { VenueScope } from '../../common/auth/principal';
import { ClockService } from '../../common/clock';
import { pgCode, type Tx } from '../../common/db/tx';
import { AppException } from '../../common/errors/app-exception';
import { withinOpeningHours } from '../../common/time';
import type { Database } from '../../db/db.module';
import {
  accessories, accessoryAllocations, accessoryStation, bookings, bundleStations, bundles, checkoutHolds, gameAccessory, gameStation, games, quotes, stationAllocations, stationTypes, stations,
} from '../../db/schema';
import { ConfigService } from '../config/config.service';
import { durationDetails, isDurationAllowed, type EffectiveRules } from '../config/policy-schemas';
import { peakUsage, type StockAllocation } from './stock';

export type Reader = Pick<Database, 'select'>;
export type StationRow = typeof stations.$inferSelect;
export type GameRow = typeof games.$inferSelect;
export type AccessoryRow = typeof accessories.$inferSelect;

export type BundleRow = typeof bundles.$inferSelect;

export interface SlotRequest {
  /** Required unless bundleId is given (then the bundle's anchor station is used). */
  stationId?: string | null;
  bundleId?: string | null;
  gameId?: string | null;
  /** 'other': the customer plays something else or will switch during the session. Satisfies requireGame with no gameId and prices at the plain station rate. */
  gameChoice?: 'other' | null;
  accessoryId?: string | null;
  /** All accessories of the booking; takes precedence over accessoryId. */
  accessoryIds?: string[] | null;
  players: number;
  startAt: Date;
  durationMinutes: number;
}
export interface RuleOptions {
  /** Staff walk-in: no online lead time and no slot alignment. */
  walkIn?: boolean;
  /** Skip the lead-time and slot alignment entirely (shift/adjust by an admin). */
  admin?: boolean;
}
export interface ValidatedContext {
  /** The station (or, for a bundle, its anchor station = first member by id). */
  station: StationRow;
  bundle: BundleRow | null;
  /** Every station the booking occupies (one for a plain booking, all members for a bundle). */
  members: StationRow[];
  game: GameRow | null;
  accessory: AccessoryRow | null;
  accessories: AccessoryRow[];
  rules: EffectiveRules;
  endAt: Date;
}

export const LIVE_STATES = ['pending_payment', 'confirmed', 'live', 'released_attention'] as const;
const WALK_IN_PAST_TOLERANCE_MS = 5 * 60_000;

@Injectable()
export class BookingContextService {
  constructor(private readonly config: ConfigService, private readonly clock: ClockService) {}

  async loadResources(r: Reader, venueId: string, ids: { stationId?: string | null; bundleId?: string | null; gameId?: string | null; accessoryId?: string | null; accessoryIds?: string[] | null }) {
    const loadStation = async (stationId: string): Promise<StationRow> => {
      const [row] = await r
        .select({ s: stations, typeActive: stationTypes.active, typeDeleted: stationTypes.deletedAt })
        .from(stations)
        .innerJoin(stationTypes, and(eq(stationTypes.venueId, stations.venueId), eq(stationTypes.id, stations.typeId)))
        .where(and(eq(stations.venueId, venueId), eq(stations.id, stationId)))
        .limit(1);
      if (!row) throw new AppException('NOT_FOUND', 'Station not found');
      if (!row.s.active || row.s.deletedAt || !row.typeActive || row.typeDeleted) throw new AppException('RESOURCE_INACTIVE', 'Station is inactive or archived');
      return row.s;
    };
    let bundle: BundleRow | null = null;
    let members: StationRow[];
    if (ids.bundleId) {
      [bundle = null] = await r.select().from(bundles).where(and(eq(bundles.venueId, venueId), eq(bundles.id, ids.bundleId))).limit(1).for('share'); // held to commit in a write transaction: a concurrent bundle edit (no key update) waits for the booking
      if (!bundle) throw new AppException('NOT_FOUND', 'Bundle not found');
      if (!bundle.active || bundle.deletedAt) throw new AppException('RESOURCE_INACTIVE', 'Bundle is inactive or archived');
      const memberIds = (await r.select({ s: bundleStations.stationId }).from(bundleStations).where(eq(bundleStations.bundleId, bundle.id))).map((x) => x.s).sort();
      if (memberIds.length < 2) throw new AppException('INVALID_CONFIG', 'A bundle needs at least two stations');
      members = [];
      for (const id of memberIds) members.push(await loadStation(id));
    } else {
      if (!ids.stationId) throw new AppException('INVALID_INPUT', 'stationId or bundleId is required', { fieldErrors: [{ path: 'stationId', message: 'required', code: 'required' }] });
      members = [await loadStation(ids.stationId)];
    }
    const station = members[0]!;
    let game: GameRow | null = null;
    if (ids.gameId) {
      [game = null] = await r.select().from(games).where(and(eq(games.venueId, venueId), eq(games.id, ids.gameId))).limit(1);
      if (!game) throw new AppException('NOT_FOUND', 'Game not found');
      if (!game.active || game.deletedAt) throw new AppException('RESOURCE_INACTIVE', 'Game is inactive or archived');
      for (const m of members) {
        const [link] = await r.select({ id: gameStation.id }).from(gameStation).where(and(eq(gameStation.gameId, game.id), eq(gameStation.stationId, m.id))).limit(1);
        if (!link) throw new AppException('INCOMPATIBLE_GAME', 'This game cannot be played on the selected station');
      }
    }
    const accIds = ids.accessoryIds ?? (ids.accessoryId ? [ids.accessoryId] : []);
    if (new Set(accIds).size !== accIds.length) throw new AppException('INVALID_INPUT', 'An accessory can only be added once', { fieldErrors: [{ path: 'accessoryIds', message: 'duplicate accessory', code: 'duplicate' }] });
    if (bundle && accIds.length && !bundle.allowAccessory) throw new AppException('INCOMPATIBLE_ACCESSORY', 'This bundle does not allow accessories');
    // A game that lists accessories only works with those; one that lists none accepts any accessory that fits the station.
    const gameAccessoryIds = game ? (await r.select({ a: gameAccessory.accessoryId }).from(gameAccessory).where(and(eq(gameAccessory.venueId, venueId), eq(gameAccessory.gameId, game.id)))).map((x) => x.a) : [];
    // A VR or wheel title is only playable with its headset or wheel: a booking for it must carry one of its accessories.
    if (game && gameAccessoryIds.length && !accIds.some((a) => gameAccessoryIds.includes(a))) {
      throw new AppException('INCOMPATIBLE_ACCESSORY', 'This game needs its accessory (VR headset or racing wheel) added to the booking', { fieldErrors: [{ path: 'accessoryIds', message: 'this game requires one of its accessories', code: 'required' }] });
    }
    const accs: AccessoryRow[] = [];
    for (const accId of accIds) {
      if (gameAccessoryIds.length && !gameAccessoryIds.includes(accId)) throw new AppException('INCOMPATIBLE_ACCESSORY', 'This accessory does not work with the selected game', { fieldErrors: [{ path: 'accessoryIds', message: 'not compatible with the game', code: 'incompatible' }] });
      const [accessory = null] = await r.select().from(accessories).where(and(eq(accessories.venueId, venueId), eq(accessories.id, accId))).limit(1);
      if (!accessory) throw new AppException('NOT_FOUND', 'Accessory not found');
      if (!accessory.active || accessory.deletedAt) throw new AppException('RESOURCE_INACTIVE', 'Accessory is inactive or archived');
      for (const m of members) {
        const [link] = await r.select({ id: accessoryStation.id }).from(accessoryStation).where(and(eq(accessoryStation.accessoryId, accessory.id), eq(accessoryStation.stationId, m.id))).limit(1);
        if (!link) throw new AppException('INCOMPATIBLE_ACCESSORY', 'This accessory cannot be used with the selected station');
      }
      accs.push(accessory);
    }
    return { station, bundle, members, game, accessory: accs[0] ?? null, accessories: accs };
  }

  /** All booking-time rules except availability: counts, durations, alignment, lead time, horizon and opening hours. */
  async validate(r: Reader, venue: VenueScope, req: SlotRequest, opts: RuleOptions = {}): Promise<ValidatedContext> {
    const now = this.clock.now();
    const rules = await this.config.effectiveRules(venue.id, now, r);
    const rb = rules.booking_rules;
    // A game is part of every new booking (venue setting, on by default). Staff changing an existing booking (admin) are exempt: bookings made without a game stay valid.
    if (rb.requireGame && !opts.admin && !req.gameId && req.gameChoice !== 'other') {
      throw new AppException('INVALID_INPUT', 'Choose a game', { fieldErrors: [{ path: 'gameId', message: 'Choose a game', code: 'game_required' }] });
    }
    const res = await this.loadResources(r, venue.id, req);
    if (!isDurationAllowed(rb, req.durationMinutes)) {
      throw new AppException('INVALID_DURATION', rb.allowedDurationsMinutes || rb.minDurationMinutes !== undefined || rb.maxDurationMinutes !== undefined ? `Duration is not one of the supported durations (${rb.allowedDurationsMinutes?.join(', ') ?? 'within the configured bounds'} minutes)` : `Duration must be a positive multiple of ${rb.slotIntervalMinutes} minutes`, { details: durationDetails(rb) });
    }
    if (res.bundle) {
      if (req.players !== res.bundle.playerCount) throw new AppException('PLAYERS_NOT_SUPPORTED', `This bundle is for exactly ${res.bundle.playerCount} players`, { details: { playerCount: res.bundle.playerCount } });
    } else if (!Number.isInteger(req.players) || req.players < 1 || req.players > res.station.maxPlayers) {
      throw new AppException('INVALID_PLAYER_COUNT', `Player count must be between 1 and ${res.station.maxPlayers}`, { details: { maxPlayers: res.station.maxPlayers } });
    }
    if (!opts.admin && res.accessories.length > rb.maxAccessoriesPerBooking) {
      throw new AppException('ACCESSORY_LIMIT', `At most ${rb.maxAccessoriesPerBooking} accessories can be added to one booking`, { details: { maxAccessoriesPerBooking: rb.maxAccessoriesPerBooking } });
    }
    const start = req.startAt;
    const endAt = new Date(start.getTime() + req.durationMinutes * 60_000);
    if (!opts.admin) {
      if (!opts.walkIn) {
        if (Math.floor(start.getTime() / 60_000) % rb.slotIntervalMinutes !== 0) {
          throw new AppException('INVALID_INTERVAL', `Start must fall on a ${rb.slotIntervalMinutes}-minute boundary`, { details: { reason: 'slot_alignment' } });
        }
        if (start.getTime() < now.getTime() + rb.leadTimeMinutes * 60_000) {
          throw new AppException('INVALID_INTERVAL', `Online bookings must start at least ${rb.leadTimeMinutes} minutes from now`, { details: { reason: 'lead_time', leadTimeMinutes: rb.leadTimeMinutes } });
        }
      } else if (start.getTime() < now.getTime() - WALK_IN_PAST_TOLERANCE_MS) {
        throw new AppException('INVALID_INTERVAL', 'Walk-in start cannot be in the past', { details: { reason: 'past_start' } });
      }
    }
    if (start.getTime() > now.getTime() + rb.horizonDays * 86_400_000) {
      throw new AppException('INVALID_INTERVAL', `Bookings can be made at most ${rb.horizonDays} days ahead`, { details: { reason: 'horizon' } });
    }
    const sched = await this.config.effectiveSchedule(venue.id, now, r);
    if (sched && !withinOpeningHours(sched.schedule, venue.timezone, start, endAt)) {
      throw new AppException('OUTSIDE_WORKING_HOURS', 'The whole interval must fall within venue opening hours');
    }
    return { ...res, rules, endAt };
  }

  /**
   * Checkout holds: while a customer is on the checkout (review) screen their quote keeps its station and slot reserved for them until the hold
   * policy window (default 7 minutes) ends, they release it, or they book. Everyone else sees the slot as busy meanwhile. A quote alone holds nothing.
   */
  async checkoutHolds(r: Reader, venueId: string, stationIds: string[], from: Date, to: Date, excludeCustomerId?: string) {
    if (!stationIds.length) return [];
    return r
      .select({ quoteId: quotes.id, stationId: quotes.stationId, customerId: checkoutHolds.customerId, startAt: quotes.startAt, endAt: sql<Date>`${quotes.startAt} + (${quotes.durationMinutes} * interval '1 minute')`.mapWith((v) => new Date(v as string)), expiresAt: checkoutHolds.expiresAt })
      .from(checkoutHolds)
      .innerJoin(quotes, and(eq(quotes.venueId, checkoutHolds.venueId), eq(quotes.id, checkoutHolds.quoteId)))
      .where(and(eq(checkoutHolds.venueId, venueId), isNull(checkoutHolds.releasedAt), gt(checkoutHolds.expiresAt, this.clock.now()), inArray(quotes.stationId, stationIds), lt(quotes.startAt, to),
        sql`${quotes.startAt} + (${quotes.durationMinutes} * interval '1 minute') > ${from}`,
        sql`not exists (select 1 from bookings bk where bk.quote_id = ${quotes.id})`,
        excludeCustomerId ? ne(checkoutHolds.customerId, excludeCustomerId) : undefined));
  }

  /** Releases the unreleased hold(s) on one quote, or every unreleased hold of one customer (expired ones included: they are only bookkeeping). */
  async releaseCheckoutHolds(tx: Tx, venueId: string, by: { quoteId: string; holdId?: string } | { customerId: string }): Promise<number> {
    const rows = await tx.update(checkoutHolds).set({ releasedAt: this.clock.now() })
      .where(and(eq(checkoutHolds.venueId, venueId), isNull(checkoutHolds.releasedAt), 'quoteId' in by ? and(eq(checkoutHolds.quoteId, by.quoteId), by.holdId ? eq(checkoutHolds.id, by.holdId) : undefined) : eq(checkoutHolds.customerId, by.customerId)))
      .returning({ id: checkoutHolds.id });
    return rows.length;
  }

  async assertNoCheckoutHold(r: Reader, venueId: string, stationIds: string[], from: Date, to: Date, customerId: string): Promise<void> {
    const [h] = await this.checkoutHolds(r, venueId, stationIds, from, to, customerId);
    if (h) throw new AppException('STATION_CONFLICT', 'Another customer is checking out this slot right now. It frees up if they do not finish; try again shortly', { details: { heldUntil: h.expiresAt.toISOString(), reason: 'checkout_hold' } });
  }

  /** Active allocations (bookings and maintenance) on a station that overlap [from,to). */
  async stationBusy(r: Reader, stationId: string, from: Date, to: Date, excludeBookingId?: string) {
    return r
      .select({ startAt: stationAllocations.startAt, endAt: stationAllocations.endAt, bookingId: stationAllocations.bookingId, maintenanceId: stationAllocations.maintenanceId })
      .from(stationAllocations)
      .where(and(eq(stationAllocations.stationId, stationId), eq(stationAllocations.active, true), lt(stationAllocations.startAt, to), gt(stationAllocations.endAt, from),
        excludeBookingId ? sql`${stationAllocations.bookingId} is distinct from ${excludeBookingId}` : undefined));
  }

  async accessoryAllocs(r: Reader, accessoryId: string, from: Date, to: Date, excludeBookingId?: string): Promise<StockAllocation[]> {
    return r
      .select({ startAt: accessoryAllocations.startAt, endAt: accessoryAllocations.endAt, qty: accessoryAllocations.qty })
      .from(accessoryAllocations)
      .where(and(eq(accessoryAllocations.accessoryId, accessoryId), eq(accessoryAllocations.active, true), lt(accessoryAllocations.startAt, to), gt(accessoryAllocations.endAt, from),
        excludeBookingId ? sql`${accessoryAllocations.bookingId} is distinct from ${excludeBookingId}` : undefined));
  }

  /**
   * Serializes allocators of one station. NO KEY UPDATE conflicts with itself but not with the FOR KEY SHARE lock that
   * foreign keys (bookings, allocations -> stations) take, so a writer that already inserted a child row cannot deadlock
   * against a writer waiting for the lock. The exclusion constraint remains the final arbiter.
   */
  async lockStation(tx: Tx, venueId: string, stationId: string): Promise<void> {
    const rows = await tx.select({ id: stations.id }).from(stations).where(and(eq(stations.venueId, venueId), eq(stations.id, stationId))).for('no key update');
    if (rows.length === 0) throw new AppException('NOT_FOUND', 'Station not found');
  }

  /** Takes the row locks of every accessory, then every station, each in id order (the same global order `allocate` uses), so a change to a booking's interval is judged under them. */
  async lockResources(tx: Tx, venueId: string, stationIds: string[], accessoryIds: string[]): Promise<void> {
    for (const a of [...new Set(accessoryIds)].sort()) await tx.select({ id: accessories.id }).from(accessories).where(and(eq(accessories.venueId, venueId), eq(accessories.id, a))).for('no key update');
    for (const s of [...new Set(stationIds)].sort()) await this.lockStation(tx, venueId, s);
  }

  /** Locks the accessory row (serializing writers per accessory; lock order is always accessory, then station) and checks the peak concurrent usage over the WHOLE interval. */
  async lockAndCheckStock(tx: Tx, venueId: string, accessoryId: string, from: Date, to: Date, needed: number, excludeBookingId?: string): Promise<void> {
    const [acc] = await tx.select({ total: accessories.totalQty }).from(accessories).where(and(eq(accessories.venueId, venueId), eq(accessories.id, accessoryId))).for('no key update');
    if (!acc) throw new AppException('NOT_FOUND', 'Accessory not found');
    const peak = peakUsage(await this.accessoryAllocs(tx, accessoryId, from, to, excludeBookingId), from, to);
    if (peak + needed > acc.total) {
      throw new AppException('ACCESSORY_STOCK_EXHAUSTED', 'Not enough units of this accessory are free for the whole interval', { details: { totalQty: acc.total, peakReserved: peak } });
    }
  }

  /**
   * Inserts one station allocation per occupied station (all members for a bundle; the DB exclusion constraint is the final arbiter)
   * and one accessory allocation per accessory. Locks accessories first, then stations, each in id order (one global lock order).
   */
  async allocate(tx: Tx, venueId: string, bookingId: string, stationId: string, accessoryId: string | null, start: Date, end: Date): Promise<void> {
    const [bk] = await tx.select({ bundleId: bookings.bundleId, accessoryIds: bookings.accessoryIds }).from(bookings).where(eq(bookings.id, bookingId)).limit(1);
    const accIds = [...new Set(((bk?.accessoryIds as string[] | undefined) ?? []).length ? (bk!.accessoryIds as string[]) : accessoryId ? [accessoryId] : [])].sort();
    const stationIds = bk?.bundleId
      ? (await tx.select({ s: bundleStations.stationId }).from(bundleStations).where(eq(bundleStations.bundleId, bk.bundleId))).map((x) => x.s).sort()
      : [stationId];
    for (const a of accIds) await this.lockAndCheckStock(tx, venueId, a, start, end, 1, bookingId);
    for (const s of stationIds) await this.lockStation(tx, venueId, s);
    try {
      for (const s of stationIds) await tx.insert(stationAllocations).values({ venueId, bookingId, stationId: s, startAt: start, endAt: end });
    } catch (e) {
      if (pgCode(e) === '23P01') throw new AppException('STATION_CONFLICT', bk?.bundleId ? 'A station of this bundle is already reserved or under maintenance for part of this interval' : 'The station is already reserved or under maintenance for part of this interval');
      throw e;
    }
    for (const a of accIds) await tx.insert(accessoryAllocations).values({ venueId, bookingId, accessoryId: a, startAt: start, endAt: end, qty: 1 });
  }

  async releaseAllocations(tx: Tx, bookingId: string): Promise<void> {
    const now = this.clock.now();
    await tx.update(stationAllocations).set({ active: false, releasedAt: now, updatedAt: now }).where(and(eq(stationAllocations.bookingId, bookingId), eq(stationAllocations.active, true)));
    await tx.update(accessoryAllocations).set({ active: false, releasedAt: now, updatedAt: now }).where(and(eq(accessoryAllocations.bookingId, bookingId), eq(accessoryAllocations.active, true)));
  }

  /** Minutes (capped at `duration`) a station is free starting at `start`, given its busy intervals. */
  static freeMinutesFrom(busy: { startAt: Date; endAt: Date }[], start: Date, durationMinutes: number): number {
    const s = start.getTime();
    let limit = durationMinutes * 60_000;
    for (const b of busy) {
      if (b.startAt.getTime() <= s && b.endAt.getTime() > s) return 0;
      if (b.startAt.getTime() > s) limit = Math.min(limit, b.startAt.getTime() - s);
    }
    return Math.floor(limit / 60_000);
  }
}
