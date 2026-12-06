import { sql } from 'drizzle-orm';
import type { Database } from '../../db/db.module';
import type { Cell } from './export-format';

export const EXPORT_TYPES = ['bookings', 'sessions', 'customers', 'memberships', 'loyalty', 'payments', 'expenses', 'occupancy', 'closings'] as const;
export type ExportType = (typeof EXPORT_TYPES)[number];
export const MAX_EXPORT_ROWS = 100_000;

export interface DatasetScope {
  venueId: string;
  timezone: string;
  from: Date;
  to: Date;
  fromDate: string;
  toDate: string;
}

export interface Dataset {
  columns: string[];
  rows: Cell[][];
}

const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const ts = (v: unknown): string | null => (v === null || v === undefined ? null : new Date(v as string | Date).toISOString());
type Raw = Record<string, unknown>;

/** Every query is scoped to one venue and bounded by MAX_EXPORT_ROWS + 1 so the caller can detect truncation. */
export async function loadDataset(db: Pick<Database, 'execute'>, type: ExportType, s: DatasetScope): Promise<Dataset> {
  const lim = MAX_EXPORT_ROWS + 1;
  const q = async (query: ReturnType<typeof sql>) => (await db.execute(query)).rows as Raw[];
  switch (type) {
    case 'bookings': {
      const r = await q(sql`select b.reference, c.display_name as customer, st.label as station, b.state::text as state, b.scheduled_start_at, b.scheduled_end_at, b.reserved_minutes, b.players, b.walk_in, b.created_at
        from bookings b join customers c on c.venue_id = b.venue_id and c.id = b.customer_id join stations st on st.venue_id = b.venue_id and st.id = b.station_id
        where b.venue_id = ${s.venueId} and b.scheduled_start_at >= ${s.from} and b.scheduled_start_at < ${s.to} order by b.scheduled_start_at, b.id limit ${lim}`);
      return { columns: ['reference', 'customer', 'station', 'state', 'scheduled_start', 'scheduled_end', 'reserved_minutes', 'players', 'walk_in', 'created_at'],
        rows: r.map((x) => [x['reference'] as string, x['customer'] as string, x['station'] as string, x['state'] as string, ts(x['scheduled_start_at']), ts(x['scheduled_end_at']), num(x['reserved_minutes']), num(x['players']), x['walk_in'] as boolean, ts(x['created_at'])]) };
    }
    case 'sessions': {
      const r = await q(sql`select b.reference, s.state::text as state, s.actual_arrival_at, s.actual_start_at, s.actual_end_at
        from sessions s join bookings b on b.venue_id = s.venue_id and b.id = s.booking_id
        where s.venue_id = ${s.venueId} and coalesce(s.actual_start_at, s.created_at) >= ${s.from} and coalesce(s.actual_start_at, s.created_at) < ${s.to} order by coalesce(s.actual_start_at, s.created_at), s.id limit ${lim}`);
      return { columns: ['booking_reference', 'state', 'arrived_at', 'started_at', 'ended_at'], rows: r.map((x) => [x['reference'] as string, x['state'] as string, ts(x['actual_arrival_at']), ts(x['actual_start_at']), ts(x['actual_end_at'])]) };
    }
    case 'customers': {
      const r = await q(sql`select display_name, phone_normalized, email_normalized, created_at from customers where venue_id = ${s.venueId} and deleted_at is null order by created_at, id limit ${lim}`);
      return { columns: ['name', 'phone', 'email', 'created_at'], rows: r.map((x) => [x['display_name'] as string, x['phone_normalized'] as string | null, x['email_normalized'] as string | null, ts(x['created_at'])]) };
    }
    case 'memberships': {
      const r = await q(sql`select c.display_name as customer, p.name as plan, m.state::text as state, m.is_default_plan, m.starts_at, m.ends_at
        from customer_memberships m join customers c on c.venue_id = m.venue_id and c.id = m.customer_id
        join membership_versions v on v.venue_id = m.venue_id and v.id = m.version_id join membership_plans p on p.venue_id = v.venue_id and p.id = v.plan_id
        where m.venue_id = ${s.venueId} and m.starts_at < ${s.to} and (m.ends_at is null or m.ends_at >= ${s.from}) order by m.starts_at, m.id limit ${lim}`);
      return { columns: ['customer', 'plan', 'state', 'default_plan', 'starts_at', 'ends_at'], rows: r.map((x) => [x['customer'] as string, x['plan'] as string, x['state'] as string, x['is_default_plan'] as boolean, ts(x['starts_at']), ts(x['ends_at'])]) };
    }
    case 'loyalty': {
      const r = await q(sql`select l.created_at, c.display_name as customer, l.kind::text as kind, l.minutes_delta, l.reason, b.reference
        from benefit_ledger l join customers c on c.venue_id = l.venue_id and c.id = l.customer_id left join bookings b on b.venue_id = l.venue_id and b.id = l.booking_id
        where l.venue_id = ${s.venueId} and l.created_at >= ${s.from} and l.created_at < ${s.to} order by l.created_at, l.id limit ${lim}`);
      return { columns: ['created_at', 'customer', 'kind', 'minutes_delta', 'reason', 'booking_reference'], rows: r.map((x) => [ts(x['created_at']), x['customer'] as string, x['kind'] as string, num(x['minutes_delta']), x['reason'] as string | null, x['reference'] as string | null]) };
    }
    case 'payments': {
      // One ledger: booking and membership payments plus the bar tab payments staff recorded. Mode is always UPI, Cash or Razorpay.
      const r = await q(sql`select * from (
          select coalesce(p.captured_at, p.created_at) as at, case when p.booking_id is not null then 'Booking' when p.membership_id is not null then 'Membership' else 'Other' end as paid_for,
            b.reference, c.display_name as customer, c.phone_normalized as phone, p.method::text as method, p.state::text as state, p.amount_minor as amount_minor,
            coalesce((select sum(rf.amount_minor) from refunds rf where rf.venue_id = p.venue_id and rf.payment_id = p.id and rf.state <> 'failed'), 0) as refunded_minor,
            p.utr, p.note, p.currency, p.id::text as id
          from payments p
          left join bookings b on b.venue_id = p.venue_id and b.id = p.booking_id
          left join customer_memberships m on m.venue_id = p.venue_id and m.id = p.membership_id
          left join customers c on c.venue_id = p.venue_id and c.id = coalesce(b.customer_id, m.customer_id)
          where p.venue_id = ${s.venueId}
          union all
          select bs.created_at, 'Bar tab', b.reference, c.display_name, c.phone_normalized, bs.method, 'captured', bs.amount_minor, 0, bs.utr, bs.note, 'INR', bs.id::text
          from bar_settlements bs
          join bookings b on b.venue_id = bs.venue_id and b.id = bs.booking_id
          left join customers c on c.venue_id = b.venue_id and c.id = b.customer_id
          where bs.venue_id = ${s.venueId}
        ) x where x.at >= ${s.from} and x.at < ${s.to} order by x.at, x.id limit ${lim}`);
      const status = (st: string, refunded: number, amount: number) => (st === 'captured' ? (refunded >= amount && amount > 0 ? 'Refunded' : refunded > 0 ? 'Partly refunded' : 'Collected') : st === 'failed' ? 'Failed' : 'Pending');
      return {
        columns: ['date', 'booking_reference', 'customer', 'phone', 'paid_for', 'payment_mode', 'status', 'amount', 'refunded', 'net_received', 'currency', 'utr', 'note'],
        rows: r.map((x) => {
          const amount = Number(x['amount_minor']);
          const refunded = Number(x['refunded_minor']);
          const st = status(x['state'] as string, refunded, amount);
          const mode = x['method'] === 'upi' ? 'UPI' : x['method'] === 'cash' ? 'Cash' : x['method'] === 'razorpay' ? 'Razorpay' : String(x['method']);
          return [ts(x['at']), x['reference'] as string | null, x['customer'] as string | null, x['phone'] as string | null, x['paid_for'] as string, mode, st, amount / 100, refunded / 100, st === 'Collected' || st === 'Partly refunded' ? (amount - refunded) / 100 : 0, String(x['currency']).trim(), x['utr'] as string | null, x['note'] as string | null];
        }),
      };
    }
    case 'expenses': {
      const r = await q(sql`select business_date::text as business_date, category, amount_minor::text as amount_minor, method::text as method, receipt_ref from expenses
        where venue_id = ${s.venueId} and business_date >= ${s.fromDate}::date and business_date <= ${s.toDate}::date order by business_date, id limit ${lim}`);
      return { columns: ['business_date', 'category', 'amount_minor', 'method', 'receipt_ref'], rows: r.map((x) => [x['business_date'] as string, x['category'] as string, num(x['amount_minor']), x['method'] as string, x['receipt_ref'] as string | null]) };
    }
    case 'occupancy': {
      const r = await q(sql`select (b.scheduled_start_at at time zone ${s.timezone}::text)::date::text as d, st.label as station, count(*)::int as bookings, sum(b.reserved_minutes)::int as booked_minutes
        from bookings b join stations st on st.venue_id = b.venue_id and st.id = b.station_id
        where b.venue_id = ${s.venueId} and b.state in ('confirmed','live','completed','no_show') and b.scheduled_start_at >= ${s.from} and b.scheduled_start_at < ${s.to}
        group by 1, st.label order by 1, st.label limit ${lim}`);
      return { columns: ['date', 'station', 'bookings', 'booked_minutes'], rows: r.map((x) => [x['d'] as string, x['station'] as string, num(x['bookings']), num(x['booked_minutes'])]) };
    }
    case 'closings': {
      const r = await q(sql`select business_date::text as business_date, revision, expected_cash_minor::text as expected, actual_cash_minor::text as actual, difference_minor::text as diff, reason, closed_at from daily_closings
        where venue_id = ${s.venueId} and business_date >= ${s.fromDate}::date and business_date <= ${s.toDate}::date order by business_date, revision limit ${lim}`);
      return { columns: ['business_date', 'revision', 'expected_cash_minor', 'actual_cash_minor', 'difference_minor', 'reason', 'closed_at'], rows: r.map((x) => [x['business_date'] as string, num(x['revision']), num(x['expected']), num(x['actual']), num(x['diff']), x['reason'] as string | null, ts(x['closed_at'])]) };
    }
  }
}
