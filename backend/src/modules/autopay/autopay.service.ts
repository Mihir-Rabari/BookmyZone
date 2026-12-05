import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gt, inArray, isNull, lt, ne, sql } from 'drizzle-orm';
import { ClockService } from '../../common/clock';
import { TxService, assertNoOpenTransaction, type Tx } from '../../common/db/tx';
import { AppException } from '../../common/errors/app-exception';
import { APP_CONFIG, type AppConfig } from '../../config/configuration';
import { DB, type Database } from '../../db/db.module';
import {
  attentionCases, autopayCharges, customerMemberships, membershipPlans, membershipVersions, paymentIntents, paymentOrders, payments, renewalConsents, venues,
} from '../../db/schema';
import { AuditService } from '../audit/audit.service';
import { PaymentIntentsService } from '../payments/payment-intents.service';
import { PaymentsService } from '../payments/payments.service';
import { assertGatewayUsable, PAYMENT_PROVIDER, type PaymentProvider, type ProviderPayment } from '../payments/provider';

const DAY_MS = 86_400_000;
/** A term is charged this long before it ends (the new term starts at the old term's end). */
export const AUTOPAY_LEAD_MS = DAY_MS;
/** A term that ended longer ago than this is never charged by the job (the admin renews it explicitly). */
export const AUTOPAY_CATCHUP_MS = 3 * DAY_MS;
/** Gateway attempts across job runs before an unconfirmed charge is handed to an admin. */
export const AUTOPAY_MAX_ATTEMPTS = 3;
/** A `charging` row younger than this is assumed to be in flight in another worker. */
export const AUTOPAY_IN_FLIGHT_MS = 60_000;

export type ChargeRow = typeof autopayCharges.$inferSelect;
type Scope = { id: string; orgId: string };

export const chargeOut = (c: ChargeRow, currency: string) => ({
  id: c.id, customerId: c.customerId, sourceMembershipId: c.sourceMembershipId, newMembershipId: c.newMembershipId, consentId: c.consentId,
  periodStart: c.periodStart.toISOString(), amount: { amountMinor: String(c.amountMinor), currency }, state: c.state, paymentOrderId: c.paymentOrderId, paymentId: c.paymentId,
  attempts: c.attempts, failureReason: c.failureReason, version: Number(c.version), createdAt: c.createdAt.toISOString(), updatedAt: c.updatedAt.toISOString(),
});

/**
 * Autopay renewals through a provider mandate. Decisions (U-3 defaults, PENDING OWNER CONFIRMATION): only consented, paid, fixed-term
 * memberships renew; one charge per source term and period (unique key); no grace period and no automatic retry after a decline: the old
 * term simply ends, an attention case is opened and an admin renews explicitly. Consent revocation stops charging, including a charge that
 * was prepared but not yet sent. Gateway calls never run inside a database transaction: a charge is prepared (order, intent and charge row
 * committed), the gateway is called with no transaction open, and the result is recorded in a new short transaction.
 */
