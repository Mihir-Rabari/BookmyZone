import { sql } from 'drizzle-orm';
import type { Database } from '../../db/db.module';

export interface CustomerStats {
  totalSpendMinor: number;
  bookingCount: number;
}

/**
 * Per-customer totals for the customers API. Total spend is money actually kept: captured payments on the customer's bookings and
 * memberships less refunds that are not failed (same basis as the refundable amount, so a refund counts as soon as it is requested).
 * Booking count covers bookings that were confirmed at some point (confirmed, live, completed, no-show, awaiting attention);
 * pending, expired and cancelled bookings are not counted.
 */
export async function customerStats(db: Pick<Database, 'execute'>, venueId: string, ids: string[]): Promise<Map<string, CustomerStats>> {
  const out = new Map<string, CustomerStats>(ids.map((id) => [id, { totalSpendMinor: 0, bookingCount: 0 }]));
  if (ids.length === 0) return out;
  const list = sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `);
  const spend = await db.execute(sql`select cid, sum(net)::text as net from (
      select b.customer_id as cid, p.amount_minor - coalesce((select sum(r.amount_minor) from refunds r where r.payment_id = p.id and r.state <> 'failed'), 0) as net
        from payments p join bookings b on b.venue_id = p.venue_id and b.id = p.booking_id where p.venue_id = ${venueId} and p.state = 'captured' and b.customer_id in (${list})
      union all
      select m.customer_id as cid, p.amount_minor - coalesce((select sum(r.amount_minor) from refunds r where r.payment_id = p.id and r.state <> 'failed'), 0) as net
        from payments p join customer_memberships m on m.venue_id = p.venue_id and m.id = p.membership_id where p.venue_id = ${venueId} and p.state = 'captured' and m.customer_id in (${list})
    ) s group by cid`);
  for (const r of spend.rows as { cid: string; net: string }[]) out.get(r.cid)!.totalSpendMinor = Number(r.net);
  const counts = await db.execute(sql`select customer_id as cid, count(*)::int as n from bookings where venue_id = ${venueId} and customer_id in (${list})
    and state in ('confirmed', 'live', 'completed', 'no_show', 'released_attention') group by customer_id`);
  for (const r of counts.rows as { cid: string; n: number }[]) out.get(r.cid)!.bookingCount = Number(r.n);
  return out;
}
