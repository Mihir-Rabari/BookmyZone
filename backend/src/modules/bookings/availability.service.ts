import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, isNull, lt, gt, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { VenueScope } from '../../common/auth/principal';
import { ClockService } from '../../common/clock';
import { AppException } from '../../common/errors/app-exception';
import { withinOpeningHours } from '../../common/time';
import { parseInput } from '../../common/zod-body';
import { DB, type Database } from '../../db/db.module';
import { accessories, accessoryAllocations, accessoryStation, bundleStations, bundles, gameStation, games, stationAllocations, stations } from '../../db/schema';
import { ConfigService } from '../config/config.service';
import { durationDetails, isDurationAllowed } from '../config/policy-schemas';
import { BookingContextService } from './booking-context.service';
import { peakUsage } from './stock';

const MAX_RANGE_MS = 7 * 86_400_000;
const MAX_SLOTS = 500;

export const availabilityBody = z.strictObject({
  stationId: z.uuid().optional(),
  /** Search a bundle: every member station must be free; slots are reported on the bundle's anchor station. */
  bundleId: z.uuid().optional(),
  stationTypeId: z.uuid().optional(),
  players: z.number().int().min(1).optional(),
  gameId: z.uuid().optional(),
  accessoryId: z.uuid().optional(),
  from: z.iso.datetime(),
  to: z.iso.datetime(),
  durationMinutes: z.number().int().min(1),
});

export const freeStationsBody = z.strictObject({
  startAt: z.iso.datetime(),
  durationMinutes: z.number().int().min(1),
  stationTypeId: z.uuid().optional(),
  players: z.number().int().min(1).optional(),
  gameId: z.uuid().optional(),
  accessoryId: z.uuid().optional(),
});

/** Display-only availability. Never an allocation: createBooking revalidates atomically. */
@Injectable()
export class AvailabilityService {
  constructor(@Inject(DB) private readonly db: Database, private readonly config: ConfigService, private readonly clock: ClockService, private readonly ctx: BookingContextService) {}

