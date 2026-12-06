import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, gt, inArray, isNull, lte, sql } from 'drizzle-orm';
import { ClockService } from '../../common/clock';
import { type Tx } from '../../common/db/tx';
import { AppException } from '../../common/errors/app-exception';
import type { VenueScope } from '../../common/auth/principal';
import { parseInput } from '../../common/zod-body';
import { withinOpeningHours, type Schedule } from '../../common/time';
import { DB, type Database } from '../../db/db.module';
import { bookings, policyVersions, stations, scheduleExceptions, tariffLines, tariffVersions, weeklyHours } from '../../db/schema';
import { AuditService } from '../audit/audit.service';
import { validateTariff, validateTariffCapacity, type SeatCapacity, type TariffLine } from '../pricing/engine';
import {
  DEFAULT_RULES, POLICY_KINDS, policyPayload, publishBody, schedulePayload, tariffPayload,
  type EffectiveRules, type PolicyKind, type SchedulePayload, type TariffPayload,
} from './policy-schemas';

type Reader = Pick<Database, 'select'>;
export type ConfigArea = 'policies' | 'pricing' | 'schedule';
/** Clients may send an effectiveAt computed a moment ago; anything older than this is a past date and rejected. */
const EFFECTIVE_AT_SKEW_MS = 5 * 60_000;
const LIVE_STATES = ['pending_payment', 'confirmed', 'live', 'released_attention'] as const;

