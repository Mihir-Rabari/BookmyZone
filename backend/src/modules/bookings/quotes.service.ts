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
import { applyReward, selectReservation } from '../benefits/loyalty-engine';
import { LoyaltyLedgerService } from '../loyalty/loyalty-ledger.service';
import { IncludedUsageService, serializeAllocation } from '../memberships/included-usage.service';
import { MembershipEvalService, type ResourceContext } from '../memberships/membership-eval.service';
import { BookingContextService } from './booking-context.service';
import { BookingsService } from './bookings.service';

export const quoteBody = z.strictObject({
  customerId: z.uuid(),
  /** Exactly one of stationId or bundleId. */
  stationId: z.uuid().optional(),
  bundleId: z.uuid().optional(),
  players: z.number().int().min(1),
  gameId: z.uuid().optional(),
  /** 'other' = no specific game (the game can change at the venue). Never together with gameId. */
  gameChoice: z.literal('other').optional(),
  accessoryId: z.uuid().optional(),
  /** Several accessories (at most the venue's maxAccessoriesPerBooking). Takes precedence over accessoryId. */
  accessoryIds: z.array(z.uuid()).max(20).optional(),
  startAt: z.iso.datetime(),
  durationMinutes: z.number().int().min(1),
  walkIn: z.boolean().optional(),
  rewardSelection: z.strictObject({ minutes: z.number().int().min(1) }).optional(),
}).refine((b) => Boolean(b.stationId) !== Boolean(b.bundleId), { path: ['stationId'], message: 'provide exactly one of stationId or bundleId' })
  .refine((b) => !(b.gameId && b.gameChoice), { path: ['gameChoice'], message: 'choose a game or Other, not both' });

import { moneyOut } from './money';
export { moneyOut };

@Injectable()
export class QuotesService {
  constructor(
    private readonly ctx: BookingContextService,
    private readonly config: ConfigService,
    private readonly clock: ClockService,
    private readonly audit: AuditService,
    private readonly memberships: MembershipEvalService,
    private readonly loyalty: LoyaltyLedgerService,
    private readonly included: IncludedUsageService,
    private readonly bookings: BookingsService,
  ) {}

