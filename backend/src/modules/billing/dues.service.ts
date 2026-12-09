import { Inject, Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import type { VenueScope } from '../../common/auth/principal';
import { ClockService } from '../../common/clock';
import type { Tx } from '../../common/db/tx';
import { AppException } from '../../common/errors/app-exception';
import { decodeCursor, encodeCursor, parseLimit } from '../../common/pagination';
import { DB, type Database } from '../../db/db.module';
import { attentionCases, bookings } from '../../db/schema';
import { moneyOut } from '../bookings/money';
import type { Reader } from '../bookings/booking-context.service';
import { outstandingMinor } from './invoice-math';

/** Booking states in which unpaid money counts as a due in lists and totals (U-9, recommended definition: live or completed sessions). */
export const DUE_STATES = ['live', 'completed'] as const;
/** Booking states in which money can be collected against a booking. */
export const COLLECTABLE_STATES = ['confirmed', 'live', 'completed', 'released_attention'] as const;

export interface BookingBalance {
  bookingId: string;
  billedMinor: number;
  creditedMinor: number;
  capturedMinor: number;
  refundedMinor: number;
  dueMinor: number;
}

/**
 * The ONE definition of the money columns of a booking (alias `b` = bookings, `q` = quotes). Every reader of a balance (dues list, invoice bundle,
 * payment status, collection, attention) goes through it:
 *  - billed   = the quote total + SUM(booking_charges.amount_minor) (extensions are positive, an early-end credit is negative),
 *  - credited = credit notes issued as corrections (refunds, cancellations). A credit note that documents a booking charge (`charge_id`) is NOT counted
 *               again: its amount is already inside `billed`.
 */
const BALANCE_COLUMNS = sql`q.total_minor + coalesce((select sum(c.amount_minor) from booking_charges c where c.venue_id = b.venue_id and c.booking_id = b.id), 0) as billed,
        coalesce((select sum(i.amount_minor) from invoices i where i.venue_id = b.venue_id and i.booking_id = b.id and i.kind = 'credit_note' and i.charge_id is null), 0) as credited,
        coalesce((select sum(p.amount_minor) from payments p where p.venue_id = b.venue_id and p.booking_id = b.id and p.state = 'captured'), 0) as captured,
        coalesce((select sum(rf.amount_minor) from refunds rf join payments p on p.id = rf.payment_id where p.venue_id = b.venue_id and p.booking_id = b.id and rf.state = 'processed'), 0) as refunded`;

const toDate = (v: unknown): Date => (v instanceof Date ? v : new Date(String(v)));
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Outstanding dues (U-9, pending owner confirmation): billed amount (the booking quote total plus every booking charge: extensions, early-end credits; see BALANCE_COLUMNS)
 * less credit notes, less money kept (captured payments minus PROCESSED refunds). Derived from append-only records, never stored,
 * so a payment or refund can never be counted twice.
 */
@Injectable()
export class DuesService {
  constructor(@Inject(DB) private readonly db: Database, private readonly clock: ClockService) {}

  /** Balance of one booking, regardless of its state. Pass a transaction to read inside it (after locking the booking). */
  async balanceOf(r: Reader & Pick<Database, 'execute'>, venueId: string, bookingId: string): Promise<BookingBalance> {
    const res = await r.execute(sql`select b.id, ${BALANCE_COLUMNS} from bookings b join quotes q on q.id = b.quote_id where b.venue_id = ${venueId} and b.id = ${bookingId}`);
    const x = res.rows[0] as Record<string, string> | undefined;
    if (!x) throw new AppException('NOT_FOUND', 'Booking not found');
    const p = { billedMinor: Number(x['billed']), creditedMinor: Number(x['credited']), capturedMinor: Number(x['captured']), refundedMinor: Number(x['refunded']) };
    return { bookingId, ...p, dueMinor: outstandingMinor(p) };
  }

  /**
   * Keeps the `outstanding_dues` attention case of a booking in step with its balance (U-9): opened when the session is completed
   * with money still owed, resolved when the balance reaches zero. Call inside the transaction that changed the balance.
   */
  async syncAttention(tx: Tx, venueId: string, bookingId: string, actor: string | null): Promise<BookingBalance> {
    const bal = await this.balanceOf(tx, venueId, bookingId);
    const [b] = await tx.select({ state: bookings.state }).from(bookings).where(eq(bookings.id, bookingId)).limit(1);
    const dedupeKey = `outstanding_dues:${bookingId}`;
    if (bal.dueMinor > 0 && b?.state === 'completed') {
      // Attention holds exceptions only: money owed while the session RUNS is shown as an "Unpaid" badge on the session instead, and the case opens when it ends unpaid.
      const reason = `Session completed with ₹${(bal.dueMinor / 100).toFixed(2)} still unpaid; collect the due`;
      await tx.insert(attentionCases).values({ venueId, bookingId, kind: 'outstanding_dues', dedupeKey, reason }).onConflictDoUpdate({ target: [attentionCases.venueId, attentionCases.dedupeKey], targetWhere: sql`${attentionCases.state} = 'open'`, set: { reason, updatedAt: this.clock.now() } });
    } else if (b?.state === 'live') {
      // Self-heal: the old "payment reminder" opened this case at Start. It moved to the session badge, so any such case of a running session is closed.
      const now = this.clock.now();
      await tx.update(attentionCases).set({ state: 'resolved', resolution: bal.dueMinor === 0 ? 'paid' : 'moved to the session badge', resolvedBy: actor, resolvedAt: now, version: sql`${attentionCases.version} + 1`, updatedAt: now })
        .where(and(eq(attentionCases.venueId, venueId), eq(attentionCases.bookingId, bookingId), eq(attentionCases.kind, 'outstanding_dues'), eq(attentionCases.state, 'open')));
    } else if (bal.dueMinor === 0) {
      const now = this.clock.now();
      await tx.update(attentionCases).set({ state: 'resolved', resolution: 'paid', resolvedBy: actor, resolvedAt: now, version: sql`${attentionCases.version} + 1`, updatedAt: now })
        .where(and(eq(attentionCases.venueId, venueId), eq(attentionCases.bookingId, bookingId), eq(attentionCases.kind, 'outstanding_dues'), eq(attentionCases.state, 'open')));
    }
    return bal;
  }

  /** Open dues of a customer in collection order (oldest session first), as the booking ids to lock. */
  async dueBookingIds(tx: Tx, venueId: string, customerId: string): Promise<string[]> {
    const rows = (await tx.execute(this.rowsSql(venueId, customerId, null, null))).rows as { booking_id: string }[];
    return rows.map((r) => r.booking_id).reverse();
  }

  private rowsSql(venueId: string, customerId: string | undefined, cursor: { t: string; id: string } | null, limit: number | null) {
    return sql`select * from (
        select b.id as booking_id, b.reference, b.customer_id, c.display_name as customer_name, b.state::text as state, b.scheduled_start_at, ${BALANCE_COLUMNS}
        from bookings b join quotes q on q.id = b.quote_id join customers c on c.venue_id = b.venue_id and c.id = b.customer_id
        where b.venue_id = ${venueId} and b.state in ('live', 'completed') ${customerId ? sql`and b.customer_id = ${customerId}` : sql``}
      ) d where d.billed - d.credited - (d.captured - d.refunded) > 0
      ${cursor ? sql`and (d.scheduled_start_at < ${new Date(cursor.t)} or (d.scheduled_start_at = ${new Date(cursor.t)} and d.booking_id < ${cursor.id}))` : sql``}
      order by d.scheduled_start_at desc, d.booking_id desc ${limit ? sql`limit ${limit}` : sql``}`;
  }

  /** Dues of the venue or of one customer, newest booking first, with the grand total across every page. */
  async list(venue: VenueScope, q: { customerId?: string; cursor?: string; limit?: unknown }) {
    if (q.customerId && !UUID_RE.test(q.customerId)) throw new AppException('INVALID_INPUT', 'customerId must be a UUID', { fieldErrors: [{ path: 'customerId', message: 'invalid' }] });
    const limit = parseLimit(q.limit);
    const cursor = decodeCursor(q.cursor);
    const rows = (await this.db.execute(this.rowsSql(venue.id, q.customerId, cursor, limit + 1))).rows as Record<string, unknown>[];
    const page = rows.slice(0, limit);
    const all = (await this.db.execute(sql`select coalesce(sum(d.billed - d.credited - (d.captured - d.refunded)), 0)::text as total, count(*)::int as n from (${this.rowsSql(venue.id, q.customerId, null, null)}) d`)).rows[0] as { total: string; n: number };
    const last = page[page.length - 1];
    const cur = (v: unknown) => moneyOut(Number(v), venue.currency);
    return {
      totalDue: cur(all.total), count: Number(all.n),
      items: page.map((x) => {
        const parts = { billedMinor: Number(x['billed']), creditedMinor: Number(x['credited']), capturedMinor: Number(x['captured']), refundedMinor: Number(x['refunded']) };
        return {
          bookingId: x['booking_id'] as string, bookingReference: x['reference'] as string, customerId: x['customer_id'] as string, customerName: x['customer_name'] as string, state: x['state'] as string,
          scheduledStartAt: toDate(x['scheduled_start_at']).toISOString(), billed: cur(parts.billedMinor), credited: cur(parts.creditedMinor), paid: cur(parts.capturedMinor - parts.refundedMinor), due: cur(outstandingMinor(parts)),
          paymentStatus: (parts.capturedMinor - parts.refundedMinor > 0 ? 'partially_paid' : 'unpaid') as 'partially_paid' | 'unpaid',
        };
      }),
      nextCursor: rows.length > limit && last ? encodeCursor({ t: toDate(last['scheduled_start_at']).toISOString(), id: last['booking_id'] as string }) : null,
    };
  }
}
