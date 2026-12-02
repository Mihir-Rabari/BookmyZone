import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, ne, sql } from 'drizzle-orm';
import type { VenueScope } from '../../common/auth/principal';
import { ClockService } from '../../common/clock';
import type { Tx } from '../../common/db/tx';
import { AppException } from '../../common/errors/app-exception';
import { attentionCases, payments, refunds } from '../../db/schema';
import type { Reader } from '../bookings/booking-context.service';
import { AuditService } from '../audit/audit.service';
import { PAYMENT_PROVIDER, type PaymentProvider } from './provider';

export type PaymentRow = typeof payments.$inferSelect;
export type RefundRow = typeof refunds.$inferSelect;

export const refundOut = (r: RefundRow, currency: string) => ({
  id: r.id, paymentId: r.paymentId, amount: { amountMinor: String(r.amountMinor), currency }, state: r.state, reason: r.reason,
  providerRefundId: r.providerRefundId, feeSnapshot: r.feeSnapshot ?? null, version: Number(r.version), createdAt: r.createdAt.toISOString(),
});
export const paymentOut = (p: PaymentRow) => ({
  id: p.id, orderId: p.orderId, bookingId: p.bookingId, membershipId: p.membershipId, amount: { amountMinor: String(p.amountMinor), currency: p.currency.trim() },
  method: p.method, state: p.state, providerPaymentId: p.providerPaymentId, capturedAt: p.capturedAt?.toISOString() ?? null, version: Number(p.version), createdAt: p.createdAt.toISOString(),
});

/** Payment ledger primitives shared by bookings (cash capture, cancellation refunds) and the payments module. No dependency on BookingsService. */
@Injectable()
export class PaymentsCoreService {
  constructor(
    @Inject(PAYMENT_PROVIDER) readonly provider: PaymentProvider,
    private readonly clock: ClockService,
    private readonly audit: AuditService,
  ) {}

  /** Cash taken at the desk is a captured payment immediately. */
  async recordCash(tx: Tx, venue: VenueScope, actor: string, t: { bookingId?: string; membershipId?: string }, amountMinor: number): Promise<PaymentRow> {
    const now = this.clock.now();
    const [p] = await tx.insert(payments).values({
      venueId: venue.id, bookingId: t.bookingId ?? null, membershipId: t.membershipId ?? null, amountMinor, currency: venue.currency, method: 'cash', state: 'captured', capturedAt: now, recordedBy: actor,
    }).returning();
    await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'payment.cash_recorded', entityType: 'payment', entityId: p!.id, after: { amountMinor, bookingId: t.bookingId, membershipId: t.membershipId } }, tx);
    return p!;
  }

  /** Tells staff a customer's refund did not go through (the money is refundable again). Deduplicated per refund. */
  async openRefundFailedCase(tx: Tx, venueId: string, refund: Pick<RefundRow, 'id' | 'paymentId'>, bookingId: string | null): Promise<void> {
    await tx.insert(attentionCases).values({
      venueId, bookingId, paymentId: refund.paymentId, kind: 'other', dedupeKey: `refund_failed:${refund.id}`,
      reason: 'The gateway refund failed; the customer has not been refunded. Retry the refund from the payment; once a retry succeeds, resolve this case from the attention list',
    }).onConflictDoNothing();
  }

  async refundedMinor(r: Reader, venueId: string, paymentId: string): Promise<number> {
    const [x] = await r.select({ n: sql<string>`coalesce(sum(${refunds.amountMinor}), 0)::text` }).from(refunds).where(and(eq(refunds.venueId, venueId), eq(refunds.paymentId, paymentId), ne(refunds.state, 'failed')));
    return Number(x?.n ?? 0);
  }

  /**
   * Creates one refund against a payment the caller has LOCKED (FOR NO KEY UPDATE). The refundable amount is
   * captured minus every non-failed refund, so concurrent refunds (serialized by that lock) can never exceed the capture.
   */
  async refundLocked(tx: Tx, venue: VenueScope, actor: string | null, p: PaymentRow, amountMinor: number, reason: string, idemKey: string, feeSnapshot?: unknown): Promise<RefundRow> {
    if (p.state !== 'captured') throw new AppException('PAYMENT_STATE_CONFLICT', `Payment is ${p.state}; only captured payments can be refunded`);
    if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) throw new AppException('INVALID_INPUT', 'Refund amount must be a positive integer', { fieldErrors: [{ path: 'amountMinor', message: 'must be positive' }] });
    const refundable = Number(p.amountMinor) - (await this.refundedMinor(tx, venue.id, p.id));
    if (amountMinor > refundable) throw new AppException('REFUND_LIMIT', 'The refund exceeds the refundable amount', { details: { refundableMinor: String(refundable), requestedMinor: String(amountMinor) } });
    let providerRefundId: string | null = null;
    let state: RefundRow['state'] = 'processed'; // cash and manual refunds are handed back at the desk
    if (p.providerPaymentId) {
      const pr = await this.provider.createRefund({ providerPaymentId: p.providerPaymentId, amountMinor, idempotencyKey: idemKey });
      providerRefundId = pr.providerRefundId;
      state = pr.state === 'failed' ? 'failed' : pr.state;
    }
    const [row] = await tx.insert(refunds).values({
      venueId: venue.id, paymentId: p.id, amountMinor, feeSnapshot: (feeSnapshot ?? null) as never, providerRefundId, state, reason, idempotencyKey: idemKey, requestedBy: actor,
    }).returning();
    await tx.update(payments).set({ version: sql`${payments.version} + 1`, updatedAt: this.clock.now() }).where(eq(payments.id, p.id));
    if (state === 'failed') await this.openRefundFailedCase(tx, venue.id, row!, p.bookingId);
    await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'refund.created', entityType: 'refund', entityId: row!.id, reason, after: { paymentId: p.id, amountMinor, state } }, tx);
    return row!;
  }

  /** Locks and returns the captured payments of a booking in the one global order (id). */
  async lockBookingPayments(tx: Tx, venueId: string, bookingId: string): Promise<PaymentRow[]> {
    return tx.select().from(payments).where(and(eq(payments.venueId, venueId), eq(payments.bookingId, bookingId), eq(payments.state, 'captured'))).orderBy(asc(payments.id)).for('no key update');
  }

  /** Cancellation refund: spreads `amountMinor` over the booking's captured payments (oldest id first). Idempotent per payment. */
  async refundBooking(tx: Tx, venue: VenueScope, actor: string, bookingId: string, amountMinor: number, reason: string, feeSnapshot: unknown): Promise<RefundRow[]> {
    const out: RefundRow[] = [];
    let left = amountMinor;
    for (const p of await this.lockBookingPayments(tx, venue.id, bookingId)) {
      if (left <= 0) break;
      const refundable = Number(p.amountMinor) - (await this.refundedMinor(tx, venue.id, p.id));
      const take = Math.min(refundable, left);
      if (take <= 0) continue;
      out.push(await this.refundLocked(tx, venue, actor, p, take, reason, `cancel:${bookingId}:${p.id}`, feeSnapshot));
      left -= take;
    }
    return out;
  }
}