  /** `viewerCustomerId`: the customer looking (their own checkout hold does not make a slot busy for them). */
  async search(venue: VenueScope, raw: unknown, viewerCustomerId?: string | null) {
    const b = parseInput(availabilityBody, raw);
    const from = new Date(b.from);
    const to = new Date(b.to);
    if (to <= from || to.getTime() - from.getTime() > MAX_RANGE_MS) throw new AppException('INVALID_INTERVAL', 'The search window must be positive and at most 7 days');
    const now = this.clock.now();
    const rules = await this.config.effectiveRules(venue.id, now);
    const rb = rules.booking_rules;
    if (!isDurationAllowed(rb, b.durationMinutes)) throw new AppException('INVALID_DURATION', rb.allowedDurationsMinutes ? `Duration must be one of ${rb.allowedDurationsMinutes.join(', ')} minutes` : `Duration must be a multiple of ${rb.slotIntervalMinutes} minutes`, { details: durationDetails(rb) });
    const sched = await this.config.effectiveSchedule(venue.id, now);

    let bundleMembers: string[] | null = null;
    let bundleRow: typeof bundles.$inferSelect | null = null;
    if (b.bundleId) {
      [bundleRow = null] = await this.db.select().from(bundles).where(and(eq(bundles.venueId, venue.id), eq(bundles.id, b.bundleId), eq(bundles.active, true), isNull(bundles.deletedAt))).limit(1);
      if (!bundleRow) throw new AppException('NOT_FOUND', 'Bundle not found');
      bundleMembers = (await this.db.select({ s: bundleStations.stationId }).from(bundleStations).where(eq(bundleStations.bundleId, bundleRow.id))).map((x) => x.s).sort();
    }
    const candidates = await this.db.select().from(stations).where(and(
      eq(stations.venueId, venue.id), eq(stations.active, true), isNull(stations.deletedAt),
      bundleMembers ? eq(stations.id, bundleMembers[0]!) : b.stationId ? eq(stations.id, b.stationId) : undefined, b.stationTypeId && !bundleMembers ? or(eq(stations.typeId, b.stationTypeId), sql`${stations.extraTypeIds} @> ${JSON.stringify([b.stationTypeId])}::jsonb`) : undefined,
    )).orderBy(asc(stations.label));
    if ((b.stationId || bundleMembers) && candidates.length === 0) throw new AppException('NOT_FOUND', 'Station not found');

    let gameStations: Set<string> | null = null;
    if (b.gameId) {
      const [g] = await this.db.select().from(games).where(and(eq(games.venueId, venue.id), eq(games.id, b.gameId), eq(games.active, true), isNull(games.deletedAt))).limit(1);
      if (!g) throw new AppException('RESOURCE_INACTIVE', 'Game is inactive, archived or unknown');
      gameStations = new Set((await this.db.select({ s: gameStation.stationId }).from(gameStation).where(eq(gameStation.gameId, b.gameId))).map((r) => r.s));
    }
    let accTotal = 0;
    let accStations: Set<string> | null = null;
    if (b.accessoryId) {
      const [a] = await this.db.select().from(accessories).where(and(eq(accessories.venueId, venue.id), eq(accessories.id, b.accessoryId), eq(accessories.active, true), isNull(accessories.deletedAt))).limit(1);
      if (!a) throw new AppException('RESOURCE_INACTIVE', 'Accessory is inactive, archived or unknown');
      accTotal = a.totalQty;
      accStations = new Set((await this.db.select({ s: accessoryStation.stationId }).from(accessoryStation).where(eq(accessoryStation.accessoryId, b.accessoryId))).map((r) => r.s));
    }
    const horizonEnd = new Date(to.getTime() + b.durationMinutes * 60_000);
    const stock = b.accessoryId ? await this.accessoryAllocs(b.accessoryId, from, horizonEnd) : [];

    const eligible = candidates.filter((s) => (bundleRow ? !b.players || b.players === bundleRow.playerCount : !b.players || b.players <= s.maxPlayers) && (!gameStations || (bundleMembers ?? [s.id]).every((m) => gameStations.has(m))) && (!accStations || (bundleMembers ?? [s.id]).every((m) => accStations.has(m))));
    const busyByStation = new Map<string, { startAt: Date; endAt: Date }[]>();
    if (eligible.length) {
      const rows = await this.db.select({ stationId: stationAllocations.stationId, startAt: stationAllocations.startAt, endAt: stationAllocations.endAt }).from(stationAllocations)
        .where(and(inArray(stationAllocations.stationId, bundleMembers ?? eligible.map((s) => s.id)), eq(stationAllocations.active, true), lt(stationAllocations.startAt, horizonEnd), gt(stationAllocations.endAt, from)));
      // A bundle is busy whenever any member is busy: all rows count against the anchor station.
      for (const r of rows) {
        const key = bundleMembers ? eligible[0]!.id : r.stationId;
        (busyByStation.get(key) ?? busyByStation.set(key, []).get(key)!).push(r);
      }
      // A customer who has reached checkout holds the slot until their timer ends; show it as busy to everyone else.
      for (const h of await this.ctx.checkoutHolds(this.db, venue.id, bundleMembers ?? eligible.map((s) => s.id), from, horizonEnd, viewerCustomerId ?? undefined)) {
        const key = bundleMembers ? eligible[0]!.id : h.stationId;
        (busyByStation.get(key) ?? busyByStation.set(key, []).get(key)!).push({ startAt: h.startAt, endAt: h.endAt });
      }
    }

    const step = rb.slotIntervalMinutes * 60_000;
    const earliest = Math.max(from.getTime(), now.getTime() + rb.leadTimeMinutes * 60_000);
    const slots: { startAt: string; endAt: string; stationId: string; status: 'full' | 'partial' | 'unavailable'; availableMinutes: number; reasons: string[] }[] = [];
    outer: for (const st of eligible) {
      for (let t = Math.ceil(earliest / step) * step; t <= to.getTime(); t += step) {
        if (slots.length >= MAX_SLOTS) break outer;
        const start = new Date(t);
        const end = new Date(t + b.durationMinutes * 60_000);
        const reasons: string[] = [];
        let free = BookingContextService.freeMinutesFrom(busyByStation.get(st.id) ?? [], start, b.durationMinutes);
        if (free < b.durationMinutes) reasons.push('station_busy');
        if (sched && !withinOpeningHours(sched.schedule, venue.timezone, start, end)) {
          // The session would run past closing: offer the longest stretch that still fits before closing time (15 minute steps) instead of nothing.
          let fits = 0;
          for (let m = b.durationMinutes - 15; m >= 15; m -= 15) {
            if (withinOpeningHours(sched.schedule, venue.timezone, start, new Date(t + m * 60_000))) { fits = m; break; }
          }
          if (fits > 0) { reasons.push('closing_soon'); free = Math.min(free, fits); } else { reasons.push('outside_hours'); free = 0; }
        }
        if (b.accessoryId && peakUsage(stock, start, end) + 1 > accTotal) { reasons.push('accessory_unavailable'); free = 0; }
        slots.push({ startAt: start.toISOString(), endAt: end.toISOString(), stationId: st.id, status: free >= b.durationMinutes ? 'full' : free > 0 ? 'partial' : 'unavailable', availableMinutes: free, reasons });
      }
    }
    return { slots };
  }