@Injectable()
export class ConfigService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly clock: ClockService,
    private readonly audit: AuditService,
  ) {}

  /** Effective versions of every policy kind at `at` (defaults when nothing is published). */
  async effectiveRules(venueId: string, at: Date, r: Reader = this.db): Promise<EffectiveRules> {
    const rows = await r
      .select()
      .from(policyVersions)
      .where(and(eq(policyVersions.venueId, venueId), inArray(policyVersions.kind, [...POLICY_KINDS]), lte(policyVersions.effectiveAt, at)))
      .orderBy(desc(policyVersions.effectiveAt), desc(policyVersions.versionNo));
    const out = { ...DEFAULT_RULES, versionIds: {} } as EffectiveRules;
    const seen = new Set<string>();
    for (const row of rows) {
      if (seen.has(row.kind)) continue;
      seen.add(row.kind);
      const parsed = policyPayload.safeParse(row.payload);
      if (!parsed.success) continue;
      (out as unknown as Record<string, unknown>)[row.kind] = parsed.data;
      out.versionIds[row.kind as PolicyKind] = row.id;
    }
    return out;
  }

  async effectiveSchedule(venueId: string, at: Date, r: Reader = this.db): Promise<{ id: string; schedule: Schedule } | null> {
    const [pv] = await r
      .select()
      .from(policyVersions)
      .where(and(eq(policyVersions.venueId, venueId), eq(policyVersions.kind, 'schedule'), lte(policyVersions.effectiveAt, at)))
      .orderBy(desc(policyVersions.effectiveAt), desc(policyVersions.versionNo))
      .limit(1);
    if (!pv) return null;
    const weekly = await r.select().from(weeklyHours).where(eq(weeklyHours.policyVersionId, pv.id));
    const ex = await r.select().from(scheduleExceptions).where(eq(scheduleExceptions.policyVersionId, pv.id));
    return {
      id: pv.id,
      schedule: {
        weekly: weekly.map((w) => ({ weekday: w.weekday, opensLocal: w.opensLocal.slice(0, 5), closesLocal: w.closesLocal.slice(0, 5), overnight: w.overnight })),
        exceptions: ex.map((e) => ({ startDate: e.startDate, endDate: e.endDate, closed: e.closed, opensLocal: e.opensLocal?.slice(0, 5) ?? null, closesLocal: e.closesLocal?.slice(0, 5) ?? null })),
      },
    };
  }

  async effectiveTariff(venueId: string, at: Date, r: Reader = this.db): Promise<{ id: string; lines: TariffLine[] } | null> {
    const [tv] = await r
      .select()
      .from(tariffVersions)
      .where(and(eq(tariffVersions.venueId, venueId), lte(tariffVersions.effectiveAt, at)))
      .orderBy(desc(tariffVersions.effectiveAt), desc(tariffVersions.versionNo))
      .limit(1);
    if (!tv) return null;
    const lines = await r.select().from(tariffLines).where(eq(tariffLines.tariffVersionId, tv.id));
    return {
      id: tv.id,
      lines: lines.map((l) => ({ targetKind: l.targetKind, targetId: l.targetId, playerCount: l.playerCount, durationMinutes: l.durationMinutes, amountMinor: Number(l.amountMinor), mode: l.mode as TariffLine['mode'] })),
    };
  }

  // ---------------------------------------------------------------- read

  async list(venue: VenueScope, area: ConfigArea) {
    if (area === 'pricing') {
      const versions = await this.db.select().from(tariffVersions).where(eq(tariffVersions.venueId, venue.id)).orderBy(desc(tariffVersions.versionNo)).limit(50);
      const current = await this.effectiveTariff(venue.id, this.clock.now());
      return { latestVersionNo: versions[0]?.versionNo ?? 0, currentVersionId: current?.id ?? null, currentLines: current?.lines.map(lineToApi) ?? [], versions };
    }
    const kinds: string[] = area === 'schedule' ? ['schedule'] : [...POLICY_KINDS];
    const versions = await this.db.select().from(policyVersions).where(and(eq(policyVersions.venueId, venue.id), inArray(policyVersions.kind, kinds as never))).orderBy(desc(policyVersions.createdAt)).limit(100);
    const latestVersionNo: Record<string, number> = {};
    for (const k of kinds) latestVersionNo[k] = 0;
    for (const v of versions) latestVersionNo[v.kind] = Math.max(latestVersionNo[v.kind] ?? 0, v.versionNo);
    if (area === 'schedule') {
      const cur = await this.effectiveSchedule(venue.id, this.clock.now());
      return { latestVersionNo: latestVersionNo['schedule'], currentVersionId: cur?.id ?? null, current: cur?.schedule ?? null, versions };
    }
    const eff = await this.effectiveRules(venue.id, this.clock.now());
    return { latestVersionNo, current: { booking_rules: eff.booking_rules, showup: eff.showup, hold: eff.hold, shift: eff.shift, cancellation: eff.cancellation }, currentVersionIds: eff.versionIds, versions };
  }

  // ---------------------------------------------------------------- preview / publish

  private validate(area: ConfigArea, candidate: unknown) {
    if (area === 'policies') return policyPayload.safeParse(candidate);
    if (area === 'schedule') return schedulePayload.safeParse(candidate);
    return tariffPayload.safeParse(candidate);
  }

  private problems(area: ConfigArea, candidate: unknown): { path: string; message: string; code?: string }[] {
    const r = this.validate(area, candidate);
    if (!r.success) return r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message, code: i.code }));
    if (area === 'pricing') return validateTariff(toLines(r.data as TariffPayload));
    return [];
  }

  /** FR 3.2: every enabled duration needs a price. Checked against the effective tariff when one exists (no tariff yet means nothing to compare). */
  private async coverageProblems(venueId: string, area: ConfigArea, data: unknown, at: Date, r: Reader): Promise<{ path: string; message: string; code?: string }[]> {
    if (area !== 'policies') return [];
    const rules = data as { kind: string; allowedDurationsMinutes?: number[] };
    if (rules.kind !== 'booking_rules' || !rules.allowedDurationsMinutes) return [];
    const tariff = await this.effectiveTariff(venueId, at, r);
    if (!tariff) return [];
    const priced = new Set(tariff.lines.map((l) => l.durationMinutes));
    return rules.allowedDurationsMinutes.flatMap((d, i) => (priced.has(d) ? [] : [{ path: `allowedDurationsMinutes.${i}`, message: `no tariff line covers ${d} minutes`, code: 'price_missing' }]));
  }

  /** Player-count prices must fit the stations they price (see validateTariffCapacity). Only pricing has any. */
  private async capacityProblems(venueId: string, area: ConfigArea, data: unknown, r: Reader): Promise<{ path: string; message: string; code?: string }[]> {
    if (area !== 'pricing') return [];
    const lines = toLines(data as TariffPayload);
    if (!lines.some((l) => l.playerCount !== null)) return [];
    const rows = await r.select({ id: stations.id, typeId: stations.typeId, maxPlayers: stations.maxPlayers }).from(stations).where(and(eq(stations.venueId, venueId), isNull(stations.deletedAt), eq(stations.active, true)));
    const cap: SeatCapacity = { station: new Map(), stationType: new Map(), venue: 0 };
    for (const s of rows) {
      cap.station.set(s.id, s.maxPlayers);
      cap.stationType.set(s.typeId, Math.max(cap.stationType.get(s.typeId) ?? 0, s.maxPlayers));
      cap.venue = Math.max(cap.venue, s.maxPlayers);
    }
    return validateTariffCapacity(lines, cap);
  }

  /** Future (not yet finished) bookings that would fall outside a candidate schedule. Pricing and policy changes never reprice or invalidate existing bookings. */
  private async affected(area: ConfigArea, venue: VenueScope, candidate: unknown, effectiveAt: Date, r: Reader): Promise<string[]> {
    if (area !== 'schedule') return [];
    const schedule = candidate as SchedulePayload;
    const rows = await r
      .select({ id: bookings.id, s: bookings.scheduledStartAt, e: bookings.scheduledEndAt })
      .from(bookings)
      .where(and(eq(bookings.venueId, venue.id), inArray(bookings.state, [...LIVE_STATES]), gt(bookings.scheduledEndAt, effectiveAt)));
    const sch: Schedule = {
      weekly: schedule.weekly,
      exceptions: schedule.exceptions.map((x) => ({ startDate: x.startDate, endDate: x.endDate, closed: x.closed, opensLocal: x.opensLocal ?? null, closesLocal: x.closesLocal ?? null })),
    };
    return rows.filter((b) => !withinOpeningHours(sch, venue.timezone, b.s, b.e)).map((b) => b.id);
  }

  async preview(venue: VenueScope, area: ConfigArea, body: unknown) {
    const wrapper = (body && typeof body === 'object' ? (body as Record<string, unknown>) : {}) as Record<string, unknown>;
    const candidate = 'payload' in wrapper ? wrapper['payload'] : body;
    const effectiveAt = typeof wrapper['effectiveAt'] === 'string' ? new Date(wrapper['effectiveAt']) : this.clock.now();
    const validationErrors = this.problems(area, candidate);
    if (!validationErrors.length) validationErrors.push(...(await this.coverageProblems(venue.id, area, this.validate(area, candidate).data, effectiveAt, this.db)), ...(await this.capacityProblems(venue.id, area, this.validate(area, candidate).data, this.db)));
    if (Number.isNaN(effectiveAt.getTime())) validationErrors.push({ path: 'effectiveAt', message: 'must be an ISO instant' });
    else if (effectiveAt.getTime() < this.clock.now().getTime() - EFFECTIVE_AT_SKEW_MS) validationErrors.push({ path: 'effectiveAt', message: 'must not be in the past', code: 'effective_in_past' });
    const affectedBookingIds = validationErrors.length ? [] : await this.affected(area, venue, this.validate(area, candidate).data, effectiveAt, this.db);
    return { affectedBookingIds, validationErrors };
  }

  async publish(tx: Tx, venue: VenueScope, actorUserId: string, area: ConfigArea, body: unknown) {
    const b = parseInput(publishBody, body);
    const effectiveAt = b.effectiveAt ? new Date(b.effectiveAt) : this.clock.now();
    const problems = this.problems(area, b.payload);
    if (effectiveAt.getTime() < this.clock.now().getTime() - EFFECTIVE_AT_SKEW_MS) problems.push({ path: 'effectiveAt', message: 'must not be in the past', code: 'effective_in_past' });
    if (!problems.length) problems.push(...(await this.coverageProblems(venue.id, area, this.validate(area, b.payload).data, effectiveAt, tx)), ...(await this.capacityProblems(venue.id, area, this.validate(area, b.payload).data, tx)));
    if (problems.length) throw new AppException('INVALID_CONFIG', 'Configuration is invalid', { fieldErrors: problems });
    const data = this.validate(area, b.payload).data!;
    const kind: string = area === 'policies' ? (data as { kind: string }).kind : area === 'schedule' ? 'schedule' : 'pricing';

    {
      // Serialize publishers for this venue/kind and read the latest version under the lock.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`cfg:${venue.id}:${area === 'pricing' ? 'pricing' : kind}`}, 0))`);
      const latest = await this.latestVersionNo(tx, venue.id, area, kind);
      if (latest !== b.expectedVersion) {
        throw new AppException('VERSION_CONFLICT', 'A newer configuration version exists; reload and retry', { details: { currentVersion: latest } });
      }
      const affected = await this.affected(area, venue, data, effectiveAt, tx);
      if (affected.length && !b.resolution) {
        throw new AppException('CONFIG_BOOKING_CONFLICT', 'Existing bookings conflict with this change; provide an explicit resolution', {
          details: { affectedBookingIds: affected.slice(0, 200), affectedCount: affected.length },
        });
      }
      let id: string;
      if (area === 'pricing') {
        const [tv] = await tx.insert(tariffVersions).values({ orgId: venue.orgId, venueId: venue.id, versionNo: latest + 1, effectiveAt, actorUserId }).returning();
        id = tv!.id;
        await tx.insert(tariffLines).values(toLines(data as TariffPayload).map((l) => ({ venueId: venue.id, tariffVersionId: id, targetKind: l.targetKind, targetId: l.targetId, playerCount: l.playerCount, durationMinutes: l.durationMinutes, amountMinor: l.amountMinor, mode: l.mode })));
      } else {
        const [pv] = await tx.insert(policyVersions).values({ orgId: venue.orgId, venueId: venue.id, kind: kind as never, versionNo: latest + 1, effectiveAt, payload: data as never, actorUserId }).returning();
        id = pv!.id;
        if (area === 'schedule') {
          const s = data as SchedulePayload;
          await tx.insert(weeklyHours).values(s.weekly.map((w) => ({ venueId: venue.id, policyVersionId: id, weekday: w.weekday, opensLocal: w.opensLocal, closesLocal: w.closesLocal, overnight: w.overnight })));
          if (s.exceptions.length) {
            await tx.insert(scheduleExceptions).values(s.exceptions.map((x) => ({ venueId: venue.id, policyVersionId: id, startDate: x.startDate, endDate: x.endDate, closed: x.closed, opensLocal: x.opensLocal ?? null, closesLocal: x.closesLocal ?? null, label: x.label ?? null })));
          }
        }
      }
      await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId, action: `config.${area}.published`, entityType: area, entityId: id, reason: b.resolution?.note ?? null, after: { kind, versionNo: latest + 1, effectiveAt, affectedBookings: affected.length } }, tx);
      return { id, area, kind, versionNo: latest + 1, effectiveAt: effectiveAt.toISOString(), affectedBookingIds: affected };
    }
  }

  private async latestVersionNo(tx: Tx, venueId: string, area: ConfigArea, kind: string): Promise<number> {
    if (area === 'pricing') {
      const [r] = await tx.select({ n: sql<number>`coalesce(max(${tariffVersions.versionNo}), 0)::int` }).from(tariffVersions).where(eq(tariffVersions.venueId, venueId));
      return r?.n ?? 0;
    }
    const [r] = await tx.select({ n: sql<number>`coalesce(max(${policyVersions.versionNo}), 0)::int` }).from(policyVersions).where(and(eq(policyVersions.venueId, venueId), eq(policyVersions.kind, kind as never)));
    return r?.n ?? 0;
  }
}

function toLines(p: TariffPayload): TariffLine[] {
  return p.lines.map((l) => ({ targetKind: l.targetKind, targetId: l.targetId, playerCount: l.playerCount, durationMinutes: l.durationMinutes, amountMinor: Number(l.amountMinor), mode: l.mode }));
}
function lineToApi(l: TariffLine) {
  return { ...l, amountMinor: String(l.amountMinor) };
}
