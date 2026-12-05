import { Injectable } from '@nestjs/common';
import { and, eq, gt, lt, sql } from 'drizzle-orm';
import type { VenueScope } from '../../common/auth/principal';
import { ClockService } from '../../common/clock';
import { pgCode, type Tx } from '../../common/db/tx';
import { AppException } from '../../common/errors/app-exception';
import { withinOpeningHours } from '../../common/time';
import type { Database } from '../../db/db.module';
import {
  accessories, accessoryAllocations, accessoryStation, gameStation, games, stationAllocations, stationTypes, stations,
} from '../../db/schema';
import { ConfigService } from '../config/config.service';
import { durationDetails, isDurationAllowed, type EffectiveRules } from '../config/policy-schemas';
import { peakUsage, type StockAllocation } from './stock';

export type Reader = Pick<Database, 'select'>;
export type StationRow = typeof stations.$inferSelect;
export type GameRow = typeof games.$inferSelect;
export type AccessoryRow = typeof accessories.$inferSelect;

export interface SlotRequest {
  stationId: string;
  gameId?: string | null;
  accessoryId?: string | null;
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
  station: StationRow;
  game: GameRow | null;
  accessory: AccessoryRow | null;
  rules: EffectiveRules;
  endAt: Date;
}

export const LIVE_STATES = ['pending_payment', 'confirmed', 'live', 'released_attention'] as const;
const WALK_IN_PAST_TOLERANCE_MS = 5 * 60_000;

@Injectable()
export class BookingContextService {
  constructor(private readonly config: ConfigService, private readonly clock: ClockService) {}

  async loadResources(r: Reader, venueId: string, ids: { stationId: string; gameId?: string | null; accessoryId?: string | null }) {
    const [row] = await r
      .select({ s: stations, typeActive: stationTypes.active, typeDeleted: stationTypes.deletedAt })
      .from(stations)
      .innerJoin(stationTypes, and(eq(stationTypes.venueId, stations.venueId), eq(stationTypes.id, stations.typeId)))
      .where(and(eq(stations.venueId, venueId), eq(stations.id, ids.stationId)))
      .limit(1);
    if (!row) throw new AppException('NOT_FOUND', 'Station not found');
    if (!row.s.active || row.s.deletedAt || !row.typeActive || row.typeDeleted) throw new AppException('RESOURCE_INACTIVE', 'Station is inactive or archived');
    let game: GameRow | null = null;
    if (ids.gameId) {
      [game = null] = await r.select().from(games).where(and(eq(games.venueId, venueId), eq(games.id, ids.gameId))).limit(1);
      if (!game) throw new AppException('NOT_FOUND', 'Game not found');
      if (!game.active || game.deletedAt) throw new AppException('RESOURCE_INACTIVE', 'Game is inactive or archived');
      const [link] = await r.select({ id: gameStation.id }).from(gameStation).where(and(eq(gameStation.gameId, game.id), eq(gameStation.stationId, ids.stationId))).limit(1);
      if (!link) throw new AppException('INCOMPATIBLE_GAME', 'This game cannot be played on the selected station');
    }
    let accessory: AccessoryRow | null = null;
    if (ids.accessoryId) {
      [accessory = null] = await r.select().from(accessories).where(and(eq(accessories.venueId, venueId), eq(accessories.id, ids.accessoryId))).limit(1);
      if (!accessory) throw new AppException('NOT_FOUND', 'Accessory not found');
      if (!accessory.active || accessory.deletedAt) throw new AppException('RESOURCE_INACTIVE', 'Accessory is inactive or archived');
      const [link] = await r.select({ id: accessoryStation.id }).from(accessoryStation).where(and(eq(accessoryStation.accessoryId, accessory.id), eq(accessoryStation.stationId, ids.stationId))).limit(1);
      if (!link) throw new AppException('INCOMPATIBLE_ACCESSORY', 'This accessory cannot be used with the selected station');
    }
    return { station: row.s, game, accessory };
  }

  /** All booking-time rules except availability: counts, durations, alignment, lead time, horizon and opening hours. */
  async validate(r: Reader, venue: VenueScope, req: SlotRequest, opts: RuleOptions = {}): Promise<ValidatedContext> {
    const now = this.clock.now();
    const res = await this.loadResources(r, venue.id, req);
    const rules = await this.config.effectiveRules(venue.id, now, r);
    const rb = rules.booking_rules;
    if (!isDurationAllowed(rb, req.durationMinutes)) {
      throw new AppException('INVALID_DURATION', rb.allowedDurationsMinutes || rb.minDurationMinutes !== undefined || rb.maxDurationMinutes !== undefined ? `Duration is not one of the supported durations (${rb.allowedDurationsMinutes?.join(', ') ?? 'within the configured bounds'} minutes)` : `Duration must be a positive multiple of ${rb.slotIntervalMinutes} minutes`, { details: durationDetails(rb) });
    }
    if (!Number.isInteger(req.players) || req.players < 1 || req.players > res.station.maxPlayers) {
      throw new AppException('INVALID_PLAYER_COUNT', `Player count must be between 1 and ${res.station.maxPlayers}`, { details: { maxPlayers: res.station.maxPlayers } });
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

  /** Locks the accessory row (serializing writers per accessory; lock order is always accessory, then station) and checks the peak concurrent usage over the WHOLE interval. */
  async lockAndCheckStock(tx: Tx, venueId: string, accessoryId: string, from: Date, to: Date, needed: number, excludeBookingId?: string): Promise<void> {
    const [acc] = await tx.select({ total: accessories.totalQty }).from(accessories).where(and(eq(accessories.venueId, venueId), eq(accessories.id, accessoryId))).for('no key update');
    if (!acc) throw new AppException('NOT_FOUND', 'Accessory not found');
    const peak = peakUsage(await this.accessoryAllocs(tx, accessoryId, from, to, excludeBookingId), from, to);
    if (peak + needed > acc.total) {
      throw new AppException('ACCESSORY_STOCK_EXHAUSTED', 'Not enough units of this accessory are free for the whole interval', { details: { totalQty: acc.total, peakReserved: peak } });
    }
  }

  /** Inserts the station allocation (the DB exclusion constraint is the final arbiter) and the accessory allocation. */
  async allocate(tx: Tx, venueId: string, bookingId: string, stationId: string, accessoryId: string | null, start: Date, end: Date): Promise<void> {
    if (accessoryId) await this.lockAndCheckStock(tx, venueId, accessoryId, start, end, 1, bookingId);
    await this.lockStation(tx, venueId, stationId);
    try {
      await tx.insert(stationAllocations).values({ venueId, bookingId, stationId, startAt: start, endAt: end });
    } catch (e) {
      if (pgCode(e) === '23P01') throw new AppException('STATION_CONFLICT', 'The station is already reserved or under maintenance for part of this interval');
      throw e;
    }
    if (accessoryId) await tx.insert(accessoryAllocations).values({ venueId, bookingId, accessoryId, startAt: start, endAt: end, qty: 1 });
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