  /**
   * Stations that are free for the WHOLE interval [startAt, startAt + duration): no active booking, hold or maintenance overlaps it, the interval is
   * inside opening hours, and the accessory (if any) has stock. One query for all stations, so a booking form can hide booked stations.
   * Display only; createBooking revalidates atomically. Start alignment and lead time are not judged here (walk-ins are exempt from both).
   */
  async freeStations(venue: VenueScope, raw: unknown, viewerCustomerId?: string | null) {
    const b = parseInput(freeStationsBody, raw);
    const start = new Date(b.startAt);
    const end = new Date(start.getTime() + b.durationMinutes * 60_000);
    const now = this.clock.now();
    const sched = await this.config.effectiveSchedule(venue.id, now);
    if (sched && !withinOpeningHours(sched.schedule, venue.timezone, start, end)) return { startAt: start.toISOString(), endAt: end.toISOString(), stations: [], bundles: [], reason: 'outside_hours' };

    const candidates = await this.db.select().from(stations).where(and(
      eq(stations.venueId, venue.id), eq(stations.active, true), isNull(stations.deletedAt), b.stationTypeId ? or(eq(stations.typeId, b.stationTypeId), sql`${stations.extraTypeIds} @> ${JSON.stringify([b.stationTypeId])}::jsonb`) : undefined,
    )).orderBy(asc(stations.label));
    let gameStations: Set<string> | null = null;
    if (b.gameId) {
      const [g] = await this.db.select().from(games).where(and(eq(games.venueId, venue.id), eq(games.id, b.gameId), eq(games.active, true), isNull(games.deletedAt))).limit(1);
      if (!g) throw new AppException('RESOURCE_INACTIVE', 'Game is inactive, archived or unknown');
      gameStations = new Set((await this.db.select({ s: gameStation.stationId }).from(gameStation).where(eq(gameStation.gameId, b.gameId))).map((r) => r.s));
    }
    let accStations: Set<string> | null = null;
    if (b.accessoryId) {
      const [a] = await this.db.select().from(accessories).where(and(eq(accessories.venueId, venue.id), eq(accessories.id, b.accessoryId), eq(accessories.active, true), isNull(accessories.deletedAt))).limit(1);
      if (!a) throw new AppException('RESOURCE_INACTIVE', 'Accessory is inactive, archived or unknown');
      if (peakUsage(await this.accessoryAllocs(b.accessoryId, start, end), start, end) + 1 > a.totalQty) return { startAt: start.toISOString(), endAt: end.toISOString(), stations: [], bundles: [], reason: 'accessory_unavailable' };
      accStations = new Set((await this.db.select({ s: accessoryStation.stationId }).from(accessoryStation).where(eq(accessoryStation.accessoryId, b.accessoryId))).map((r) => r.s));
    }
    const eligible = candidates.filter((s) => (!b.players || b.players <= s.maxPlayers) && (!gameStations || gameStations.has(s.id)) && (!accStations || accStations.has(s.id)));
    const busy = eligible.length
      ? new Set((await this.db.select({ stationId: stationAllocations.stationId }).from(stationAllocations)
        .where(and(inArray(stationAllocations.stationId, eligible.map((s) => s.id)), eq(stationAllocations.active, true), lt(stationAllocations.startAt, end), gt(stationAllocations.endAt, start)))).map((r) => r.stationId))
      : new Set<string>();
    // Another customer's live checkout hold keeps the station busy for everyone else until their timer ends.
    for (const h of await this.ctx.checkoutHolds(this.db, venue.id, eligible.map((s) => s.id), start, end, viewerCustomerId ?? undefined)) busy.add(h.stationId);
    return {
      startAt: start.toISOString(), endAt: end.toISOString(), reason: null,
      stations: eligible.filter((s) => !busy.has(s.id)).map((s) => ({ stationId: s.id, label: s.label, typeId: s.typeId, extraTypeIds: s.extraTypeIds, maxPlayers: s.maxPlayers })),
      bundles: await this.freeBundles(venue.id, start, end, { players: b.players, gameStations, accStations, wantsAccessory: Boolean(b.accessoryId), typeFilter: b.stationTypeId, viewerCustomerId: viewerCustomerId ?? undefined }),
    };
  }

