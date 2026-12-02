import { Injectable } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import type { VenueScope } from '../../common/auth/principal';
import { ClockService } from '../../common/clock';
import type { Tx } from '../../common/db/tx';
import { AppException } from '../../common/errors/app-exception';
import { parseInput } from '../../common/zod-body';
import { customers, quoteLines, quotes } from '../../db/schema';
import { AuditService } from '../audit/audit.service';
import { ConfigService } from '../config/config.service';
import { priceBooking } from '../pricing/engine';
import { BookingContextService } from './booking-context.service';

export const QUOTE_TTL_MS = 15 * 60_000;

export const quoteBody = z.strictObject({
  customerId: z.uuid(),
  stationId: z.uuid(),
  players: z.number().int().min(1),
  gameId: z.uuid().optional(),
  accessoryId: z.uuid().optional(),
  startAt: z.iso.datetime(),
  durationMinutes: z.number().int().min(1),
  walkIn: z.boolean().optional(),
  rewardSelection: z.record(z.string(), z.unknown()).optional(),
});

export const moneyOut = (amountMinor: number, currency: string) => ({ amountMinor: String(amountMinor), currency });

@Injectable()
export class QuotesService {
  constructor(
    private readonly ctx: BookingContextService,
    private readonly config: ConfigService,
    private readonly clock: ClockService,
    private readonly audit: AuditService,
  ) {}

  async create(tx: Tx, venue: VenueScope, actor: string, raw: unknown) {
    const b = parseInput(quoteBody, raw);
    if (b.rewardSelection && Object.keys(b.rewardSelection).length) {
      throw new AppException('NOT_IMPLEMENTED', 'Reward reservation arrives with the loyalty feature (FEAT-003)');
    }
    const now = this.clock.now();
    const [cust] = await tx.select({ id: customers.id }).from(customers).where(and(eq(customers.venueId, venue.id), eq(customers.id, b.customerId), isNull(customers.deletedAt))).limit(1);
    if (!cust) throw new AppException('NOT_FOUND', 'Customer not found');
    const startAt = new Date(b.startAt);
    const v = await this.ctx.validate(tx, venue, { stationId: b.stationId, gameId: b.gameId, accessoryId: b.accessoryId, players: b.players, startAt, durationMinutes: b.durationMinutes }, { walkIn: b.walkIn });
    const tariff = await this.config.effectiveTariff(venue.id, now, tx);
    const priced = priceBooking({
      stationId: v.station.id, stationTypeId: v.station.typeId, gameId: v.game?.id, gameMode: v.game?.pricingMode, accessoryId: v.accessory?.id,
      accessoryMode: v.accessory?.pricingMode, players: b.players, durationMinutes: b.durationMinutes, tariff: tariff?.lines ?? [],
    });
    const expiresAt = new Date(now.getTime() + QUOTE_TTL_MS);
    const [q] = await tx.insert(quotes).values({
      orgId: venue.orgId, venueId: venue.id, customerId: b.customerId, stationId: b.stationId, gameId: b.gameId ?? null, accessoryId: b.accessoryId ?? null,
      players: b.players, startAt, durationMinutes: b.durationMinutes, currency: venue.currency, totalMinor: priced.totalMinor,
      resourceSnapshot: { station: { id: v.station.id, label: v.station.label, typeId: v.station.typeId }, game: v.game && { id: v.game.id, name: v.game.name, pricingMode: v.game.pricingMode }, accessory: v.accessory && { id: v.accessory.id, name: v.accessory.name, pricingMode: v.accessory.pricingMode } },
      policyVersions: { tariffVersionId: tariff?.id ?? null, ...v.rules.versionIds },
      evaluationTrace: priced.lines.map((l) => l.provenance),
      expiresAt, createdBy: actor,
    }).returning();
    await tx.insert(quoteLines).values(priced.lines.map((l, i) => ({
      venueId: venue.id, quoteId: q!.id, lineNo: i + 1, kind: l.kind, targetSnapshot: { id: l.targetId, mode: l.mode }, paidMinutes: b.durationMinutes, rewardMinutes: 0, amountMinor: l.amountMinor, discountMinor: 0, provenance: l.provenance,
    })));
    await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'quote.created', entityType: 'quote', entityId: q!.id, after: { totalMinor: priced.totalMinor } }, tx);
    return {
      quoteId: q!.id,
      expiresAt: expiresAt.toISOString(),
      lines: priced.lines.map((l) => ({ kind: l.kind, description: `${l.kind} ${l.mode}`, paidMinutes: b.durationMinutes, rewardMinutes: 0, amount: moneyOut(l.amountMinor, venue.currency), discount: moneyOut(0, venue.currency) })),
      total: moneyOut(priced.totalMinor, venue.currency),
      eligibleBenefits: [],
      policyVersions: q!.policyVersions,
    };
  }
}
