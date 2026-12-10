import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { VenueScope } from '../../common/auth/principal';
import { AppException } from '../../common/errors/app-exception';
import { addDays, zonedToUtc } from '../../common/time';
import { parseInput } from '../../common/zod-body';
import { DB, type Database } from '../../db/db.module';
import { moneyOut } from '../bookings/money';
import { FinanceService } from '../finance/finance.service';

export const localDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => new Date(`${d}T00:00:00Z`).toISOString().startsWith(d), 'not a real calendar date');
export const REPORT_TYPES = ['sales', 'bookings', 'occupancy', 'loyalty', 'cash'] as const;
const MAX_DAYS = 366;
const MAX_CASH_DAYS = 62;
const MAX_CALENDAR_EVENTS = 5000;

const rangeQuery = z.object({ from: localDate, to: localDate });

/** Inclusive local-date range -> [from, to) UTC instants, bounded to 366 days. */
export function dateRange(venue: VenueScope, rawFrom: unknown, rawTo: unknown, maxDays = MAX_DAYS) {
  const { from, to } = parseInput(rangeQuery, { from: rawFrom, to: rawTo });
  if (to < from) throw new AppException('INVALID_INTERVAL', 'to must not be before from', { fieldErrors: [{ path: 'to', message: 'before from' }] });
  const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
  if (days > maxDays) throw new AppException('INVALID_INTERVAL', `Range is limited to ${maxDays} days`, { fieldErrors: [{ path: 'to', message: `range exceeds ${maxDays} days` }] });
  return { fromDate: from, toDate: to, days, from: zonedToUtc(from, 0, venue.timezone), to: zonedToUtc(addDays(to, 1), 0, venue.timezone) };
}

@Injectable()
export class ReportsService {
  constructor(@Inject(DB) private readonly db: Database, private readonly finance: FinanceService) {}