  /** Active bundles whose member stations are all free for the whole interval (and compatible with the chosen game and accessory). Display only. */
  private async freeBundles(venueId: string, start: Date, end: Date, f: { players?: number; gameStations: Set<string> | null; accStations: Set<string> | null; wantsAccessory: boolean; typeFilter?: string; viewerCustomerId?: string }) {
    if (f.typeFilter) return [];
    const list = await this.db.select().from(bundles).where(and(eq(bundles.venueId, venueId), eq(bundles.active, true), isNull(bundles.deletedAt))).orderBy(asc(bundles.name));
    if (!list.length) return [];
    const links = await this.db.select({ bundleId: bundleStations.bundleId, stationId: bundleStations.stationId }).from(bundleStations).where(inArray(bundleStations.bundleId, list.map((x) => x.id)));
    const ids = [...new Set(links.map((l) => l.stationId))];
    const activeIds = new Set((await this.db.select({ id: stations.id }).from(stations).where(and(inArray(stations.id, ids), eq(stations.active, true), isNull(stations.deletedAt)))).map((x) => x.id));
    const busy = new Set((await this.db.select({ stationId: stationAllocations.stationId }).from(stationAllocations)
      .where(and(inArray(stationAllocations.stationId, ids), eq(stationAllocations.active, true), lt(stationAllocations.startAt, end), gt(stationAllocations.endAt, start)))).map((x) => x.stationId));
    for (const h of await this.ctx.checkoutHolds(this.db, venueId, ids, start, end, f.viewerCustomerId)) busy.add(h.stationId);
    return list.flatMap((bd) => {
      const members = links.filter((l) => l.bundleId === bd.id).map((l) => l.stationId).sort();
      const ok = members.length >= 2 && members.every((m) => activeIds.has(m) && !busy.has(m))
        && (!f.players || f.players === bd.playerCount)
        && (!f.gameStations || members.every((m) => f.gameStations!.has(m)))
        && (!f.wantsAccessory || (bd.allowAccessory && (!f.accStations || members.every((m) => f.accStations!.has(m)))));
      return ok ? [{ kind: 'bundle' as const, id: bd.id, name: bd.name, stationIds: members, playerCount: bd.playerCount, ratePerHourMinor: String(bd.ratePerHourMinor), halfHourPriceMinor: bd.halfHourPriceMinor === null ? null : String(bd.halfHourPriceMinor) }] : [];
    });
  }

  private async accessoryAllocs(accessoryId: string, from: Date, to: Date) {
    return this.db.select({ startAt: accessoryAllocations.startAt, endAt: accessoryAllocations.endAt, qty: accessoryAllocations.qty }).from(accessoryAllocations)
      .where(and(eq(accessoryAllocations.accessoryId, accessoryId), eq(accessoryAllocations.active, true), lt(accessoryAllocations.startAt, to), gt(accessoryAllocations.endAt, from)));
  }
}
