import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNotNull, lt, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { VenueScope } from '../../common/auth/principal';
import { ClockService } from '../../common/clock';
import { TxService, type Tx } from '../../common/db/tx';
import { AppException } from '../../common/errors/app-exception';
import { decodeCursor, encodeCursor, parseLimit } from '../../common/pagination';
import { assertVersion } from '../../common/version';
import { parseInput, optionalReason } from '../../common/zod-body';
import { APP_CONFIG, type AppConfig } from '../../config/configuration';
import { DB, type Database } from '../../db/db.module';
import {
  attentionCases, bookingHolds, bookings, customerMemberships, customers, invoices, membershipVersions, paymentIntents, paymentOrders, payments, quotes, refunds, venues, webhookEvents,
} from '../../db/schema';
import { AuditService } from '../audit/audit.service';
import { COLLECTABLE_STATES, DUE_STATES, DuesService } from '../billing/dues.service';
import { InvoicesService } from '../billing/invoices.service';
import { BookingsService } from '../bookings/bookings.service';
import { moneyOut } from '../bookings/money';
import { MembershipsService } from '../memberships/memberships.service';
import { PaymentIntentsService } from './payment-intents.service';
import { paymentOut, PaymentsCoreService, refundOut, type PaymentRow } from './payments-core.service';
import { assertPaymentMethodEnabled } from './payment-methods';
import { assertGatewayUsable, PAYMENT_PROVIDER, type PaymentProvider, type ProviderPayment } from './provider';

const orderBody = z.strictObject({ bookingId: z.uuid().optional(), membershipId: z.uuid().optional() })
  .refine((v) => (v.bookingId ? 1 : 0) + (v.membershipId ? 1 : 0) === 1, { message: 'exactly one of bookingId or membershipId is required' });
const verifyBody = z.strictObject({ providerOrderId: z.string().min(1).max(200), providerPaymentId: z.string().min(1).max(200), signature: z.string().min(1).max(256) });
const voidBody = z.strictObject({ reason: optionalReason });
const refundBody = z.strictObject({ amountMinor: z.string().regex(/^\d{1,15}$/), reason: optionalReason, expectedVersion: z.number().int().min(1) });

const entity = z.looseObject({ notes: z.unknown().optional(), id: z.string(), order_id: z.string().optional(), payment_id: z.string().optional(), amount: z.number().int().optional(), currency: z.string().optional(), status: z.string().optional(), method: z.string().optional() });
const webhookBody = z.looseObject({ event: z.string().min(1), payload: z.looseObject({ payment: z.looseObject({ entity }).optional(), refund: z.looseObject({ entity }).optional() }).default({}) });

type OrderRow = typeof paymentOrders.$inferSelect;
export type WebhookOutcome = 'processed' | 'duplicate' | 'ignored' | 'rejected_mismatch' | 'unknown_order';

