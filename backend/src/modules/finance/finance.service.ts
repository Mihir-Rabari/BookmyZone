import { Inject, Injectable } from '@nestjs/common';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { and, desc, eq, gte, ilike, lt, ne, or, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import type { VenueScope } from '../../common/auth/principal';
import { ClockService } from '../../common/clock';
import { pgCode, type Tx } from '../../common/db/tx';
import { AppException } from '../../common/errors/app-exception';
import { decodeCursor, encodeCursor, parseLimit } from '../../common/pagination';
import { addDays, localParts, zonedToUtc } from '../../common/time';
import { assertVersion } from '../../common/version';
import { parseInput, optionalReason } from '../../common/zod-body';
import { DB, type Database } from '../../db/db.module';
import { attentionCases, barSettlements, dailyClosings, expenses, payments, refunds, sessions } from '../../db/schema';
import { APP_CONFIG, type AppConfig } from '../../config/configuration';
import { assertPaymentMethodEnabled } from '../payments/payment-methods';
import { AuditService } from '../audit/audit.service';
import { moneyOut } from '../bookings/money';
import { mapDbError } from '../catalog/catalog.service';

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d), 'not a real calendar date');
const money = (currency: string) => z.strictObject({ amountMinor: z.string().regex(/^\d{1,15}$/), currency: z.literal(currency) });
const method = z.enum(['cash', 'upi', 'razorpay']);

type Expense = typeof expenses.$inferSelect;

@Injectable()
export class FinanceService {
  constructor(@Inject(DB) private readonly db: Database, private readonly audit: AuditService, private readonly clock: ClockService, @Inject(APP_CONFIG) private readonly appConfig: AppConfig) {}

  // ------------------------------------------------------------ expenses

  private expenseOut(e: Expense, currency: string) {
    return {
      id: e.id, version: Number(e.version), category: e.category, businessDate: e.businessDate, amount: moneyOut(Number(e.amountMinor), currency), method: e.method, receiptRef: e.receiptRef,
      reversalOfId: e.reversalOfId, createdAt: e.createdAt.toISOString(), updatedAt: e.updatedAt.toISOString(),
    };
  }

