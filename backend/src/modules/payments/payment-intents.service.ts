import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, lt, lte, or, sql } from 'drizzle-orm';
import { ClockService } from '../../common/clock';
import { TxService, type Tx, assertNoOpenTransaction } from '../../common/db/tx';
import { AppException } from '../../common/errors/app-exception';
import { APP_CONFIG, type AppConfig } from '../../config/configuration';
import { DB, type Database } from '../../db/db.module';
import { attentionCases, paymentIntents, paymentOrders, payments, refunds, venues } from '../../db/schema';
import { AuditService } from '../audit/audit.service';
import { PaymentsCoreService } from './payments-core.service';
import { assertGatewayUsable, PAYMENT_PROVIDER, type PaymentProvider, type ProviderOrder, type ProviderRefund } from './provider';

export type IntentRow = typeof paymentIntents.$inferSelect;

/** A `sent` intent younger than this is assumed to be in flight in another request; older ones are picked up again. */
const SENT_STALE_MS = 30_000;
/** Gateway send attempts before an intent is no longer re-sent automatically (lookups continue and staff are alerted). */
const MAX_SEND_ATTEMPTS = 5;
/** An intent that exhausted its attempts (state `unknown`, attention case open) is looked up again only this often. */
const GIVEN_UP_BACKOFF_MS = 6 * 60 * 60_000;

type Outcome =
  | { kind: 'order'; order: ProviderOrder }
  | { kind: 'refund'; refund: ProviderRefund }
  | { kind: 'unresolved'; error: string; giveUp: boolean };

/**
 * Drives payment intents (B-016). Contract: the intent row is committed before the gateway is called, the gateway call happens
 * with NO transaction open (enforced at runtime by the gateway adapters), and its result is recorded in a new short transaction.
 * A crash anywhere between the phases leaves the intent in `requested`, `sent` or `unknown`; `reconcile()` resolves those by asking
 * the gateway what it did (lookup by the intent key) and only re-sends when the gateway has no trace of the request.
 */