@Injectable()
export class AutopayService {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly txs: TxService,
    private readonly clock: ClockService,
    private readonly audit: AuditService,
    private readonly intents: PaymentIntentsService,
    private readonly payments: PaymentsService,
  ) {}

  /** Job entry point. Safe to run concurrently and repeatedly (idempotent per renewal period). */
  async runDue(opts: { limit?: number } = {}): Promise<{ considered: number; succeeded: number; failed: number; skipped: number; open: number }> {
    assertNoOpenTransaction('AutopayService.runDue');
    if (!this.config.autopayEnabled) return { considered: 0, succeeded: 0, failed: 0, skipped: 0, open: 0 }; // automatic renewal is off; expiring memberships are reminders in Attention Needed
    assertGatewayUsable(this.provider, this.config.nodeEnv);
    const now = this.clock.now();
    const limit = opts.limit ?? 100;
    const dueSources = await this.db.select({ id: customerMemberships.id }).from(customerMemberships)
      .innerJoin(renewalConsents, eq(renewalConsents.id, customerMemberships.renewalConsentId))
      .where(and(
        isNull(renewalConsents.revokedAt), inArray(customerMemberships.state, ['upcoming', 'active']), eq(customerMemberships.isDefaultPlan, false),
        lt(customerMemberships.endsAt, new Date(now.getTime() + AUTOPAY_LEAD_MS)), gt(customerMemberships.endsAt, new Date(now.getTime() - AUTOPAY_CATCHUP_MS)),
      )).orderBy(asc(customerMemberships.endsAt), asc(customerMemberships.id)).limit(limit);
    const chargeIds: string[] = [];
    for (const s of dueSources) {
      try {
        const id = await this.prepare(s.id);
        if (id) chargeIds.push(id);
      } catch {
        // one bad membership never blocks the others; it is picked up again on the next run
      }
    }
    // Charges prepared earlier whose gateway phase did not finish (crash, lost response, gateway outage).
    const open = await this.db.select({ id: autopayCharges.id }).from(autopayCharges)
      .where(and(inArray(autopayCharges.state, ['requested', 'charging']), lt(autopayCharges.updatedAt, new Date(now.getTime() - AUTOPAY_IN_FLIGHT_MS)))).orderBy(asc(autopayCharges.updatedAt)).limit(limit);
    const all = [...new Set([...chargeIds, ...open.map((o) => o.id)])];
    const tally = { considered: all.length, succeeded: 0, failed: 0, skipped: 0, open: 0 };
    for (const id of all) {
      try {
        const r = await this.execute(id);
        if (r.state === 'succeeded') tally.succeeded++;
        else if (r.state === 'failed') tally.failed++;
        else if (r.state === 'skipped') tally.skipped++;
        else tally.open++;
      } catch {
        tally.open++;
      }
    }
    return tally;
  }

  private async scope(tx: Tx, venueId: string): Promise<Scope> {
    const [v] = await tx.select({ id: venues.id, orgId: venues.orgId }).from(venues).where(eq(venues.id, venueId)).limit(1);
    return v!;
  }

  // ---------------------------------------------------------------- phase 1: prepare (one transaction, no gateway)

  /** Returns the charge id to execute, or null when nothing is to be charged. */
  async prepare(sourceMembershipId: string): Promise<string | null> {
    return this.txs.run(async (tx) => {
      const now = this.clock.now();
      const [m] = await tx.select().from(customerMemberships).where(eq(customerMemberships.id, sourceMembershipId)).limit(1).for('no key update');
      if (!m || !m.endsAt || m.isDefaultPlan || !m.renewalConsentId || !['upcoming', 'active'].includes(m.state)) return null;
      const [consent] = await tx.select().from(renewalConsents).where(eq(renewalConsents.id, m.renewalConsentId)).limit(1);
      if (!consent || consent.revokedAt) return null; // a charge without active consent is impossible (ACC M06)
      if (m.endsAt.getTime() >= now.getTime() + AUTOPAY_LEAD_MS || m.endsAt.getTime() <= now.getTime() - AUTOPAY_CATCHUP_MS) return null;
      const [existing] = await tx.select().from(autopayCharges).where(and(eq(autopayCharges.sourceMembershipId, m.id), eq(autopayCharges.periodStart, m.endsAt))).limit(1);
      if (existing) return ['requested', 'charging'].includes(existing.state) ? existing.id : null; // exactly one attempt per period
      const venue = await this.scope(tx, m.venueId);
      const [cur] = await tx.select().from(membershipVersions).where(eq(membershipVersions.id, m.versionId)).limit(1);
      const [plan] = await tx.select().from(membershipPlans).where(eq(membershipPlans.id, cur!.planId)).limit(1);
      const [latest] = await tx.select().from(membershipVersions).where(eq(membershipVersions.planId, cur!.planId)).orderBy(desc(membershipVersions.versionNo)).limit(1);
      const amount = Number(latest!.priceMinor);
      if (amount <= 0 || !latest!.validityDays) return null;
      const startsAt = m.endsAt > now ? m.endsAt : now;
      const base = { venueId: m.venueId, customerId: m.customerId, sourceMembershipId: m.id, consentId: consent.id, periodStart: m.endsAt, amountMinor: amount };
      const skip = async (reason: string) => {
        const [c] = await tx.insert(autopayCharges).values({ ...base, state: 'skipped', failureReason: reason }).returning();
        await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorLabel: 'system:autopay', action: 'membership.autopay_skipped', entityType: 'customer_membership', entityId: m.id, reason }, tx);
        return c!;
      };
      if (plan!.deletedAt || !plan!.active) { await skip('plan archived'); return null; }
      // Already renewed (manually or by an earlier run under another key): never charge the same period twice.
      const successors = await tx.select({ id: customerMemberships.id }).from(customerMemberships).innerJoin(membershipVersions, eq(membershipVersions.id, customerMemberships.versionId))
        .where(and(eq(customerMemberships.venueId, m.venueId), eq(customerMemberships.customerId, m.customerId), eq(membershipVersions.planId, cur!.planId), ne(customerMemberships.id, m.id), inArray(customerMemberships.state, ['upcoming', 'active', 'pending_payment']), gt(customerMemberships.endsAt, m.endsAt)));
      if (successors.length) { await skip('already renewed'); return null; }

      // Not charged and no successor term: the case hangs off the membership, so no payment row exists for a charge that never happened.
      const flag = async (key: string, reason: string) => {
        await tx.insert(attentionCases).values({ venueId: m.venueId, membershipId: m.id, kind: 'other', dedupeKey: key, reason }).onConflictDoNothing();
      };
      if (!latest!.renewable) {
        const c = await skip('plan is not renewable');
        await flag(`autopay_not_renewable:${c.id}`, `Autopay renewal of membership ${m.id} was not charged: the plan is no longer renewable. No charge was attempted. The current term ends as scheduled.`);
        return null;
      }
      // U-3: a renewal price increase needs a fresh consent. The consent is bound to the price it was given at (null = legacy row, fail closed).
      if (consent.consentedPriceMinor === null || amount > Number(consent.consentedPriceMinor)) {
        const c = await skip('price increased since consent; fresh consent required');
        await flag(`autopay_consent_price:${c.id}`, `Autopay renewal of membership ${m.id} was not charged: the renewal price (${amount} minor units) is higher than the price the customer consented to (${consent.consentedPriceMinor ?? 'unknown'}). No charge was attempted. The current term ends as scheduled; record a fresh consent for the new price or renew explicitly.`);
        return null;
      }

      const endsAt = new Date(startsAt.getTime() + latest!.validityDays * DAY_MS);
      const [next] = await tx.insert(customerMemberships).values({ venueId: m.venueId, customerId: m.customerId, versionId: latest!.id, isDefaultPlan: false, startsAt, endsAt, state: 'pending_payment', renewalConsentId: consent.id }).returning();
      const [o] = await tx.insert(paymentOrders).values({ orgId: venue.orgId, venueId: m.venueId, membershipId: next!.id, expectedAmountMinor: amount, currency: await this.currency(tx, m.venueId), method: 'razorpay', providerOrderId: null, state: 'created' }).returning();
      await tx.insert(paymentIntents).values({ venueId: m.venueId, kind: 'order', idempotencyKey: `order:${o!.id}`, paymentOrderId: o!.id, amountMinor: amount, currency: o!.currency });
      const [c] = await tx.insert(autopayCharges).values({ ...base, newMembershipId: next!.id, paymentOrderId: o!.id, state: 'requested' }).returning();
      await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorLabel: 'system:autopay', action: 'membership.autopay_prepared', entityType: 'autopay_charge', entityId: c!.id, after: { sourceMembershipId: m.id, newMembershipId: next!.id, amountMinor: amount, periodStart: m.endsAt } }, tx);
      return c!.id;
    });
  }

  private async currency(tx: Tx, venueId: string): Promise<string> {
    const [v] = await tx.select({ c: venues.currency }).from(venues).where(eq(venues.id, venueId)).limit(1);
    return v!.c.trim();
  }

  // ---------------------------------------------------------------- phases 2 and 3: gateway (no transaction) and result

  async execute(chargeId: string): Promise<ChargeRow> {
    assertNoOpenTransaction('AutopayService.execute');
    assertGatewayUsable(this.provider, this.config.nodeEnv);
    const [c0] = await this.db.select().from(autopayCharges).where(eq(autopayCharges.id, chargeId)).limit(1);
    if (!c0) throw new AppException('NOT_FOUND', 'Autopay charge not found');
    if (c0.state !== 'requested' && c0.state !== 'charging') return c0;

    // The provider order is created through the payment intent (the existing B-016 path).
    const intent = c0.paymentOrderId ? await this.intents.intentForOrder(c0.paymentOrderId) : null;
    if (intent && intent.state !== 'succeeded') {
      const i = await this.intents.driveAndWait(intent.id);
      if (i.state === 'failed') return this.fail(c0.id, 'The gateway could not create the renewal order', { definitive: true });
    }
    const [order] = await this.db.select().from(paymentOrders).where(eq(paymentOrders.id, c0.paymentOrderId!)).limit(1);
    if (!order?.providerOrderId) return (await this.reload(c0.id)); // order not confirmed yet; the next run resumes

    // Claim the charge: consent is re-checked under the row lock immediately before the gateway is called.
    const claim = await this.txs.run(async (tx): Promise<{ go: false; row: ChargeRow } | { go: true; row: ChargeRow; mandateId: string }> => {
      const [c] = await tx.select().from(autopayCharges).where(eq(autopayCharges.id, chargeId)).limit(1).for('update');
      if (!c || (c.state !== 'requested' && c.state !== 'charging')) return { go: false, row: c! };
      const now = this.clock.now();
      if (c.state === 'charging' && now.getTime() - c.updatedAt.getTime() < AUTOPAY_IN_FLIGHT_MS) return { go: false, row: c };
      const [consent] = await tx.select().from(renewalConsents).where(eq(renewalConsents.id, c.consentId)).limit(1);
      const [src] = await tx.select({ state: customerMemberships.state }).from(customerMemberships).where(eq(customerMemberships.id, c.sourceMembershipId)).limit(1);
      if (!consent || consent.revokedAt || !src || src.state === 'cancelled') return { go: false, row: await this.skipLocked(tx, c, 'consent revoked or membership cancelled before the charge was sent') };
      const [u] = await tx.update(autopayCharges).set({ state: 'charging', attempts: sql`${autopayCharges.attempts} + 1`, version: sql`${autopayCharges.version} + 1`, updatedAt: now }).where(eq(autopayCharges.id, c.id)).returning();
      return { go: true, row: u!, mandateId: consent.providerMandateId };
    });
    if (!claim.go) return claim.row;

    // ---- gateway phase: no transaction is open here
    let result: { payment: ProviderPayment; reason: string | null };
    try {
      const known = await this.provider.listOrderPayments(order.providerOrderId); // a lost response may already have charged
      const captured = known.find((p) => p.status === 'captured');
      const failed = known.find((p) => p.status === 'failed');
      if (captured) result = { payment: captured, reason: null };
      else if (failed && claim.row.attempts > 1) result = { payment: failed, reason: 'declined by the gateway' };
      else {
        const r = await this.provider.chargeMandate({ mandateId: claim.mandateId, providerOrderId: order.providerOrderId, amountMinor: Number(order.expectedAmountMinor), currency: order.currency.trim(), idempotencyKey: `autopay:${chargeId}` });
        result = { payment: r.providerPayment, reason: r.failureReason };
      }
    } catch (e) {
      if (claim.row.attempts >= AUTOPAY_MAX_ATTEMPTS) return this.fail(chargeId, `The gateway never confirmed the charge: ${e instanceof Error ? e.message.slice(0, 200) : 'unknown error'}`, { definitive: false });
      return this.reload(chargeId); // unknown outcome: the next run looks the order up before repeating anything
    }
    if (result.payment.status === 'failed') return this.fail(chargeId, result.reason ?? 'The charge was declined', { definitive: true, providerPaymentId: result.payment.providerPaymentId });
    if (result.payment.status !== 'captured') return this.reload(chargeId); // authorized only: wait for capture (webhook or reconciliation)

    const settled = await this.payments.settleOrder(claim.row.venueId, order.id, 'autopay');
    if (!settled.captured) return this.fail(chargeId, `The captured payment does not match the order (${settled.mismatch ?? 'unknown'})`, { definitive: false });
    return this.txs.run(async (tx) => {
      const [c] = await tx.select().from(autopayCharges).where(eq(autopayCharges.id, chargeId)).limit(1).for('update');
      if (c!.state === 'succeeded') return c!;
      const venue = await this.scope(tx, c!.venueId);
      const [u] = await tx.update(autopayCharges).set({ state: 'succeeded', paymentId: settled.paymentId, failureReason: null, version: sql`${autopayCharges.version} + 1`, updatedAt: this.clock.now() }).where(eq(autopayCharges.id, chargeId)).returning();
      await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorLabel: 'system:autopay', action: 'membership.autopay_charged', entityType: 'autopay_charge', entityId: chargeId, after: { paymentId: settled.paymentId, newMembershipId: c!.newMembershipId } }, tx);
      return u!;
    });
  }

  private async reload(id: string): Promise<ChargeRow> {
    const [c] = await this.db.select().from(autopayCharges).where(eq(autopayCharges.id, id)).limit(1);
    return c!;
  }

  /** Marks the charge skipped (no money moves) and withdraws the pending successor term and its order. */
  private async skipLocked(tx: Tx, c: ChargeRow, reason: string): Promise<ChargeRow> {
    const now = this.clock.now();
    const [u] = await tx.update(autopayCharges).set({ state: 'skipped', failureReason: reason, version: sql`${autopayCharges.version} + 1`, updatedAt: now }).where(eq(autopayCharges.id, c.id)).returning();
    if (c.newMembershipId) await tx.update(customerMemberships).set({ state: 'cancelled', version: sql`${customerMemberships.version} + 1`, updatedAt: now }).where(and(eq(customerMemberships.id, c.newMembershipId), eq(customerMemberships.state, 'pending_payment')));
    if (c.paymentOrderId) await tx.update(paymentOrders).set({ state: 'failed', version: sql`${paymentOrders.version} + 1`, updatedAt: now }).where(and(eq(paymentOrders.id, c.paymentOrderId), inArray(paymentOrders.state, ['created', 'pending'])));
    const venue = await this.scope(tx, c.venueId);
    await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorLabel: 'system:autopay', action: 'membership.autopay_skipped', entityType: 'autopay_charge', entityId: c.id, reason }, tx);
    return u!;
  }

  /**
   * Failure handling, U-3 default (PENDING OWNER CONFIRMATION): no grace period and no retry charge. A definitive decline withdraws the
   * successor term (the current term simply ends) and opens an attention case; an UNCONFIRMED outcome keeps the successor and its order
   * pending so a payment that did go through is still captured by reconciliation, and asks an admin to check the gateway.
   */
  private async fail(chargeId: string, reason: string, o: { definitive: boolean; providerPaymentId?: string }): Promise<ChargeRow> {
    return this.txs.run(async (tx) => {
      const [c] = await tx.select().from(autopayCharges).where(eq(autopayCharges.id, chargeId)).limit(1).for('update');
      if (!c || !['requested', 'charging'].includes(c.state)) return c!;
      const now = this.clock.now();
      const venue = await this.scope(tx, c.venueId);
      // The failed attempt is recorded as a failed payment (never counted as money); the provider payment id stays in the reason for traceability.
      const [pay] = await tx.insert(payments).values({
        venueId: c.venueId, orderId: c.paymentOrderId, membershipId: c.newMembershipId, amountMinor: Number(c.amountMinor), currency: await this.currency(tx, c.venueId), method: 'razorpay',
        providerPaymentId: null, state: 'failed', recordedBy: null,
      }).returning();
      const [u] = await tx.update(autopayCharges).set({ state: 'failed', failureReason: reason, paymentId: pay!.id, version: sql`${autopayCharges.version} + 1`, updatedAt: now }).where(eq(autopayCharges.id, c.id)).returning();
      if (o.definitive) {
        if (c.newMembershipId) await tx.update(customerMemberships).set({ state: 'cancelled', version: sql`${customerMemberships.version} + 1`, updatedAt: now }).where(and(eq(customerMemberships.id, c.newMembershipId), eq(customerMemberships.state, 'pending_payment')));
        if (c.paymentOrderId) await tx.update(paymentOrders).set({ state: 'failed', version: sql`${paymentOrders.version} + 1`, updatedAt: now }).where(and(eq(paymentOrders.id, c.paymentOrderId), inArray(paymentOrders.state, ['created', 'pending'])));
      }
      {
        await tx.insert(attentionCases).values({
          venueId: c.venueId, paymentId: pay!.id, kind: 'other', dedupeKey: `autopay_failed:${c.id}`,
          reason: `${o.definitive ? 'Autopay renewal was declined' : 'Autopay renewal outcome could not be confirmed'} for membership ${c.sourceMembershipId} (${reason}${o.providerPaymentId ? `; provider payment ${o.providerPaymentId}` : ''}). `
            + (o.definitive ? 'The current term ends as scheduled and will not be retried automatically; renew it explicitly once the customer fixes the mandate.' : 'Check the gateway; a payment that did go through is captured by reconciliation.'),
        }).onConflictDoNothing();
      }
      await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorLabel: 'system:autopay', action: 'membership.autopay_failed', entityType: 'autopay_charge', entityId: c.id, reason, after: { definitive: o.definitive } }, tx);
      return u!;
    });
  }

  // ---------------------------------------------------------------- read

  async listForMembership(venue: { id: string; currency: string }, membershipId: string) {
    const [m] = await this.db.select({ id: customerMemberships.id, consent: customerMemberships.renewalConsentId }).from(customerMemberships).where(and(eq(customerMemberships.venueId, venue.id), eq(customerMemberships.id, membershipId))).limit(1);
    if (!m) throw new AppException('NOT_FOUND', 'Membership not found');
    const rows = await this.db.select().from(autopayCharges).where(and(eq(autopayCharges.venueId, venue.id), eq(autopayCharges.sourceMembershipId, membershipId))).orderBy(desc(autopayCharges.periodStart), desc(autopayCharges.id));
    let consent: { id: string; revokedAt: string | null } | null = null;
    if (m.consent) {
      const [c] = await this.db.select().from(renewalConsents).where(eq(renewalConsents.id, m.consent)).limit(1);
      if (c) consent = { id: c.id, revokedAt: c.revokedAt?.toISOString() ?? null };
    }
    return { membershipId, autopayActive: !!consent && !consent.revokedAt, consent, items: rows.map((c) => chargeOut(c, venue.currency)) };
  }
}