  async createExpense(tx: Tx, venue: VenueScope, actor: string, raw: unknown) {
    const b = parseInput(z.strictObject({ category: z.string().trim().min(1).max(80), businessDate: date, amount: money(venue.currency), method, receiptRef: z.string().trim().max(200).optional() }), raw);
    assertPaymentMethodEnabled(this.appConfig, b.method, 'method');
    try {
      const [e] = await tx.insert(expenses).values({ orgId: venue.orgId, venueId: venue.id, category: b.category, businessDate: b.businessDate, amountMinor: Number(b.amount.amountMinor), method: b.method, receiptRef: b.receiptRef ?? null, createdBy: actor }).returning();
      await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'expense.created', entityType: 'expense', entityId: e!.id, after: this.expenseOut(e!, venue.currency) }, tx);
      return this.expenseOut(e!, venue.currency);
    } catch (err) {
      return mapDbError(err);
    }
  }

  async updateExpense(tx: Tx, venue: VenueScope, actor: string, id: string, raw: unknown) {
    const b = parseInput(z.strictObject({ expectedVersion: z.number().int().min(1), category: z.string().trim().min(1).max(80).optional(), businessDate: date.optional(), amount: money(venue.currency).optional(), method: method.optional(), receiptRef: z.string().trim().max(200).optional() }), raw);
    const [e] = await tx.select().from(expenses).where(and(eq(expenses.venueId, venue.id), eq(expenses.id, id))).limit(1).for('no key update');
    if (!e) throw new AppException('NOT_FOUND', 'Expense not found');
    assertVersion(Number(e.version), b.expectedVersion, 'expense');
    if (b.method && b.method !== e.method) assertPaymentMethodEnabled(this.appConfig, b.method, 'method');
    try {
      const [u] = await tx.update(expenses).set({
        category: b.category ?? e.category, businessDate: b.businessDate ?? e.businessDate, amountMinor: b.amount ? Number(b.amount.amountMinor) : Number(e.amountMinor), method: b.method ?? e.method, receiptRef: b.receiptRef ?? e.receiptRef,
        version: sql`${expenses.version} + 1`, updatedAt: this.clock.now(),
      }).where(eq(expenses.id, e.id)).returning();
      await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'expense.updated', entityType: 'expense', entityId: e.id, before: this.expenseOut(e, venue.currency), after: this.expenseOut(u!, venue.currency) }, tx);
      return this.expenseOut(u!, venue.currency);
    } catch (err) {
      return mapDbError(err);
    }
  }

  async getExpense(venue: VenueScope, id: string) {
    const [e] = await this.db.select().from(expenses).where(and(eq(expenses.venueId, venue.id), eq(expenses.id, id))).limit(1);
    if (!e) throw new AppException('NOT_FOUND', 'Expense not found');
    return this.expenseOut(e, venue.currency);
  }

  async listExpenses(venue: VenueScope, q: { q?: string; cursor?: string; limit?: unknown }) {
    const limit = parseLimit(q.limit);
    const cursor = decodeCursor(q.cursor);
    const where: (SQL | undefined)[] = [
      eq(expenses.venueId, venue.id),
      q.q ? ilike(expenses.category, `%${q.q.replace(/[\\%_]/g, '\\$&')}%`) : undefined,
      cursor ? or(lt(expenses.createdAt, new Date(cursor.t)), and(eq(expenses.createdAt, new Date(cursor.t)), lt(expenses.id, cursor.id))) : undefined,
    ];
    const rows = await this.db.select().from(expenses).where(and(...where)).orderBy(desc(expenses.createdAt), desc(expenses.id)).limit(limit + 1);
    const items = rows.slice(0, limit);
    const last = items[items.length - 1];
    return { items: items.map((e) => this.expenseOut(e, venue.currency)), nextCursor: rows.length > limit && last ? encodeCursor({ t: last.createdAt.toISOString(), id: last.id }) : null };
  }

  // ------------------------------------------------------------ daily closing

  private checkDate(venue: VenueScope, raw: string): string {
    const d = parseInput(z.object({ d: date }), { d: raw }).d;
    if (d > localParts(this.clock.now(), venue.timezone).date) throw new AppException('INVALID_INTERVAL', 'A business day cannot be closed before it has started');
    return d;
  }

  /** Expected cash = cash captured that local day (booking payments plus bar tab cash) - cash refunds created that day - cash expenses of that business date. */
  async totals(r: Pick<Database, 'select'>, venue: VenueScope, d: string) {
    const from = zonedToUtc(d, 0, venue.timezone);
    const to = zonedToUtc(addDays(d, 1), 0, venue.timezone);
    const sum = (x: AnyPgColumn) => sql<string>`coalesce(sum(${x}), 0)::text`;
    const [cashIn] = await r.select({ n: sum(payments.amountMinor) }).from(payments).where(and(eq(payments.venueId, venue.id), eq(payments.state, 'captured'), eq(payments.method, 'cash'), gte(payments.capturedAt, from), lt(payments.capturedAt, to)));
    const [online] = await r.select({ n: sum(payments.amountMinor) }).from(payments).where(and(eq(payments.venueId, venue.id), eq(payments.state, 'captured'), ne(payments.method, 'cash'), gte(payments.capturedAt, from), lt(payments.capturedAt, to)));
    const [cashRefunds] = await r.select({ n: sum(refunds.amountMinor) }).from(refunds).innerJoin(payments, eq(payments.id, refunds.paymentId))
      .where(and(eq(refunds.venueId, venue.id), eq(payments.method, 'cash'), ne(refunds.state, 'failed'), gte(refunds.createdAt, from), lt(refunds.createdAt, to)));
    const [cashExp] = await r.select({ n: sum(expenses.amountMinor) }).from(expenses).where(and(eq(expenses.venueId, venue.id), eq(expenses.method, 'cash'), eq(expenses.businessDate, d)));
    // The bar tab is paid at the desk and recorded in bar_settlements, not payments; it is real money in (or out of) the drawer all the same.
    const barIn = async (method: 'cash' | 'upi') => Number((await r.select({ n: sum(barSettlements.amountMinor) }).from(barSettlements)
      .where(and(eq(barSettlements.venueId, venue.id), eq(barSettlements.method, method), gte(barSettlements.createdAt, from), lt(barSettlements.createdAt, to))))[0]?.n);
    const barCash = await barIn('cash'), barOnline = await barIn('upi');
    const [live] = await r.select({ n: sql<string>`count(*)::text` }).from(sessions).where(and(eq(sessions.venueId, venue.id), eq(sessions.state, 'live')));
    const [att] = await r.select({ n: sql<string>`count(*)::text` }).from(attentionCases).where(and(eq(attentionCases.venueId, venue.id), eq(attentionCases.state, 'open')));
    const [rev] = await r.select({ n: sql<string>`coalesce(max(${dailyClosings.revision}), 0)::text` }).from(dailyClosings).where(and(eq(dailyClosings.venueId, venue.id), eq(dailyClosings.businessDate, d)));
    const cash = Number(cashIn?.n) + barCash, refundedCash = Number(cashRefunds?.n), expense = Number(cashExp?.n);
    return {
      cashCapturedMinor: cash, cashRefundedMinor: refundedCash, cashExpensesMinor: expense, onlineCapturedMinor: Number(online?.n) + barOnline, barCashMinor: barCash, barOnlineMinor: barOnline,
      expectedCashMinor: cash - refundedCash - expense, liveSessions: Number(live?.n), openAttentionCases: Number(att?.n), latestRevision: Number(rev?.n),
    };
  }

  /** Read-only day totals for reports (same computation as the closing preview). */
  dayTotals(venue: VenueScope, d: string) { return this.totals(this.db, venue, d); }

  async preview(venue: VenueScope, rawDate: string) {
    const d = this.checkDate(venue, rawDate);
    const t = await this.totals(this.db, venue, d);
    return {
      businessDate: d, timezone: venue.timezone,
      expectedCash: moneyOut(Math.max(0, t.expectedCashMinor), venue.currency), expectedCashSignedMinor: String(t.expectedCashMinor),
      components: { cashCaptured: moneyOut(t.cashCapturedMinor, venue.currency), cashRefunded: moneyOut(t.cashRefundedMinor, venue.currency), cashExpenses: moneyOut(t.cashExpensesMinor, venue.currency), onlineCaptured: moneyOut(t.onlineCapturedMinor, venue.currency) },
      unresolved: { liveSessions: t.liveSessions, openAttentionCases: t.openAttentionCases },
      latestRevision: t.latestRevision, nextRevision: t.latestRevision + 1,
    };
  }

  /** Append-only: every close inserts a new revision; expectedVersion is the revision number being created (1 for the first close). */
  async close(tx: Tx, venue: VenueScope, actor: string, rawDate: string, raw: unknown) {
    const d = this.checkDate(venue, rawDate);
    const b = parseInput(z.strictObject({ actualCash: money(venue.currency), reason: optionalReason, expectedVersion: z.number().int().min(1) }), raw);
    const t = await this.totals(tx, venue, d);
    const revision = t.latestRevision + 1;
    if (b.expectedVersion !== revision) throw new AppException('VERSION_CONFLICT', 'The business day was closed or revised by someone else; reload and retry', { details: { currentVersion: t.latestRevision, nextRevision: revision } });
    const actual = Number(b.actualCash.amountMinor);
    try {
      const [c] = await tx.insert(dailyClosings).values({
        orgId: venue.orgId, venueId: venue.id, businessDate: d, revision, expectedCashMinor: t.expectedCashMinor, actualCashMinor: actual, differenceMinor: actual - t.expectedCashMinor,
        snapshot: t as never, reason: b.reason ?? null, actorUserId: actor,
      }).returning();
      await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: revision > 1 ? 'daily_closing.revised' : 'daily_closing.closed', entityType: 'daily_closing', entityId: c!.id, reason: b.reason ?? null, after: { businessDate: d, revision, expectedCashMinor: t.expectedCashMinor, actualCashMinor: actual } }, tx);
      return {
        id: c!.id, businessDate: d, revision, expectedCash: moneyOut(Math.max(0, t.expectedCashMinor), venue.currency), expectedCashSignedMinor: String(t.expectedCashMinor), actualCash: moneyOut(actual, venue.currency),
        differenceSignedMinor: String(actual - t.expectedCashMinor), snapshot: t, reason: c!.reason, closedAt: c!.closedAt.toISOString(),
      };
    } catch (err) {
      if (pgCode(err) === '23505') throw new AppException('VERSION_CONFLICT', 'The business day was closed concurrently; reload and retry');
      throw err;
    }
  }
}