  async create(tx: Tx, venue: VenueScope, actor: string, raw: unknown) {
    const b = parseInput(quoteBody, raw);
    const now = this.clock.now();
    const [cust] = await tx.select({ id: customers.id }).from(customers).where(and(eq(customers.venueId, venue.id), eq(customers.id, b.customerId), isNull(customers.deletedAt))).limit(1);
    if (!cust) throw new AppException('NOT_FOUND', 'Customer not found');
    // A walk-in starts the moment the desk asks (the form may carry a start stamped minutes ago).
    const startAt = b.walkIn && new Date(b.startAt).getTime() <= now.getTime() ? now : new Date(b.startAt);
    const accessoryIds = b.accessoryIds ?? (b.accessoryId ? [b.accessoryId] : []);
    const v = await this.ctx.validate(tx, venue, { stationId: b.stationId, bundleId: b.bundleId, gameId: b.gameId, gameChoice: b.gameChoice, accessoryIds, players: b.players, startAt, durationMinutes: b.durationMinutes }, { walkIn: b.walkIn });
    await this.bookings.expireDueHolds(tx, venue.id); // a lapsed pending-payment hold frees its slot before we look at availability
    // A quote only prices and holds nothing (the checkout hold is a separate step), but a slot that is already booked or that someone else holds is refused early.
    const memberIds = v.members.map((m) => m.id);
    for (const sid of memberIds) {
      if ((await this.ctx.stationBusy(tx, sid, startAt, v.endAt)).length) throw new AppException('STATION_CONFLICT', 'The station is already reserved or under maintenance for part of this interval');
    }
    await this.ctx.assertNoCheckoutHold(tx, venue.id, memberIds, startAt, v.endAt, b.customerId);
    const tariff = await this.config.effectiveTariff(venue.id, now, tx);
    const priced = priceBooking({
      stationId: v.station.id, stationTypeId: v.station.typeId, gameId: v.game?.id, gameMode: v.game?.pricingMode,
      bundle: v.bundle ? { id: v.bundle.id, ratePerHourMinor: Number(v.bundle.ratePerHourMinor), halfHourPriceMinor: v.bundle.halfHourPriceMinor === null ? null : Number(v.bundle.halfHourPriceMinor) } : null,
      accessories: v.accessories.map((a) => ({ id: a.id, mode: a.pricingMode })), players: b.players, durationMinutes: b.durationMinutes, tariff: tariff?.lines ?? [],
    });

    // 1. Access gate (never bypassed by discounts or rewards), 2. membership benefits with deterministic stacking, 3. reward coverage per line.
    await this.memberships.ensureDefault(tx, venue, b.customerId);
    const rc: ResourceContext = { stationId: v.station.id, stationTypeId: v.station.typeId, gameId: v.game?.id ?? null, accessoryId: v.accessory?.id ?? null, players: b.players, startAt, durationMinutes: b.durationMinutes };
    const lines = priced.lines.map((l, i) => ({ lineNo: i + 1, kind: l.kind, amountMinor: l.amountMinor }));
    const ev = await this.memberships.evaluateForQuote(tx, venue, b.customerId, rc, lines);
    const benefitLines = ev.chosen.result.lines;
    // Included membership minutes/sessions come first and are applied automatically; reward minutes only cover what is left.
    const inc = await this.included.plan(tx, venue.id, ev.covering, ev.ctx, b.durationMinutes);
    const includedMinutes = inc.coveredMinutes;
    let rewardMinutes = 0;
    let rewardPlan: { grantId: string; minutes: number }[] = [];
    if (b.rewardSelection) {
      rewardMinutes = b.rewardSelection.minutes;
      if (rewardMinutes + includedMinutes > b.durationMinutes) throw new AppException('INVALID_INPUT', 'Reward minutes cannot exceed the booked duration minus the included membership minutes', { fieldErrors: [{ path: 'rewardSelection.minutes', message: 'exceeds duration after included minutes', code: 'too_large' }], details: { includedMinutes } });
      const redeem = await this.loyalty.redeemableMinutes(tx, venue.id, b.customerId, { stationId: v.station.id, bundleId: v.bundle?.id ?? null, gameId: b.gameId ?? null, accessoryId: accessoryIds[0] ?? null, accessoryIds, players: b.players, endAt: ev.ctx.endAt });
      const alloc = selectReservation(redeem.eligible, rewardMinutes, ev.ctx.endAt);
      if (!alloc) throw new AppException('REWARD_BALANCE_CONFLICT', 'Not enough valid reward minutes cover the whole interval', { details: { requestedMinutes: rewardMinutes, availableMinutes: redeem.totalMinutes } });
      rewardPlan = alloc;
    }
    const payableLines = benefitLines.map((l) => ({ lineNo: l.lineNo, payableMinor: l.payableMinor }));
    const rewarded = applyReward(payableLines, b.durationMinutes, rewardMinutes + includedMinutes);
    const includedOnly = applyReward(payableLines, b.durationMinutes, includedMinutes);
    const totalMinor = rewarded.reduce((s, l) => s + l.payableMinor, 0);
    const benefitPayableMinor = ev.chosen.result.totalPayableMinor;
    const loyaltyVersionIds = await this.loyalty.currentVersionIds(tx, venue.id, now);
    const trace = {
      pricing: priced.lines.map((l) => l.provenance),
      access: ev.access.trace,
      benefits: ev.chosen.result.trace,
      stacking: { mode: ev.chosen.mode, selectedPlanVersionIds: ev.chosen.selectedVersionIds, candidates: ev.chosen.candidates },
      included: { minutes: includedMinutes, allocations: inc.allocations.map(serializeAllocation), availability: inc.availability, coverage: 'U-5 default (pending owner confirmation): reserved at booking, consumed at completion, forfeited at no-show, released on cancellation' },
      reward: { requestedMinutes: rewardMinutes, plan: rewardPlan, coverage: 'applied proportionally per line after membership benefits' },
    };

    // The quote is the price shown; it stays valid for the hold policy window (default 7 minutes; a checkout hold extends it while it is live).
    const expiresAt = new Date(now.getTime() + v.rules.hold.holdMinutes * 60_000);
    const [q] = await tx.insert(quotes).values({
      orgId: venue.orgId, venueId: venue.id, customerId: b.customerId, stationId: v.station.id, bundleId: v.bundle?.id ?? null, gameId: b.gameId ?? null, accessoryId: accessoryIds[0] ?? null, accessoryIds,
      players: b.players, startAt, durationMinutes: b.durationMinutes, currency: venue.currency, totalMinor,
      resourceSnapshot: {
        station: { id: v.station.id, label: v.station.label, typeId: v.station.typeId }, bundle: v.bundle && { id: v.bundle.id, name: v.bundle.name, stationIds: v.members.map((m) => m.id) }, accessories: v.accessories.map((a) => ({ id: a.id, name: a.name, pricingMode: a.pricingMode })), game: v.game && { id: v.game.id, name: v.game.name, pricingMode: v.game.pricingMode }, gameChoice: b.gameChoice ?? null, accessory: v.accessory && { id: v.accessory.id, name: v.accessory.name, pricingMode: v.accessory.pricingMode },
        rewardMinutes, includedMinutes, includedAllocations: inc.allocations.map(serializeAllocation), benefitPayableMinor,
      },
      policyVersions: {
        tariffVersionId: tariff?.id ?? null, ...v.rules.versionIds,
        membershipVersionIds: ev.coveringVersionIds.slice().sort(), benefitVersionIds: ev.chosen.selectedVersionIds, loyaltyVersionIds,
      },
      evaluationTrace: trace,
      expiresAt, createdBy: actor,
    }).returning();
    await tx.insert(quoteLines).values(priced.lines.map((l, i) => {
      const bl = benefitLines[i]!;
      const rl = rewarded[i]!;
      return {
        venueId: venue.id, quoteId: q!.id, lineNo: i + 1, kind: l.kind, targetSnapshot: { id: l.targetId, mode: l.mode }, paidMinutes: b.durationMinutes - rewardMinutes - includedMinutes, rewardMinutes,
        amountMinor: l.amountMinor, discountMinor: l.amountMinor - rl.payableMinor,
        provenance: { ...l.provenance, membershipDiscountMinor: bl.discountMinor, rewardValueMinor: rl.rewardValueMinor - includedOnly[i]!.rewardValueMinor, includedMinutes, includedValueMinor: includedOnly[i]!.rewardValueMinor, appliedRuleIds: bl.appliedRuleIds },
      };
    }));
    await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'quote.created', entityType: 'quote', entityId: q!.id, after: { totalMinor, rewardMinutes, includedMinutes, benefitVersionIds: ev.chosen.selectedVersionIds } }, tx);
    return {
      quoteId: q!.id,
      expiresAt: expiresAt.toISOString(),
      lines: priced.lines.map((l, i) => ({ kind: l.kind, description: `${l.kind} ${l.mode}`, paidMinutes: b.durationMinutes - rewardMinutes - includedMinutes, rewardMinutes, includedMinutes, amount: moneyOut(l.amountMinor, venue.currency), discount: moneyOut(l.amountMinor - rewarded[i]!.payableMinor, venue.currency) })),
      total: moneyOut(totalMinor, venue.currency),
      eligibleBenefits: [{ mode: ev.chosen.mode, planVersionIds: ev.chosen.selectedVersionIds, membershipDiscount: moneyOut(lines.reduce((s, l) => s + l.amountMinor, 0) - benefitPayableMinor, venue.currency), reward: { minutes: rewardMinutes, plan: rewardPlan }, included: { minutes: includedMinutes, allocations: trace.included.allocations, availability: inc.availability }, trace: trace.benefits }],
      policyVersions: q!.policyVersions,
    };
  }
}
