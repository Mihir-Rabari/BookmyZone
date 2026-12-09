import { Injectable } from '@nestjs/common';
import { NO_REASON } from '../../common/zod-body';
import { and, asc, eq, ne, sql } from 'drizzle-orm';
import type { VenueScope } from '../../common/auth/principal';
import { ClockService } from '../../common/clock';
import type { Tx } from '../../common/db/tx';
import { AppException } from '../../common/errors/app-exception';
import { attentionCases, paymentIntents, payments, refunds, venues } from '../../db/schema';
import type { Reader } from '../bookings/booking-context.service';
import { AuditService } from '../audit/audit.service';
import { InvoicesService } from '../billing/invoices.service';

export type PaymentRow = typeof payments.$inferSelect;
export type RefundRow = typeof refunds.$inferSelect;

export const refundOut = (r: RefundRow, currency: string) => ({
  id: r.id, paymentId: r.paymentId, amount: { amountMinor: String(r.amountMinor), currency }, state: r.state, reason: r.reason,
  providerRefundId: r.providerRefundId, feeSnapshot: r.feeSnapshot ?? null, version: Number(r.version), createdAt: r.createdAt.toISOString(),
});
export const paymentOut = (p: PaymentRow) => ({
  id: p.id, orderId: p.orderId, bookingId: p.bookingId, membershipId: p.membershipId, amount: { amountMinor: String(p.amountMinor), currency: p.currency.trim() },
  method: p.method, state: p.state, providerPaymentId: p.providerPaymentId, utr: p.utr, note: p.note, capturedAt: p.capturedAt?.toISOString() ?? null, voidedAt: p.voidedAt?.toISOString() ?? null, voidReason: p.voidReason, version: Number(p.version), createdAt: p.createdAt.toISOString(),
});

/** The `refund` block of a cancellation response. `requested` and `processing` both read as processing. */
export const cancelRefundBlock = (rows: RefundRow[], requiredMinor: string, feeMinor: string, currency: string) => ({
  requiredMinor, refundedMinor: String(rows.filter((x) => x.state !== 'failed').reduce((n, x) => n + Number(x.amountMinor), 0)), feeMinor,
  state: rows.length === 0 ? 'none' : rows.some((x) => x.state === 'failed') ? 'failed' : rows.every((x) => x.state === 'processed') ? 'processed' : 'processing',
  refunds: rows.map((x) => refundOut(x, currency)),
});

/** Payment ledger primitives shared by bookings (cash capture, cancellation refunds) and the payments module. No dependency on BookingsService. */
@Injectable()
export class PaymentsCoreService {
  constructor(
    private readonly clock: ClockService,
    private readonly audit: AuditService,
    private readonly invoices: InvoicesService,
  ) {}

