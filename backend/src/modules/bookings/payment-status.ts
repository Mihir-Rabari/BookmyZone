import { sql } from 'drizzle-orm';
import type { Database } from '../../db/db.module';
import { outstandingMinor } from '../billing/invoice-math';
import type { Reader } from './booking-context.service';

/**
 * What the money says about a booking, independent of its lifecycle state:
 * `paid` (nothing owed, money kept), `part_paid`, `unpaid`, `nothing_due` (a zero total, or a cancelled/expired booking with nothing kept),
 * `awaiting_confirmation` (the customer's cash/UPI booking that staff have not confirmed yet).
 */
export const PAYMENT_STATUSES = ['paid', 'part_paid', 'unpaid', 'nothing_due', 'awaiting_confirmation'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export interface MoneyFacts { billedMinor: number; creditedMinor: number; capturedMinor: number; refundedMinor: number }

/** Never derive this from the booking state alone: a confirmed booking only means the slot is secured. */
export function paymentStatusOf(state: string, m: MoneyFacts): PaymentStatus {
  if (state === 'pending_payment') return 'awaiting_confirmation';
  const kept = m.capturedMinor - m.refundedMinor;
  if ((state === 'cancelled' || state === 'expired') && kept <= 0) return 'nothing_due';
  if (m.billedMinor - m.creditedMinor <= 0) return 'nothing_due';
  if (outstandingMinor(m) === 0) return 'paid';
  return kept > 0 ? 'part_paid' : 'unpaid';
}

/** Backwards-compatible boolean: the booking is past the payment gate and the full billed amount was captured. */
export function paymentConfirmedOf(state: string, m: MoneyFacts): boolean {
  if (state === 'pending_payment' || state === 'expired' || state === 'cancelled') return false;
  return m.capturedMinor >= m.billedMinor;
}

export const ZERO_FACTS: MoneyFacts = { billedMinor: 0, creditedMinor: 0, capturedMinor: 0, refundedMinor: 0 };

/** Money facts of many bookings in one grouped query (no N+1). Bookings without a quote are absent from the map. */
export async function moneyFactsFor(r: Reader, venueId: string, bookingIds: string[]): Promise<Map<string, MoneyFacts>> {
  const out = new Map<string, MoneyFacts>();
  if (!bookingIds.length) return out;
  const ids = sql.join(bookingIds.map((i) => sql`${i}`), sql`, `);
  const res = await (r as Reader & Pick<Database, 'execute'>).execute(sql`select b.id::text as id, (q.total_minor + coalesce((select sum(c.amount_minor) from booking_charges c where c.venue_id = b.venue_id and c.booking_id = b.id), 0))::text as billed,
      coalesce((select sum(i.amount_minor) from invoices i where i.venue_id = b.venue_id and i.booking_id = b.id and i.kind = 'credit_note' and i.charge_id is null), 0)::text as credited,
      coalesce((select sum(p.amount_minor) from payments p where p.venue_id = b.venue_id and p.booking_id = b.id and p.state = 'captured'), 0)::text as captured,
      coalesce((select sum(rf.amount_minor) from refunds rf join payments p on p.id = rf.payment_id where p.venue_id = b.venue_id and p.booking_id = b.id and rf.state = 'processed'), 0)::text as refunded
    from bookings b join quotes q on q.id = b.quote_id where b.venue_id = ${venueId} and b.id in (${ids})`);
  for (const x of res.rows as Record<string, string>[]) out.set(x['id']!, { billedMinor: Number(x['billed']), creditedMinor: Number(x['credited']), capturedMinor: Number(x['captured']), refundedMinor: Number(x['refunded']) });
  return out;
}