  async report(venue: VenueScope, q: { from?: unknown; to?: unknown; type?: unknown }) {
    const type = parseInput(z.object({ type: z.enum(REPORT_TYPES) }), { type: q.type }).type;
    const r = dateRange(venue, q.from, q.to, type === 'cash' ? MAX_CASH_DAYS : MAX_DAYS);
    const head = { type, from: r.fromDate, to: r.toDate, timezone: venue.timezone, currency: venue.currency, generatedFrom: 'live data' };
    const tz = venue.timezone;
    const rows = async (query: ReturnType<typeof sql>) => (await this.db.execute(query)).rows as Record<string, unknown>[];
    const m = (v: unknown) => moneyOut(Number(v ?? 0), venue.currency);

    if (type === 'sales') {
      const pay = await rows(sql`select (captured_at at time zone ${tz}::text)::date::text as d, method::text as method, sum(amount_minor)::text as n, count(*)::int as c from payments
        where venue_id = ${venue.id} and state = 'captured' and captured_at >= ${r.from} and captured_at < ${r.to} group by 1, 2`);
      const bar = await rows(sql`select (created_at at time zone ${tz}::text)::date::text as d, method::text as method, sum(amount_minor)::text as n, count(*)::int as c from bar_settlements
        where venue_id = ${venue.id} and created_at >= ${r.from} and created_at < ${r.to} group by 1, 2`);
      const ref = await rows(sql`select (r.created_at at time zone ${tz}::text)::date::text as d, sum(r.amount_minor)::text as n, count(*)::int as c from refunds r
        where r.venue_id = ${venue.id} and r.state <> 'failed' and r.created_at >= ${r.from} and r.created_at < ${r.to} group by 1`);
      const exp = await rows(sql`select business_date::text as d, sum(amount_minor)::text as n from expenses where venue_id = ${venue.id} and business_date >= ${r.fromDate}::date and business_date <= ${r.toDate}::date group by 1`);
      const days = new Map<string, { cash: number; upi: number; razorpay: number; bar: number; refunds: number; expenses: number; payments: number }>();
      const day = (d: string) => days.get(d) ?? (days.set(d, { cash: 0, upi: 0, razorpay: 0, bar: 0, refunds: 0, expenses: 0, payments: 0 }), days.get(d)!);
      for (const p of pay) { const x = day(p['d'] as string); x[p['method'] as 'cash' | 'upi' | 'razorpay'] += Number(p['n']); x.payments += Number(p['c']); }
      // Bar tab payments recorded at the desk count as sales too (by method), and are also shown on their own.
      for (const p of bar) { const x = day(p['d'] as string); x[p['method'] as 'cash' | 'upi'] += Number(p['n']); x.bar += Number(p['n']); x.payments += Number(p['c']); }
      for (const p of ref) day(p['d'] as string).refunds += Number(p['n']);
      for (const p of exp) day(p['d'] as string).expenses += Number(p['n']);
      const items = [...days.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, x]) => ({
        date, payments: x.payments, cash: m(x.cash), upi: m(x.upi), razorpay: m(x.razorpay), collected: m(x.cash + x.upi + x.razorpay), bar: m(x.bar), refunds: m(x.refunds), expenses: m(x.expenses),
        netMinor: String(x.cash + x.upi + x.razorpay - x.refunds - x.expenses),
      }));
      const sum = (f: (x: (typeof days extends Map<string, infer V> ? V : never)) => number) => [...days.values()].reduce((a, x) => a + f(x), 0);
      const collected = sum((x) => x.cash + x.upi + x.razorpay);
      return { ...head, items, totals: { collected: m(collected), bar: m(sum((x) => x.bar)), refunds: m(sum((x) => x.refunds)), expenses: m(sum((x) => x.expenses)), netMinor: String(collected - sum((x) => x.refunds) - sum((x) => x.expenses)) } };
    }
    if (type === 'bookings') {
      const b = await rows(sql`select (scheduled_start_at at time zone ${tz}::text)::date::text as d, state::text as state, count(*)::int as c from bookings
        where venue_id = ${venue.id} and scheduled_start_at >= ${r.from} and scheduled_start_at < ${r.to} group by 1, 2 order by 1, 2`);
      const by = new Map<string, Record<string, number>>();
      const totals: Record<string, number> = {};
      for (const x of b) {
        const d = by.get(x['d'] as string) ?? {};
        d[x['state'] as string] = Number(x['c']);
        by.set(x['d'] as string, d);
        totals[x['state'] as string] = (totals[x['state'] as string] ?? 0) + Number(x['c']);
      }
      return { ...head, items: [...by.entries()].map(([date, states]) => ({ date, states, total: Object.values(states).reduce((a, n) => a + n, 0) })), totals: { states: totals, total: Object.values(totals).reduce((a, n) => a + n, 0) } };
    }
    if (type === 'occupancy') {
      const o = await rows(sql`select st.id as station_id, st.label, count(*)::int as bookings, sum(b.reserved_minutes)::int as booked_minutes from bookings b
        join stations st on st.venue_id = b.venue_id and st.id = b.station_id
        where b.venue_id = ${venue.id} and b.state in ('confirmed','live','completed','no_show') and b.scheduled_start_at >= ${r.from} and b.scheduled_start_at < ${r.to} group by st.id, st.label order by st.label`);
      const items = o.map((x) => ({ stationId: x['station_id'] as string, station: x['label'] as string, bookings: Number(x['bookings']), bookedMinutes: Number(x['booked_minutes']) }));
      return { ...head, items, totals: { bookings: items.reduce((a, x) => a + x.bookings, 0), bookedMinutes: items.reduce((a, x) => a + x.bookedMinutes, 0) }, note: 'Booked minutes only; opening hours are not used as a denominator.' };
    }
    if (type === 'loyalty') {
      const l = await rows(sql`select (created_at at time zone ${tz}::text)::date::text as d, kind::text as kind, sum(minutes_delta)::int as minutes from benefit_ledger
        where venue_id = ${venue.id} and created_at >= ${r.from} and created_at < ${r.to} group by 1, 2 order by 1, 2`);
      const by = new Map<string, Record<string, number>>();
      const totals: Record<string, number> = {};
      for (const x of l) {
        const d = by.get(x['d'] as string) ?? {};
        d[x['kind'] as string] = Number(x['minutes']);
        by.set(x['d'] as string, d);
        totals[x['kind'] as string] = (totals[x['kind'] as string] ?? 0) + Number(x['minutes']);
      }
      return { ...head, items: [...by.entries()].map(([date, minutesByKind]) => ({ date, minutesByKind })), totals: { minutesByKind: totals } };
    }
    // cash: reuses the finance expected-cash computation (no second derivation)
    const items = [];
    for (let i = 0; i < r.days; i++) {
      const date = addDays(r.fromDate, i);
      const t = await this.finance.dayTotals(venue, date);
      items.push({ date, cashCaptured: m(t.cashCapturedMinor), barCash: m(t.barCashMinor), cashRefunded: m(t.cashRefundedMinor), cashExpenses: m(t.cashExpensesMinor), onlineCaptured: m(t.onlineCapturedMinor), expectedCashSignedMinor: String(t.expectedCashMinor), latestClosingRevision: t.latestRevision });
    }
    return { ...head, items, totals: { expectedCashSignedMinor: String(items.reduce((a, x) => a + Number(x.expectedCashSignedMinor), 0)) } };
  }

  async calendar(venue: VenueScope, q: { from?: unknown; to?: unknown; types?: unknown; stationIds?: unknown }) {
    const p = parseInput(z.object({
      from: z.string().datetime({ offset: true }), to: z.string().datetime({ offset: true }),
      types: z.string().optional(), stationIds: z.string().optional(),
    }), { from: q.from, to: q.to, types: q.types, stationIds: q.stationIds });
    const from = new Date(p.from), to = new Date(p.to);
    if (!(to > from)) throw new AppException('INVALID_INTERVAL', 'to must be after from', { fieldErrors: [{ path: 'to', message: 'must be after from' }] });
    if (to.getTime() - from.getTime() > MAX_DAYS * 86_400_000) throw new AppException('INVALID_INTERVAL', `Range is limited to ${MAX_DAYS} days`, { fieldErrors: [{ path: 'to', message: 'range too large' }] });
    const types = parseInput(z.array(z.enum(['booking', 'maintenance'])).min(1), (p.types ?? 'booking,maintenance').split(',').map((t) => t.trim()));
    const stationIds = p.stationIds ? parseInput(z.array(z.string().uuid()).min(1).max(100), p.stationIds.split(',').map((x) => x.trim())) : null;
    const stationFilter = (col: ReturnType<typeof sql>) => (stationIds ? sql`and ${col} in (${sql.join(stationIds.map((i) => sql`${i}::uuid`), sql`, `)})` : sql``);
    const events: { id: string; type: string; start: string; end: string; resourceId: string | null; status: string; entityId: string }[] = [];
    if (types.includes('booking')) {
      const b = await this.db.execute(sql`select id, station_id, scheduled_start_at, scheduled_end_at, state::text as state from bookings
        where venue_id = ${venue.id} and scheduled_start_at < ${to} and scheduled_end_at > ${from} ${stationFilter(sql`station_id`)} order by scheduled_start_at, id limit ${MAX_CALENDAR_EVENTS + 1}`);
      for (const x of b.rows as Record<string, unknown>[]) events.push({ id: `booking:${x['id']}`, type: 'booking', start: new Date(x['scheduled_start_at'] as string).toISOString(), end: new Date(x['scheduled_end_at'] as string).toISOString(), resourceId: x['station_id'] as string, status: x['state'] as string, entityId: x['id'] as string });
    }
    if (types.includes('maintenance')) {
      const mt = await this.db.execute(sql`select id, station_id, start_at, end_at, status::text as status from maintenance
        where venue_id = ${venue.id} and start_at < ${to} and end_at > ${from} and status <> 'cancelled' ${stationFilter(sql`station_id`)} order by start_at, id limit ${MAX_CALENDAR_EVENTS + 1}`);
      for (const x of mt.rows as Record<string, unknown>[]) events.push({ id: `maintenance:${x['id']}`, type: 'maintenance', start: new Date(x['start_at'] as string).toISOString(), end: new Date(x['end_at'] as string).toISOString(), resourceId: (x['station_id'] as string | null) ?? null, status: x['status'] as string, entityId: x['id'] as string });
    }
    events.sort((a, b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id));
    if (events.length > MAX_CALENDAR_EVENTS) throw new AppException('INVALID_INTERVAL', `More than ${MAX_CALENDAR_EVENTS} events in range; narrow the range or filters`);
    return { events };
  }
}