  /** Cash taken at the desk is a captured payment immediately. */
  async recordCash(tx: Tx, venue: VenueScope, actor: string, t: { bookingId?: string; membershipId?: string }, amountMinor: number): Promise<PaymentRow> {
    const now = this.clock.now();
    const [p] = await tx.insert(payments).values({
      venueId: venue.id, bookingId: t.bookingId ?? null, membershipId: t.membershipId ?? null, amountMinor, currency: venue.currency, method: 'cash', state: 'captured', capturedAt: now, recordedBy: actor,
    }).returning();
    await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'payment.cash_recorded', entityType: 'payment', entityId: p!.id, after: { amountMinor, bookingId: t.bookingId, membershipId: t.membershipId } }, tx);
    await this.invoices.issueForPayment(tx, venue, actor, p!);
    return p!;
  }

  /** A UPI payment the venue received outside the app and an admin confirmed with its UTR. Captured immediately; no gateway involved. */
  async recordUpi(tx: Tx, venue: VenueScope, actor: string, t: { bookingId?: string; membershipId?: string }, amountMinor: number, utr: string | null, note: string | null): Promise<PaymentRow> {
    const now = this.clock.now();
    const [p] = await tx.insert(payments).values({
      venueId: venue.id, bookingId: t.bookingId ?? null, membershipId: t.membershipId ?? null, amountMinor, currency: venue.currency, method: 'upi', state: 'captured', capturedAt: now, recordedBy: actor, utr, note,
    }).returning();
    await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'payment.upi_confirmed', entityType: 'payment', entityId: p!.id, after: { amountMinor, bookingId: t.bookingId, membershipId: t.membershipId, utr, note } }, tx);
    await this.invoices.issueForPayment(tx, venue, actor, p!);
    return p!;
  }

  /** Tells staff a customer's refund did not go through (the money is refundable again). Deduplicated per refund. */
  async openRefundFailedCase(tx: Tx, venueId: string, refund: Pick<RefundRow, 'id' | 'paymentId'>, bookingId: string | null): Promise<void> {
    await tx.insert(attentionCases).values({
      venueId, bookingId, paymentId: refund.paymentId, kind: 'other', dedupeKey: `refund_failed:${refund.id}`,
      reason: 'The gateway refund failed; the customer has not been refunded. Retry the refund from the payment; once a retry succeeds, resolve this case from the attention list',
    }).onConflictDoNothing();
  }

  /** Issues the credit note of a refund that just became `processed` (gateway result, webhook). The caller holds the refund row lock; idempotent per refund. */
  async creditNoteForProcessedRefund(tx: Tx, refundId: string): Promise<void> {
    const [r] = await tx.select().from(refunds).where(eq(refunds.id, refundId)).limit(1);
    if (!r || r.state !== 'processed') return;
    const [p] = await tx.select().from(payments).where(eq(payments.id, r.paymentId)).limit(1);
    const [v] = await tx.select().from(venues).where(eq(venues.id, r.venueId)).limit(1);
    if (!p || !v) return;
    await this.invoices.issueCreditNoteForRefund(tx, { id: v.id, orgId: v.orgId, timezone: v.timezone, currency: v.currency.trim() }, null, r, p);
  }

  async refundedMinor(r: Reader, venueId: string, paymentId: string): Promise<number> {
    const [x] = await r.select({ n: sql<string>`coalesce(sum(${refunds.amountMinor}), 0)::text` }).from(refunds).where(and(eq(refunds.venueId, venueId), eq(refunds.paymentId, paymentId), ne(refunds.state, 'failed')));
    return Number(x?.n ?? 0);
  }

  /**
   * Creates one refund against a payment the caller has LOCKED (FOR NO KEY UPDATE). The refundable amount is
   * captured minus every non-failed refund, so concurrent refunds (serialized by that lock) can never exceed the capture.
   */
  async refundLocked(tx: Tx, venue: VenueScope, actor: string | null, p: PaymentRow, amountMinor: number, reason: string | null, idemKey: string, feeSnapshot?: unknown): Promise<RefundRow> {
    if (p.state !== 'captured') throw new AppException('PAYMENT_STATE_CONFLICT', `Payment is ${p.state}; only captured payments can be refunded`);
    if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) throw new AppException('INVALID_INPUT', 'Refund amount must be a positive integer', { fieldErrors: [{ path: 'amountMinor', message: 'must be positive' }] });
    const refundable = Number(p.amountMinor) - (await this.refundedMinor(tx, venue.id, p.id));
    if (amountMinor > refundable) throw new AppException('REFUND_LIMIT', 'The refund exceeds the refundable amount', { details: { refundableMinor: String(refundable), requestedMinor: String(amountMinor) } });
    // Cash and manual refunds are handed back at the desk. A gateway refund is only RECORDED here (state `requested`, which already
    // counts against the refundable amount) together with its payment intent; the gateway is called after this transaction commits
    // (PaymentIntentsService), never inside it.
    const state: RefundRow['state'] = p.providerPaymentId ? 'requested' : 'processed';
    const [row] = await tx.insert(refunds).values({
      venueId: venue.id, paymentId: p.id, amountMinor, feeSnapshot: (feeSnapshot ?? null) as never, providerRefundId: null, state, reason: reason ?? NO_REASON, idempotencyKey: idemKey, requestedBy: actor,
    }).returning();
    if (p.providerPaymentId) {
      await tx.insert(paymentIntents).values({ venueId: venue.id, kind: 'refund', idempotencyKey: `refund:${row!.id}`, refundId: row!.id, providerPaymentId: p.providerPaymentId, amountMinor, currency: p.currency });
    }
    await tx.update(payments).set({ version: sql`${payments.version} + 1`, updatedAt: this.clock.now() }).where(eq(payments.id, p.id));
    await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'refund.created', entityType: 'refund', entityId: row!.id, reason: reason ?? null, after: { paymentId: p.id, amountMinor, state, source: (feeSnapshot as { source?: string } | null | undefined)?.source ?? 'cancellation' } }, tx);
    // Money handed back at the desk is final now: correct the invoice with a credit note. Gateway refunds get theirs when they are processed.
    if (state === 'processed') await this.invoices.issueCreditNoteForRefund(tx, venue, actor, row!, p);
    return row!;
  }

  /** Locks and returns the captured payments of a booking in the one global order (id). */
  async lockBookingPayments(tx: Tx, venueId: string, bookingId: string): Promise<PaymentRow[]> {
    return tx.select().from(payments).where(and(eq(payments.venueId, venueId), eq(payments.bookingId, bookingId), eq(payments.state, 'captured'))).orderBy(asc(payments.id)).for('no key update');
  }

  /** Spreads a refund over the booking's captured payments (oldest id first): a cancellation refund, or the refund of unused time when a session ends early (`idemPrefix`). Idempotent per payment. */
  async refundBooking(tx: Tx, venue: VenueScope, actor: string, bookingId: string, amountMinor: number, reason: string | null, feeSnapshot: unknown, idemPrefix?: string): Promise<RefundRow[]> {
    const out: RefundRow[] = [];
    let left = amountMinor;
    for (const p of await this.lockBookingPayments(tx, venue.id, bookingId)) {
      if (left <= 0) break;
      const refundable = Number(p.amountMinor) - (await this.refundedMinor(tx, venue.id, p.id));
      const take = Math.min(refundable, left);
      if (take <= 0) continue;
      out.push(await this.refundLocked(tx, venue, actor, p, take, reason, `${idemPrefix ?? `cancel:${bookingId}`}:${p.id}`, feeSnapshot));
      left -= take;
    }
    return out;
  }
}