@Injectable()
export class PaymentsService {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly core: PaymentsCoreService,
    private readonly intents: PaymentIntentsService,
    private readonly bookings: BookingsService,
    private readonly memberships: MembershipsService,
    private readonly clock: ClockService,
    private readonly audit: AuditService,
    private readonly txs: TxService,
    private readonly invoices: InvoicesService,
    private readonly dues: DuesService,
  ) {}

  private assertGateway(): void {
    assertGatewayUsable(this.provider, this.config.nodeEnv);
  }

  private orderOut(o: OrderRow) {
    return {
      id: o.id, bookingId: o.bookingId, membershipId: o.membershipId, amount: moneyOut(Number(o.expectedAmountMinor), o.currency.trim()), method: o.method, state: o.state,
      provider: this.provider.name, providerOrderId: o.providerOrderId, ...(this.provider.name === 'razorpay' ? { keyId: this.config.razorpayKeyId } : {}), version: Number(o.version), createdAt: o.createdAt.toISOString(),
    };
  }

  // ------------------------------------------------------------ orders

  /**
   * Phase 1 of order creation (inside the caller's transaction, NO gateway call): validates, then commits a local order without
   * a provider id plus its payment intent. `finishOrder` performs the gateway call after this commits. Returns the order id.
   */
  async createOrder(tx: Tx, venue: VenueScope, actor: string, raw: unknown) {
    // Only NEW gateway orders are closed when Razorpay is off; verifying, refunding and webhooks for existing orders keep working.
    assertPaymentMethodEnabled(this.config, 'razorpay', 'paymentMethod');
    this.assertGateway();
    const b = parseInput(orderBody, raw);
    const now = this.clock.now();
    let amount: number;
    let target: { bookingId?: string; membershipId?: string };
    if (b.bookingId) {
      const booking = await this.bookings.lockBooking(tx, venue.id, b.bookingId);
      if (booking.state === 'pending_payment') {
        const [hold] = await tx.select().from(bookingHolds).where(and(eq(bookingHolds.bookingId, booking.id), eq(bookingHolds.state, 'active'))).limit(1);
        if (!hold || hold.expiresAt <= now) throw new AppException('HOLD_EXPIRED', 'The booking hold has expired');
        const [q] = await tx.select({ total: quotes.totalMinor }).from(quotes).where(eq(quotes.id, booking.quoteId)).limit(1);
        amount = Number(q!.total); // the authoritative quote, never a client-supplied amount
      } else if ((COLLECTABLE_STATES as readonly string[]).includes(booking.state)) {
        // Collecting a due through the gateway: the amount is the server-computed outstanding balance (U-9), never client supplied.
        const due = (await this.dues.balanceOf(tx, venue.id, booking.id)).dueMinor;
        if (due <= 0) throw new AppException('PAYMENT_STATE_CONFLICT', 'This booking is already paid');
        amount = due;
      } else throw new AppException('INVALID_TRANSITION', `A ${booking.state} booking cannot be paid`);
      target = { bookingId: booking.id };
    } else {
      const [m] = await tx.select({ m: customerMemberships, price: membershipVersions.priceMinor }).from(customerMemberships)
        .innerJoin(membershipVersions, eq(membershipVersions.id, customerMemberships.versionId))
        .where(and(eq(customerMemberships.venueId, venue.id), eq(customerMemberships.id, b.membershipId!))).limit(1).for('no key update', { of: customerMemberships });
      if (!m) throw new AppException('NOT_FOUND', 'Membership not found');
      if (m.m.state !== 'pending_payment') throw new AppException('PAYMENT_STATE_CONFLICT', `Membership is ${m.m.state}; there is nothing to pay`);
      amount = Number(m.price);
      target = { membershipId: m.m.id };
    }
    if (amount <= 0) throw new AppException('INVALID_TRANSITION', 'Nothing is payable for this target');
    const [open] = await tx.select().from(paymentOrders).where(and(eq(paymentOrders.venueId, venue.id), target.bookingId ? eq(paymentOrders.bookingId, target.bookingId) : eq(paymentOrders.membershipId, target.membershipId!), inArray(paymentOrders.state, ['created', 'pending']))).orderBy(desc(paymentOrders.createdAt)).limit(1);
    if (open && Number(open.expectedAmountMinor) === amount) return { orderId: open.id };
    const [o] = await tx.insert(paymentOrders).values({ orgId: venue.orgId, venueId: venue.id, ...target, expectedAmountMinor: amount, currency: venue.currency, method: 'razorpay', providerOrderId: null, state: 'created' }).returning();
    await tx.insert(paymentIntents).values({ venueId: venue.id, kind: 'order', idempotencyKey: `order:${o!.id}`, paymentOrderId: o!.id, amountMinor: amount, currency: venue.currency });
    if (target.bookingId) await tx.update(bookingHolds).set({ paymentOrderId: o!.id, updatedAt: now }).where(and(eq(bookingHolds.bookingId, target.bookingId), eq(bookingHolds.state, 'active')));
    await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'payment_order.created', entityType: 'payment_order', entityId: o!.id, after: { amountMinor: amount, ...target, provider: this.provider.name } }, tx);
    return { orderId: o!.id };
  }

  /** Phase 2 and 3 of order creation, outside any transaction: calls the gateway through the intent and returns the usable order. */
  async finishOrder(venue: VenueScope, orderId: string) {
    const intent = await this.intents.intentForOrder(orderId);
    if (intent && intent.state !== 'succeeded') await this.intents.driveAndWait(intent.id);
    const [o] = await this.db.select().from(paymentOrders).where(and(eq(paymentOrders.venueId, venue.id), eq(paymentOrders.id, orderId))).limit(1);
    if (!o) throw new AppException('NOT_FOUND', 'Payment order not found');
    if (!o.providerOrderId) {
      throw new AppException('DEPENDENCY_UNAVAILABLE', o.state === 'failed' ? 'The payment gateway could not create the order; start a new payment' : 'The payment gateway has not confirmed the order yet; retry the same request shortly');
    }
    return this.orderOut(o);
  }

  /** Lock order for every path that ends in `capture`: the booking row first (as createOrder and cash collection do), then the order row. */
  private async lockOrderForCapture(tx: Tx, venueId: string, id: string): Promise<OrderRow> {
    const [peek] = await tx.select({ bookingId: paymentOrders.bookingId }).from(paymentOrders).where(and(eq(paymentOrders.venueId, venueId), eq(paymentOrders.id, id))).limit(1);
    if (peek?.bookingId) await this.bookings.lockBooking(tx, venueId, peek.bookingId);
    return this.lockOrder(tx, venueId, id);
  }

  private async lockOrder(tx: Tx, venueId: string, id: string): Promise<OrderRow> {
    const [o] = await tx.select().from(paymentOrders).where(and(eq(paymentOrders.venueId, venueId), eq(paymentOrders.id, id))).limit(1).for('no key update');
    if (!o) throw new AppException('NOT_FOUND', 'Payment order not found');
    return o;
  }

  // ------------------------------------------------------------ capture (shared by verify, webhook and reconciliation)

  private async openAttention(tx: Tx, venueId: string, o: { bookingId?: string | null; paymentId?: string | null }, dedupe: string, reason: string) {
    if (!o.bookingId && !o.paymentId) return;
    await tx.insert(attentionCases).values({ venueId, bookingId: o.bookingId ?? null, paymentId: o.paymentId ?? null, kind: 'payment_mismatch', dedupeKey: dedupe, reason }).onConflictDoNothing();
  }

  /** Exactly-once effect: a provider payment id can be captured once (unique index), later deliveries return the same payment. */
  private async capture(tx: Tx, venue: VenueScope, order: OrderRow, pp: ProviderPayment, actor: string | null, source: string): Promise<{ payment: PaymentRow; created: boolean }> {
    const [existing] = await tx.select().from(payments).where(eq(payments.providerPaymentId, pp.providerPaymentId)).limit(1);
    if (existing) {
      if (existing.orderId !== order.id) throw new AppException('PAYMENT_STATE_CONFLICT', 'This provider payment belongs to another order');
      return { payment: existing, created: false };
    }
    const now = this.clock.now();
    const alreadyPaid = order.state === 'captured';
    // Under the booking lock (the same one cash collection takes), note whether this payment pays a due and how much is still owed.
    let overDue: number | null = null;
    if (order.bookingId && !alreadyPaid) {
      const bk = await this.bookings.lockBooking(tx, venue.id, order.bookingId);
      if (bk.state !== 'pending_payment' && (COLLECTABLE_STATES as readonly string[]).includes(bk.state)) {
        const due = (await this.dues.balanceOf(tx, venue.id, bk.id)).dueMinor;
        if (pp.amountMinor > due) overDue = due;
      }
    }
    const [p] = await tx.insert(payments).values({
      venueId: venue.id, orderId: order.id, bookingId: order.bookingId, membershipId: order.membershipId, amountMinor: pp.amountMinor, currency: pp.currency, method: pp.method === 'upi' ? 'upi' : 'razorpay',
      providerPaymentId: pp.providerPaymentId, state: 'captured', capturedAt: now, recordedBy: actor,
    }).returning();
    await tx.update(paymentOrders).set({ state: 'captured', version: sql`${paymentOrders.version} + 1`, updatedAt: now }).where(eq(paymentOrders.id, order.id));
    if (alreadyPaid) {
      // A second payment for an order that was already paid: the customer was charged twice. Keep the record, ask staff to refund.
      await this.openAttention(tx, venue.id, { bookingId: order.bookingId, paymentId: p!.id }, `payment_duplicate:${p!.id}`, 'A second payment was captured for an already paid order; refund the duplicate');
    } else if (order.bookingId) {
      if (overDue !== null) {
        // Cash (or another payment) settled the due after this order was created: keep the record and ask staff to refund the excess.
        await this.openAttention(tx, venue.id, { bookingId: order.bookingId, paymentId: p!.id }, `payment_overcollected:${p!.id}`, `A gateway payment of ${pp.amountMinor} exceeded the ${overDue} still due on the booking; refund the excess`);
      }
      const [bk] = await tx.select({ state: bookings.state }).from(bookings).where(eq(bookings.id, order.bookingId)).limit(1);
      // A booking that is already confirmed or running is being paid for a due: there is nothing to confirm.
      const dueCollection = !!bk && bk.state !== 'pending_payment' && (COLLECTABLE_STATES as readonly string[]).includes(bk.state);
      try {
        if (!dueCollection) await this.bookings.confirmPendingPayment(tx, venue, order.bookingId);
      } catch (e) {
        // Late capture after the hold expired or the booking was cancelled: the money is recorded, never silently confirmed.
        if (e instanceof AppException && (e.code === 'HOLD_EXPIRED' || e.code === 'PAYMENT_STATE_CONFLICT')) {
          await this.openAttention(tx, venue.id, { bookingId: order.bookingId, paymentId: p!.id }, `payment_late:${p!.id}`, `Payment captured but the booking could not be confirmed (${e.code}); re-allocate or refund`);
        } else throw e;
      }
    } else if (order.membershipId) {
      await this.memberships.activateAfterPayment(tx, venue.id, order.membershipId);
    }
    await this.invoices.issueForPayment(tx, venue, actor, p!);
    if (order.bookingId) await this.dues.syncAttention(tx, venue.id, order.bookingId, actor);
    await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, actorLabel: actor ? null : `system:${source}`, action: 'payment.captured', entityType: 'payment', entityId: p!.id, after: { orderId: order.id, amountMinor: pp.amountMinor, source } }, tx);
    return { payment: p!, created: true };
  }

  private mismatch(order: OrderRow, pp: ProviderPayment): string | null {
    if (pp.providerOrderId !== order.providerOrderId) return 'order mismatch';
    if (pp.currency !== order.currency.trim()) return 'currency mismatch';
    if (pp.amountMinor !== Number(order.expectedAmountMinor)) return 'amount mismatch';
    return null;
  }

  private checkVerifyInput(order: OrderRow, b: z.infer<typeof verifyBody>): void {
    if (!order.providerOrderId || b.providerOrderId !== order.providerOrderId) throw new AppException('INVALID_INPUT', 'The provider order does not belong to this payment order', { fieldErrors: [{ path: 'providerOrderId', message: 'does not match the payment order', code: 'ownership' }] });
    if (!this.provider.verifyPaymentSignature(b.providerOrderId, b.providerPaymentId, b.signature)) throw new AppException('INVALID_INPUT', 'Invalid payment signature', { fieldErrors: [{ path: 'signature', message: 'invalid', code: 'invalid_signature' }] });
  }

  /** Verification step 1, OUTSIDE any transaction: checks the request against the order and asks the gateway for the payment. */
  async prepareVerify(venue: VenueScope, orderId: string, raw: unknown): Promise<ProviderPayment | null> {
    this.assertGateway();
    const b = parseInput(verifyBody, raw);
    const [order] = await this.db.select().from(paymentOrders).where(and(eq(paymentOrders.venueId, venue.id), eq(paymentOrders.id, orderId))).limit(1);
    if (!order) throw new AppException('NOT_FOUND', 'Payment order not found');
    this.checkVerifyInput(order, b);
    return this.provider.fetchPayment(b.providerPaymentId);
  }

  /** Browser-return verification step 2 (inside the transaction, no gateway I/O): signature, provider-side amount/status/ownership, then capture. */
  async verify(tx: Tx, venue: VenueScope, actor: string, orderId: string, raw: unknown, pp: ProviderPayment | null) {
    this.assertGateway();
    const b = parseInput(verifyBody, raw);
    const order = await this.lockOrderForCapture(tx, venue.id, orderId);
    this.checkVerifyInput(order, b);
    if (!pp || pp.providerPaymentId !== b.providerPaymentId || pp.status !== 'captured') throw new AppException('PAYMENT_STATE_CONFLICT', 'The gateway does not report this payment as captured', { details: { gatewayStatus: pp?.status ?? 'unknown' } });
    const bad = this.mismatch(order, pp);
    if (bad) throw new AppException('PAYMENT_STATE_CONFLICT', `The gateway payment does not match the order (${bad}); it was not applied`, { details: { reason: bad } });
    const { payment, created } = await this.capture(tx, venue, order, pp, actor, 'verify');
    const [o] = await tx.select().from(paymentOrders).where(eq(paymentOrders.id, order.id)).limit(1);
    return { payment: paymentOut(payment), order: this.orderOut(o!), applied: created };
  }

  // ------------------------------------------------------------ webhook

  /**
   * Signed provider callback. Always answers 200 for authentic events (so the gateway stops retrying) and records exactly one
   * effect per event id; duplicate deliveries, even concurrent ones, are serialized on the webhook_events unique index.
   */
  async handleWebhook(rawBody: Buffer | undefined, signature: string | undefined, eventId: string | undefined): Promise<{ status: WebhookOutcome }> {
    this.assertGateway();
    if (!rawBody || !this.provider.verifyWebhookSignature(rawBody, signature)) throw new AppException('FORBIDDEN', 'Invalid webhook signature');
    if (!eventId || eventId.length > 200) throw new AppException('INVALID_INPUT', 'x-razorpay-event-id header is required', { fieldErrors: [{ path: 'x-razorpay-event-id', message: 'required', code: 'required' }] });
    let json: unknown;
    try { json = JSON.parse(rawBody.toString('utf8')); } catch { throw new AppException('INVALID_INPUT', 'Malformed webhook body'); }
    const ev = parseInput(webhookBody, json);
    const pay = ev.payload.payment?.entity;
    const ref = ev.payload.refund?.entity;
    const redacted = { event: ev.event, paymentId: pay?.id, orderId: pay?.order_id, refundId: ref?.id, amount: pay?.amount ?? null, status: pay?.status ?? ref?.status ?? null };

    return this.txs.run(async (tx) => {
      const [row] = await tx.insert(webhookEvents).values({ provider: this.provider.name, eventId, signatureVerified: true, payloadRedacted: redacted }).onConflictDoNothing().returning({ id: webhookEvents.id });
      if (!row) return { status: 'duplicate' as const };
      const finish = async (status: WebhookOutcome) => {
        await tx.update(webhookEvents).set({ processingStatus: status, processedAt: this.clock.now() }).where(eq(webhookEvents.id, row.id));
        return { status };
      };
      if (ev.event === 'payment.captured' && pay?.order_id) {
        const [o] = await tx.select({ id: paymentOrders.id, venueId: paymentOrders.venueId }).from(paymentOrders).where(eq(paymentOrders.providerOrderId, pay.order_id)).limit(1);
        if (!o) return finish('unknown_order');
        const [v] = await tx.select().from(venues).where(eq(venues.id, o.venueId)).limit(1);
        const venue: VenueScope = { id: v!.id, orgId: v!.orgId, timezone: v!.timezone, currency: v!.currency.trim() };
        const order = await this.lockOrderForCapture(tx, venue.id, o.id);
        const pp: ProviderPayment = { providerPaymentId: pay.id, providerOrderId: pay.order_id, amountMinor: pay.amount ?? -1, currency: pay.currency ?? '', status: pay.status === 'captured' ? 'captured' : 'authorized', method: pay.method ?? 'unknown' };
        const bad = pp.status !== 'captured' ? 'not captured' : this.mismatch(order, pp);
        if (bad) {
          await this.openAttention(tx, venue.id, { bookingId: order.bookingId }, `payment_mismatch:${pay.id}`, `Webhook payment ${pay.id} rejected: ${bad}`);
          await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorLabel: 'system:webhook', action: 'payment.webhook_rejected', entityType: 'payment_order', entityId: order.id, reason: bad }, tx);
          return finish('rejected_mismatch');
        }
        try {
          await this.capture(tx, venue, order, pp, null, 'webhook');
        } catch (e) {
          // A provider payment id owned by another order is a bad delivery, not a reason for the gateway to retry forever.
          if (!(e instanceof AppException && e.code === 'PAYMENT_STATE_CONFLICT' && e.message.includes('another order'))) throw e;
          await this.openAttention(tx, venue.id, { bookingId: order.bookingId }, `payment_mismatch:${pay.id}`, `Webhook payment ${pay.id} rejected: belongs to another order`);
          await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorLabel: 'system:webhook', action: 'payment.webhook_rejected', entityType: 'payment_order', entityId: order.id, reason: 'payment belongs to another order' }, tx);
          return finish('rejected_mismatch');
        }
        return finish('processed');
      }
      if ((ev.event === 'refund.processed' || ev.event === 'refund.failed') && ref?.id) {
        const state = ev.event === 'refund.processed' ? 'processed' : 'failed';
        // The callback can beat the HTTP response that carries the provider refund id: fall back to the intent key we attached as a note.
        const notes = ref.notes && typeof ref.notes === 'object' && !Array.isArray(ref.notes) ? (ref.notes as Record<string, unknown>) : {};
        const intentKey = typeof notes['intent_key'] === 'string' ? notes['intent_key'] : null;
        // Lock order is intent first, then refund (the same as PaymentIntentsService.record), so the two paths cannot deadlock.
        const [known] = await tx.select({ id: refunds.id }).from(refunds).where(eq(refunds.providerRefundId, ref.id)).limit(1);
        let intent: typeof paymentIntents.$inferSelect | undefined;
        if (known) [intent] = await tx.select().from(paymentIntents).where(eq(paymentIntents.refundId, known.id)).limit(1).for('update');
        else if (intentKey) [intent] = await tx.select().from(paymentIntents).where(and(eq(paymentIntents.idempotencyKey, intentKey), eq(paymentIntents.kind, 'refund'))).limit(1).for('update');
        const refundId = known?.id ?? intent?.refundId ?? null;
        const [r] = refundId ? await tx.select().from(refunds).where(eq(refunds.id, refundId)).limit(1).for('no key update') : [];
        if (!r) return finish('unknown_order');
        if (intent && intent.state !== 'succeeded' && intent.state !== 'failed') {
          await tx.update(paymentIntents).set({ state: state === 'processed' ? 'succeeded' : 'failed', providerRef: ref.id, version: sql`${paymentIntents.version} + 1`, updatedAt: this.clock.now() }).where(eq(paymentIntents.id, intent.id));
        }
        if (r.state === 'requested' || r.state === 'processing') {
          await tx.update(refunds).set({ state, providerRefundId: r.providerRefundId ?? ref.id, version: sql`${refunds.version} + 1`, updatedAt: this.clock.now() }).where(eq(refunds.id, r.id));
          if (state === 'processed') await this.core.creditNoteForProcessedRefund(tx, r.id);
          if (state === 'failed') {
            const [pay2] = await tx.select({ venueId: payments.venueId, bookingId: payments.bookingId }).from(payments).where(eq(payments.id, r.paymentId)).limit(1);
            if (pay2) await this.core.openRefundFailedCase(tx, pay2.venueId, r, pay2.bookingId);
          }
        }
        return finish('processed');
      }
      return finish('ignored');
    });
  }

  // ------------------------------------------------------------ reconciliation

  /**
   * Job entry point. First settles stuck payment intents (a gateway call whose result was never recorded), then settles orders whose
   * callback never arrived by asking the gateway. Gateway reads happen outside transactions; each capture is its own short transaction.
   */
  async reconcile(opts: { olderThanMs?: number; limit?: number; intentStaleMs?: number } = {}): Promise<{ checked: number; captured: number; mismatched: number; intents: { checked: number; succeeded: number; failed: number; stillOpen: number } }> {
    this.assertGateway();
    const intents = await this.intents.reconcile({ staleMs: opts.intentStaleMs });
    const cutoff = new Date(this.clock.now().getTime() - (opts.olderThanMs ?? 60_000));
    const due = await this.db.select({ id: paymentOrders.id, venueId: paymentOrders.venueId, providerOrderId: paymentOrders.providerOrderId }).from(paymentOrders)
      .where(and(inArray(paymentOrders.state, ['created', 'pending']), isNotNull(paymentOrders.providerOrderId), lt(paymentOrders.createdAt, cutoff))).orderBy(asc(paymentOrders.createdAt)).limit(opts.limit ?? 100);
    let captured = 0;
    let mismatched = 0;
    for (const d of due) {
      const gatewayPayments = (await this.provider.listOrderPayments(d.providerOrderId!)).filter((x) => x.status === 'captured'); // no transaction open
      if (gatewayPayments.length === 0) continue;
      await this.txs.run(async (tx) => {
        const [v] = await tx.select().from(venues).where(eq(venues.id, d.venueId)).limit(1);
        const venue: VenueScope = { id: v!.id, orgId: v!.orgId, timezone: v!.timezone, currency: v!.currency.trim() };
        const order = await this.lockOrderForCapture(tx, d.venueId, d.id);
        if (!order.providerOrderId || (order.state !== 'created' && order.state !== 'pending')) return;
        for (const pp of gatewayPayments) {
          const bad = this.mismatch(order, pp);
          if (bad) {
            mismatched++;
            await this.openAttention(tx, venue.id, { bookingId: order.bookingId }, `payment_mismatch:${pp.providerPaymentId}`, `Reconciliation: payment ${pp.providerPaymentId} rejected: ${bad}`);
          } else if ((await this.capture(tx, venue, order, pp, null, 'reconcile')).created) captured++;
        }
      });
    }
    return { checked: due.length, captured, mismatched, intents };
  }

  /**
   * Settles ONE order from what the gateway reports (used by autopay after a recurring charge, and safe to repeat): reads the order's
   * payments with no transaction open, then captures the matching captured payment in its own short transaction. Idempotent per provider payment.
   */
  async settleOrder(venueId: string, orderId: string, source: string): Promise<{ captured: boolean; paymentId: string | null; mismatch: string | null }> {
    this.assertGateway();
    const [o] = await this.db.select().from(paymentOrders).where(and(eq(paymentOrders.venueId, venueId), eq(paymentOrders.id, orderId))).limit(1);
    if (!o) throw new AppException('NOT_FOUND', 'Payment order not found');
    if (!o.providerOrderId) return { captured: false, paymentId: null, mismatch: null };
    const gatewayPayments = (await this.provider.listOrderPayments(o.providerOrderId)).filter((x) => x.status === 'captured');
    if (gatewayPayments.length === 0) return { captured: false, paymentId: null, mismatch: null };
    return this.txs.run(async (tx) => {
      const [v] = await tx.select().from(venues).where(eq(venues.id, venueId)).limit(1);
      const venue: VenueScope = { id: v!.id, orgId: v!.orgId, timezone: v!.timezone, currency: v!.currency.trim() };
      const order = await this.lockOrderForCapture(tx, venueId, orderId);
      for (const pp of gatewayPayments) {
        const bad = this.mismatch(order, pp);
        if (bad) {
          await this.openAttention(tx, venue.id, { bookingId: order.bookingId }, `payment_mismatch:${pp.providerPaymentId}`, `${source}: payment ${pp.providerPaymentId} rejected: ${bad}`);
          return { captured: false, paymentId: null, mismatch: bad };
        }
        const { payment } = await this.capture(tx, venue, order, pp, null, source);
        return { captured: true, paymentId: payment.id, mismatch: null };
      }
      return { captured: false, paymentId: null, mismatch: null };
    });
  }

  // ------------------------------------------------------------ refunds and lists

  /** Refund phase 1 (inside the caller's transaction, no gateway call): records the refund as `requested` plus its payment intent. */
  async createRefund(tx: Tx, venue: VenueScope, actor: string, paymentId: string, headerKey: string, raw: unknown) {
    const b = parseInput(refundBody, raw);
    const [p] = await tx.select().from(payments).where(and(eq(payments.venueId, venue.id), eq(payments.id, paymentId))).limit(1).for('no key update');
    if (!p) throw new AppException('NOT_FOUND', 'Payment not found');
    assertVersion(Number(p.version), b.expectedVersion, 'payment');
    const r = await this.core.refundLocked(tx, venue, actor, p, Number(b.amountMinor), b.reason ?? null, `admin:${p.id}:${headerKey}`, { source: 'admin_override' });
    const [u] = await tx.select({ v: payments.version }).from(payments).where(eq(payments.id, p.id)).limit(1);
    return { refundId: r.id, paymentVersion: Number(u!.v) };
  }

  /** Refund phases 2 and 3, outside any transaction: sends the refund to the gateway through its intent and renders the settled row. */
  async finishRefund(venue: VenueScope, phase1: { refundId: string; paymentVersion: number }) {
    const [r] = await this.intents.settleRefunds([phase1.refundId]);
    return { ...refundOut(r!, venue.currency), paymentVersion: phase1.paymentVersion };
  }

  /**
   * Collect a due in cash (U-9): records a captured cash payment against the booking, bounded by the outstanding balance, and issues its
   * receipt. Gateway collection goes through the normal order flow, which prices the order at the same balance.
   */
  async collectCashDue(tx: Tx, venue: VenueScope, actor: string, bookingId: string, raw: unknown) {
    const b = parseInput(z.strictObject({
      amountMinor: z.string().regex(/^\d{1,15}$/).optional(),
      /** How the money arrived. UPI is a transfer the venue received outside the app; the UTR is optional for staff but unique when given. */
      method: z.enum(['cash', 'upi']).default('cash'),
      utr: z.string().trim().min(6).max(40).optional(),
      note: z.string().trim().max(500).optional(),
    }), raw);
    const booking = await this.bookings.lockBooking(tx, venue.id, bookingId);
    if (!(COLLECTABLE_STATES as readonly string[]).includes(booking.state)) throw new AppException('INVALID_TRANSITION', `A ${booking.state} booking cannot be paid`);
    const before = await this.dues.balanceOf(tx, venue.id, booking.id);
    if (before.dueMinor <= 0) throw new AppException('PAYMENT_STATE_CONFLICT', 'Nothing is outstanding on this booking');
    const amount = b.amountMinor === undefined ? before.dueMinor : Number(b.amountMinor);
    if (amount <= 0 || amount > before.dueMinor) {
      throw new AppException('INVALID_INPUT', 'The amount must be between 1 and the outstanding balance', { fieldErrors: [{ path: 'amountMinor', message: 'must be positive and at most the outstanding balance', code: 'out_of_range' }], details: { dueMinor: String(before.dueMinor) } });
    }
    let payment;
    if (b.method === 'upi') {
      const utr = b.utr?.toUpperCase() ?? null;
      if (utr) {
        const [dup] = await tx.select({ id: payments.id }).from(payments).where(and(eq(payments.venueId, venue.id), eq(payments.utr, utr))).limit(1);
        if (dup) throw new AppException('DUPLICATE_UTR', 'This UTR was already used for another payment', { fieldErrors: [{ path: 'utr', message: 'already used', code: 'duplicate_utr' }] });
      }
      payment = await this.core.recordUpi(tx, venue, actor, { bookingId: booking.id }, amount, utr, b.note ?? null);
    } else {
      payment = await this.core.recordCash(tx, venue, actor, { bookingId: booking.id }, amount);
    }
    const after = await this.dues.syncAttention(tx, venue.id, booking.id, actor);
    const [receipt] = await tx.select({ id: invoices.id, number: invoices.number }).from(invoices).where(eq(invoices.paymentId, payment.id)).limit(1);
    return { payment: paymentOut(payment), receiptId: receipt?.id ?? null, receiptNumber: receipt?.number ?? null, balance: { due: moneyOut(after.dueMinor, venue.currency) } };
  }

  /**
   * Mark unpaid: reverses a MANUAL payment (cash or UPI) recorded by mistake. The ledger stays append-only: the payment row is kept with
   * state `voided` (plus who, when and why), so every balance, spend and cash figure that counts captured payments stops counting it, the
   * invoice and the receipt already issued stay untouched, and the booking owes the money again (the collect-payment case returns).
   * Gateway payments and payments with a refund are refused: those are corrected with a refund. Idempotent per payment.
   */
  async voidManualPayment(tx: Tx, venue: VenueScope, actor: string, paymentId: string, raw: unknown) {
    const b = parseInput(voidBody, raw);
    const [seen] = await tx.select({ bookingId: payments.bookingId }).from(payments).where(and(eq(payments.venueId, venue.id), eq(payments.id, paymentId))).limit(1);
    if (!seen) throw new AppException('NOT_FOUND', 'Payment not found');
    if (!seen.bookingId) throw new AppException('PAYMENT_STATE_CONFLICT', 'Only payments recorded against a booking can be marked unpaid');
    // Lock order is booking, then payment (the same order the collection paths use).
    const booking = await this.bookings.lockBooking(tx, venue.id, seen.bookingId);
    const [p] = await tx.select().from(payments).where(and(eq(payments.venueId, venue.id), eq(payments.id, paymentId))).limit(1).for('no key update');
    if (!p) throw new AppException('NOT_FOUND', 'Payment not found');
    if (p.state === 'voided') return { payment: paymentOut(p), replayed: true, balance: { due: moneyOut((await this.dues.balanceOf(tx, venue.id, booking.id)).dueMinor, venue.currency) } };
    if (p.method === 'razorpay' || p.providerPaymentId) throw new AppException('PAYMENT_STATE_CONFLICT', 'A gateway payment cannot be marked unpaid; refund it instead');
    if (p.state !== 'captured') throw new AppException('PAYMENT_STATE_CONFLICT', `Payment is ${p.state}; only a captured cash or UPI payment can be marked unpaid`);
    if (await this.core.refundedMinor(tx, venue.id, p.id) > 0) throw new AppException('PAYMENT_STATE_CONFLICT', 'This payment was already refunded and cannot be marked unpaid');
    if (!(COLLECTABLE_STATES as readonly string[]).includes(booking.state)) throw new AppException('INVALID_TRANSITION', `A ${booking.state} booking cannot have a payment marked unpaid; refund it instead`);
    const now = this.clock.now();
    const [u] = await tx.update(payments).set({ state: 'voided', voidedAt: now, voidedBy: actor, voidReason: b.reason ?? null, version: sql`${payments.version} + 1`, updatedAt: now }).where(and(eq(payments.id, p.id), eq(payments.state, 'captured'))).returning();
    await this.audit.record({
      orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'payment.voided', entityType: 'payment', entityId: p.id, reason: b.reason ?? null,
      before: { state: 'captured', amountMinor: String(p.amountMinor), method: p.method, utr: p.utr, bookingId: p.bookingId }, after: { state: 'voided', bookingId: p.bookingId },
    }, tx);
    const after = await this.dues.syncAttention(tx, venue.id, booking.id, actor);
    return { payment: paymentOut(u!), replayed: false, balance: { due: moneyOut(after.dueMinor, venue.currency) } };
  }

  /**
   * Part-payment of a customer's dues in cash (U-9): the amount is applied to the oldest outstanding bookings first, each allocation is a
   * captured cash payment with its own receipt, and the total is bounded by what the customer owes. Bookings are locked oldest first,
   * the same order for every caller, so concurrent collections cannot deadlock.
   */
  async collectCustomerDuesCash(tx: Tx, venue: VenueScope, actor: string, customerId: string, raw: unknown) {
    const b = parseInput(z.strictObject({ amountMinor: z.string().regex(/^\d{1,15}$/) }), raw);
    const [c] = await tx.select({ id: customers.id }).from(customers).where(and(eq(customers.venueId, venue.id), eq(customers.id, customerId))).limit(1);
    if (!c) throw new AppException('NOT_FOUND', 'Customer not found');
    const ids = await this.dues.dueBookingIds(tx, venue.id, customerId);
    const locked: { id: string; reference: string; dueMinor: number }[] = [];
    for (const id of ids) {
      const booking = await this.bookings.lockBooking(tx, venue.id, id);
      const bal = await this.dues.balanceOf(tx, venue.id, id);
      if (bal.dueMinor > 0 && (DUE_STATES as readonly string[]).includes(booking.state)) locked.push({ id, reference: booking.reference, dueMinor: bal.dueMinor });
    }
    const totalDue = locked.reduce((s, x) => s + x.dueMinor, 0);
    let left = Number(b.amountMinor);
    if (totalDue <= 0) throw new AppException('PAYMENT_STATE_CONFLICT', 'Nothing is outstanding for this customer');
    if (left <= 0 || left > totalDue) {
      throw new AppException('INVALID_INPUT', 'The amount must be between 1 and the customer\'s outstanding dues', { fieldErrors: [{ path: 'amountMinor', message: 'must be positive and at most the outstanding dues', code: 'out_of_range' }], details: { dueMinor: String(totalDue) } });
    }
    const collected = left;
    const allocations = [];
    for (const x of locked) {
      if (left <= 0) break;
      const take = Math.min(left, x.dueMinor);
      const payment = await this.core.recordCash(tx, venue, actor, { bookingId: x.id }, take);
      const after = await this.dues.syncAttention(tx, venue.id, x.id, actor);
      const [receipt] = await tx.select({ id: invoices.id, number: invoices.number }).from(invoices).where(eq(invoices.paymentId, payment.id)).limit(1);
      allocations.push({ bookingId: x.id, bookingReference: x.reference, paymentId: payment.id, amount: moneyOut(take, venue.currency), receiptId: receipt?.id ?? null, receiptNumber: receipt?.number ?? null, dueAfter: moneyOut(after.dueMinor, venue.currency) });
      left -= take;
    }
    return { customerId, collected: moneyOut(collected, venue.currency), remainingDue: moneyOut(totalDue - collected, venue.currency), allocations };
  }

  /**
   * The payments ledger: every payment with who paid, what it was for, the mode (UPI or cash), the UTR and the status. Filters: method, status
   * and a date range on when the payment was taken (captured) or created.
   */
  async listPayments(venue: VenueScope, q: { cursor?: string; limit?: unknown; method?: string; status?: string; from?: string; to?: string }) {
    const limit = parseLimit(q.limit);
    const cursor = decodeCursor(q.cursor);
    const when = sql`coalesce(${payments.capturedAt}, ${payments.createdAt})`;
    const from = q.from && !Number.isNaN(Date.parse(q.from)) ? new Date(q.from) : null;
    const to = q.to && !Number.isNaN(Date.parse(q.to)) ? new Date(q.to) : null;
    const rows = await this.db.select({ p: payments, reference: bookings.reference, bookingCustomer: bookings.customerId, memberCustomer: customerMemberships.customerId })
      .from(payments)
      .leftJoin(bookings, and(eq(bookings.venueId, payments.venueId), eq(bookings.id, payments.bookingId)))
      .leftJoin(customerMemberships, and(eq(customerMemberships.venueId, payments.venueId), eq(customerMemberships.id, payments.membershipId)))
      .where(and(
        eq(payments.venueId, venue.id),
        q.method === 'cash' || q.method === 'upi' || q.method === 'razorpay' ? eq(payments.method, q.method) : undefined,
        q.status ? eq(payments.state, q.status as PaymentRow['state']) : undefined,
        from ? sql`${when} >= ${from}` : undefined,
        to ? sql`${when} < ${to}` : undefined,
        cursor ? or(lt(payments.createdAt, new Date(cursor.t)), and(eq(payments.createdAt, new Date(cursor.t)), lt(payments.id, cursor.id))) : undefined,
      ))
      .orderBy(desc(payments.createdAt), desc(payments.id)).limit(limit + 1);
    const items = rows.slice(0, limit);
    const ids = [...new Set(items.map((r) => r.bookingCustomer ?? r.memberCustomer).filter((x): x is string => Boolean(x)))];
    const people = ids.length ? await this.db.select({ id: customers.id, name: customers.displayName, phone: customers.phoneNormalized }).from(customers).where(and(eq(customers.venueId, venue.id), inArray(customers.id, ids))) : [];
    const who = new Map(people.map((c) => [c.id, c]));
    const last = items[items.length - 1];
    return {
      items: items.map((r) => {
        const c = who.get(r.bookingCustomer ?? r.memberCustomer ?? '');
        return { ...paymentOut(r.p), bookingReference: r.reference ?? null, customerName: c?.name ?? null, customerPhone: c?.phone ?? null, source: r.p.bookingId ? 'booking' : r.p.membershipId ? 'membership' : 'other' };
      }),
      nextCursor: rows.length > limit && last ? encodeCursor({ t: last.p.createdAt.toISOString(), id: last.p.id }) : null,
    };
  }

  async listRefunds(venue: VenueScope, q: { cursor?: string; limit?: unknown }) {
    const limit = parseLimit(q.limit);
    const cursor = decodeCursor(q.cursor);
    const rows = await this.db.select().from(refunds).where(and(eq(refunds.venueId, venue.id), cursor ? or(lt(refunds.createdAt, new Date(cursor.t)), and(eq(refunds.createdAt, new Date(cursor.t)), lt(refunds.id, cursor.id))) : undefined))
      .orderBy(desc(refunds.createdAt), desc(refunds.id)).limit(limit + 1);
    const items = rows.slice(0, limit);
    const last = items[items.length - 1];
    return { items: items.map((r) => refundOut(r, venue.currency)), nextCursor: rows.length > limit && last ? encodeCursor({ t: last.createdAt.toISOString(), id: last.id }) : null };
  }
}