@Injectable()
export class PaymentIntentsService {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly txs: TxService,
    private readonly clock: ClockService,
    private readonly audit: AuditService,
    private readonly core: PaymentsCoreService,
  ) {}

  /** Runs one intent to a settled state if possible. Safe to call from any number of callers at once and repeatedly. */
  async drive(intentId: string): Promise<IntentRow> {
    assertNoOpenTransaction('PaymentIntentsService.drive');
    assertGatewayUsable(this.provider, this.config.nodeEnv);
    const claim = await this.txs.run(async (tx): Promise<{ intent: IntentRow; go: boolean }> => {
      const [i] = await tx.select().from(paymentIntents).where(eq(paymentIntents.id, intentId)).limit(1).for('update');
      if (!i) throw new AppException('NOT_FOUND', 'Payment intent not found');
      if (i.state === 'succeeded' || i.state === 'failed') return { intent: i, go: false };
      const now = this.clock.now();
      if (i.state === 'sent' && i.sentAt && now.getTime() - i.sentAt.getTime() < SENT_STALE_MS) return { intent: i, go: false }; // in flight elsewhere
      const [u] = await tx.update(paymentIntents).set({ state: 'sent', attempts: sql`${paymentIntents.attempts} + 1`, sentAt: now, version: sql`${paymentIntents.version} + 1`, updatedAt: now }).where(eq(paymentIntents.id, i.id)).returning();
      return { intent: u!, go: true };
    });
    if (!claim.go) return claim.intent;

    // ---- gateway phase: no transaction is open here
    const i = claim.intent;
    let outcome: Outcome;
    try {
      const prior = i.attempts > 1; // anything we may already have sent is looked up first, never blindly repeated
      const found = prior ? await this.lookup(i) : null;
      if (found) outcome = found;
      else if (i.attempts > MAX_SEND_ATTEMPTS) outcome = { kind: 'unresolved', error: 'gateway has no record of the request and the send attempts are exhausted', giveUp: true };
      else outcome = await this.send(i);
    } catch (e) {
      outcome = { kind: 'unresolved', error: e instanceof Error ? e.message.slice(0, 300) : 'gateway call failed', giveUp: false };
    }
    return this.txs.run((tx) => this.record(tx, i.id, outcome));
  }

  /** Waits (bounded) for an intent being sent by another request, then returns the latest row. */
  async driveAndWait(intentId: string, waitMs = 5_000): Promise<IntentRow> {
    let i = await this.drive(intentId);
    const deadline = Date.now() + waitMs;
    while (i.state === 'sent' && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 50));
      const [x] = await this.db.select().from(paymentIntents).where(eq(paymentIntents.id, intentId)).limit(1);
      i = x ?? i;
    }
    return i;
  }

  async intentForRefund(refundId: string): Promise<IntentRow | null> {
    const [i] = await this.db.select().from(paymentIntents).where(eq(paymentIntents.refundId, refundId)).limit(1);
    return i ?? null;
  }
  async intentForOrder(orderId: string): Promise<IntentRow | null> {
    const [i] = await this.db.select().from(paymentIntents).where(eq(paymentIntents.paymentOrderId, orderId)).limit(1);
    return i ?? null;
  }

  /** Drives the refund intents of the given refunds (after the transaction that created them committed) and returns the fresh rows. */
  async settleRefunds(refundIds: string[]): Promise<(typeof refunds.$inferSelect)[]> {
    for (const id of refundIds) {
      const i = await this.intentForRefund(id);
      if (i) await this.driveAndWait(i.id);
    }
    return refundIds.length ? this.db.select().from(refunds).where(inArray(refunds.id, refundIds)).orderBy(asc(refunds.createdAt), asc(refunds.id)) : [];
  }

  /** Drives every still-`requested` intent of a venue (used after approval flows that create refunds inside a transaction). */
  async driveVenue(venueId: string, limit = 25): Promise<number> {
    const due = await this.db.select({ id: paymentIntents.id }).from(paymentIntents).where(and(eq(paymentIntents.venueId, venueId), eq(paymentIntents.state, 'requested'))).orderBy(asc(paymentIntents.createdAt)).limit(limit);
    for (const d of due) await this.drive(d.id);
    return due.length;
  }

  /** Resolves intents stuck after a crash or a lost response. Job entry point; idempotent. */
  async reconcile(opts: { staleMs?: number; limit?: number; givenUpBackoffMs?: number } = {}): Promise<{ checked: number; succeeded: number; failed: number; stillOpen: number }> {
    const cutoff = new Date(this.clock.now().getTime() - (opts.staleMs ?? SENT_STALE_MS));
    const backoffCutoff = new Date(this.clock.now().getTime() - (opts.givenUpBackoffMs ?? GIVEN_UP_BACKOFF_MS));
    const due = await this.db.select({ id: paymentIntents.id, state: paymentIntents.state }).from(paymentIntents)
      .where(and(inArray(paymentIntents.state, ['requested', 'sent', 'unknown']), lt(paymentIntents.updatedAt, cutoff),
        or(lte(paymentIntents.attempts, MAX_SEND_ATTEMPTS), lt(paymentIntents.updatedAt, backoffCutoff)))).orderBy(asc(paymentIntents.updatedAt)).limit(opts.limit ?? 100);
    let succeeded = 0;
    let failed = 0;
    let stillOpen = 0;
    for (const d of due) {
      try {
        const r = await this.drive(d.id);
        if (r.state === 'succeeded') succeeded++;
        else if (r.state === 'failed') failed++;
        else stillOpen++;
      } catch {
        stillOpen++;
      }
    }
    return { checked: due.length, succeeded, failed, stillOpen };
  }

  // ---------------------------------------------------------------- gateway phase (no transaction open)

  private async lookup(i: IntentRow): Promise<Outcome | null> {
    if (i.kind === 'order') {
      const o = await this.provider.findOrderByReceipt(i.id);
      return o ? { kind: 'order', order: o } : null;
    }
    const match = (await this.provider.listPaymentRefunds(i.providerPaymentId!)).find((r) => r.idempotencyKey === i.idempotencyKey);
    return match ? { kind: 'refund', refund: { providerRefundId: match.providerRefundId, state: match.state } } : null;
  }

  private async send(i: IntentRow): Promise<Outcome> {
    if (i.kind === 'order') {
      return { kind: 'order', order: await this.provider.createOrder({ amountMinor: Number(i.amountMinor), currency: i.currency.trim(), receipt: i.id }) };
    }
    return { kind: 'refund', refund: await this.provider.createRefund({ providerPaymentId: i.providerPaymentId!, amountMinor: Number(i.amountMinor), idempotencyKey: i.idempotencyKey }) };
  }

  // ---------------------------------------------------------------- result phase (new short transaction)

  private async record(tx: Tx, intentId: string, o: Outcome): Promise<IntentRow> {
    const [i] = await tx.select().from(paymentIntents).where(eq(paymentIntents.id, intentId)).limit(1).for('update');
    if (!i) throw new AppException('NOT_FOUND', 'Payment intent not found');
    const now = this.clock.now();
    const finish = async (state: IntentRow['state'], providerRef: string | null, lastError: string | null) => {
      const [u] = await tx.update(paymentIntents).set({ state, providerRef: providerRef ?? i.providerRef, lastError, version: sql`${paymentIntents.version} + 1`, updatedAt: now }).where(eq(paymentIntents.id, i.id)).returning();
      return u!;
    };
    // A webhook or another reconciler may have settled it while the gateway call was running: results never regress a settled intent.
    if (i.state === 'succeeded' || i.state === 'failed') return i;
    const [v] = await tx.select({ orgId: venues.orgId }).from(venues).where(eq(venues.id, i.venueId)).limit(1);
    const orgId = v?.orgId ?? null;

    if (o.kind === 'unresolved') {
      if (o.giveUp && i.kind === 'order') {
        await tx.update(paymentOrders).set({ state: 'failed', version: sql`${paymentOrders.version} + 1`, updatedAt: now }).where(and(eq(paymentOrders.id, i.paymentOrderId!), eq(paymentOrders.state, 'created')));
        await this.audit.record({ orgId, venueId: i.venueId, actorLabel: 'system:intent', action: 'payment_intent.failed', entityType: 'payment_intent', entityId: i.id, reason: o.error }, tx);
        return finish('failed', null, o.error);
      }
      if (o.giveUp) await this.openIntentCase(tx, i, 'The gateway never confirmed this refund and automatic retries are exhausted; check the gateway dashboard, then retry or resolve');
      return finish('unknown', null, o.error);
    }

    if (o.kind === 'order') {
      const upd = await tx.update(paymentOrders).set({ providerOrderId: o.order.providerOrderId, state: 'pending', version: sql`${paymentOrders.version} + 1`, updatedAt: now })
        .where(and(eq(paymentOrders.id, i.paymentOrderId!), eq(paymentOrders.state, 'created'))).returning({ id: paymentOrders.id });
      if (upd.length === 0) {
        // The order was abandoned (failed) while we were calling the gateway; keep the provider id for traceability only.
        await this.audit.record({ orgId, venueId: i.venueId, actorLabel: 'system:intent', action: 'payment_intent.orphan_order', entityType: 'payment_intent', entityId: i.id, after: { providerOrderId: o.order.providerOrderId } }, tx);
      }
      return finish('succeeded', o.order.providerOrderId, null);
    }

    // refund
    const [r] = await tx.select().from(refunds).where(eq(refunds.id, i.refundId!)).limit(1).for('no key update');
    if (r && (r.state === 'requested' || r.state === 'processing')) {
      await tx.update(refunds).set({ providerRefundId: r.providerRefundId ?? o.refund.providerRefundId, state: o.refund.state === 'processing' ? 'processing' : o.refund.state, version: sql`${refunds.version} + 1`, updatedAt: now }).where(eq(refunds.id, r.id));
      if (o.refund.state === 'processed') await this.core.creditNoteForProcessedRefund(tx, r.id);
      if (o.refund.state === 'failed') {
        const [p] = await tx.select({ venueId: payments.venueId, bookingId: payments.bookingId }).from(payments).where(eq(payments.id, r.paymentId)).limit(1);
        if (p) await this.core.openRefundFailedCase(tx, p.venueId, r, p.bookingId);
      }
    }
    await this.audit.record({ orgId, venueId: i.venueId, actorLabel: 'system:intent', action: 'refund.gateway_result', entityType: 'refund', entityId: i.refundId, after: { state: o.refund.state, providerRefundId: o.refund.providerRefundId } }, tx);
    return finish(o.refund.state === 'failed' ? 'failed' : 'succeeded', o.refund.providerRefundId, null);
  }

  private async openIntentCase(tx: Tx, i: IntentRow, reason: string): Promise<void> {
    const [p] = i.refundId ? await tx.select({ id: payments.id, bookingId: payments.bookingId }).from(refunds).innerJoin(payments, eq(payments.id, refunds.paymentId)).where(eq(refunds.id, i.refundId)).limit(1) : [];
    if (!p) return;
    await tx.insert(attentionCases).values({ venueId: i.venueId, bookingId: p.bookingId, paymentId: p.id, kind: 'other', dedupeKey: `intent_unresolved:${i.id}`, reason }).onConflictDoNothing();
  }
}
