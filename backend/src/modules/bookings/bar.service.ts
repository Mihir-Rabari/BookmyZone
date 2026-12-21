import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { VenueScope } from '../../common/auth/principal';
import { ClockService } from '../../common/clock';
import { pgCode, type Tx } from '../../common/db/tx';
import { AppException } from '../../common/errors/app-exception';
import { assertVersion } from '../../common/version';
import { parseInput } from '../../common/zod-body';
import { DB, type Database } from '../../db/db.module';
import { barItems, barOrderLines, barOrders, barSettlements, barStockMoves, bookings, customers, stations } from '../../db/schema';
import { AuditService } from '../audit/audit.service';
import { BookingsService } from './bookings.service';
import { moneyOut } from './money';

type ItemRow = typeof barItems.$inferSelect;
type OrderRow = typeof barOrders.$inferSelect;

const minorStr = z.string().regex(/^\d{1,12}$/);
const createItemBody = z.strictObject({ name: z.string().trim().min(1).max(80), priceMinor: minorStr, stockQty: z.number().int().min(0).max(100_000).optional() });
const updateItemBody = z.strictObject({
  expectedVersion: z.number().int().min(1), name: z.string().trim().min(1).max(80).optional(), priceMinor: minorStr.optional(), active: z.boolean().optional(),
});
const stockBody = z.strictObject({ delta: z.number().int().refine((n) => n !== 0, 'Enter a quantity other than 0').refine((n) => Math.abs(n) <= 100_000), reason: z.enum(['restock', 'adjust']).default('restock') });
const archiveItemBody = z.strictObject({ expectedVersion: z.number().int().min(1).optional() });
const lines = z.array(z.strictObject({ itemId: z.uuid(), qty: z.number().int().min(1).max(50) })).min(1).max(30);
const orderBody = z.strictObject({ bookingId: z.uuid(), lines });
export const customerOrderBody = z.strictObject({ lines });
const cancelBody = z.strictObject({ expectedVersion: z.number().int().min(1), reason: z.string().trim().min(1).max(300).optional() });
const serveBody = z.strictObject({ expectedVersion: z.number().int().min(1).optional() });
/** Staff mark the bar tab paid. The UTR is always optional for staff; the amount defaults to everything still due. */
const settleBody = z.strictObject({
  method: z.enum(['cash', 'upi']),
  utr: z.string().trim().regex(/^[A-Za-z0-9]{6,30}$/, 'UTR must be 6 to 30 letters or digits').optional(),
  amountMinor: minorStr.optional(),
  note: z.string().trim().max(300).optional(),
});

/**
 * The bar: a menu with stock, orders placed while a session is live (by the customer in the app or by staff), and the tab that must be
 * settled before the session can end. Bar money is kept apart from the booking's own payments so the booking's dues never change.
 */
@Injectable()
export class BarService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly clock: ClockService,
    private readonly audit: AuditService,
    private readonly bookings: BookingsService,
  ) {}

  private itemOut(i: ItemRow, currency: string) {
    return { id: i.id, version: Number(i.version), name: i.name, price: moneyOut(Number(i.priceMinor), currency), stockQty: i.stockQty, active: i.active, archivedAt: i.deletedAt?.toISOString() ?? null, createdAt: i.createdAt.toISOString(), updatedAt: i.updatedAt.toISOString() };
  }

  // ------------------------------------------------------------ menu and stock

  async listItems(venue: VenueScope, q: { status?: string }) {
    const rows = await this.db.select().from(barItems).where(and(eq(barItems.venueId, venue.id), q.status === 'archived' ? sql`${barItems.deletedAt} is not null` : q.status === 'all' ? undefined : isNull(barItems.deletedAt))).orderBy(asc(barItems.name));
    return { items: rows.map((i) => this.itemOut(i, venue.currency)) };
  }

  async createItem(tx: Tx, venue: VenueScope, actor: string, raw: unknown) {
    const b = parseInput(createItemBody, raw);
    try {
      const [row] = await tx.insert(barItems).values({ orgId: venue.orgId, venueId: venue.id, name: b.name, priceMinor: Number(b.priceMinor), stockQty: b.stockQty ?? 0 }).returning();
      if (row!.stockQty > 0) await tx.insert(barStockMoves).values({ venueId: venue.id, itemId: row!.id, delta: row!.stockQty, reason: 'restock', actorUserId: actor });
      await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'bar.item_created', entityType: 'bar_item', entityId: row!.id, after: { name: b.name, priceMinor: b.priceMinor, stockQty: row!.stockQty } }, tx);
      return this.itemOut(row!, venue.currency);
    } catch (e) {
      if (pgCode(e) === '23505') throw new AppException('INVALID_INPUT', 'An item with this name already exists', { fieldErrors: [{ path: 'name', message: 'already exists', code: 'duplicate' }] });
      throw e;
    }
  }

  private async lockItem(tx: Tx, venueId: string, id: string): Promise<ItemRow> {
    const [i] = await tx.select().from(barItems).where(and(eq(barItems.venueId, venueId), eq(barItems.id, id))).limit(1).for('update');
    if (!i) throw new AppException('NOT_FOUND', 'Bar item not found');
    return i;
  }

  async updateItem(tx: Tx, venue: VenueScope, actor: string, id: string, raw: unknown) {
    const b = parseInput(updateItemBody, raw);
    const i = await this.lockItem(tx, venue.id, id);
    assertVersion(Number(i.version), b.expectedVersion, 'bar item');
    const patch: Partial<typeof barItems.$inferInsert> = { updatedAt: this.clock.now() };
    if (b.name !== undefined) patch.name = b.name;
    if (b.priceMinor !== undefined) patch.priceMinor = Number(b.priceMinor);
    if (b.active !== undefined) patch.active = b.active;
    try {
      const [u] = await tx.update(barItems).set({ ...patch, version: sql`${barItems.version} + 1` }).where(eq(barItems.id, id)).returning();
      await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'bar.item_updated', entityType: 'bar_item', entityId: id, after: { name: u!.name, priceMinor: Number(u!.priceMinor), active: u!.active } }, tx);
      return this.itemOut(u!, venue.currency);
    } catch (e) {
      if (pgCode(e) === '23505') throw new AppException('INVALID_INPUT', 'An item with this name already exists', { fieldErrors: [{ path: 'name', message: 'already exists', code: 'duplicate' }] });
      throw e;
    }
  }

  /** Adds (restock) or corrects (adjust, may be negative) the quantity on the shelf. Stock never goes below zero. */
  async changeStock(tx: Tx, venue: VenueScope, actor: string, id: string, raw: unknown) {
    const b = parseInput(stockBody, raw);
    const i = await this.lockItem(tx, venue.id, id);
    if (b.reason === 'restock' && b.delta < 0) throw new AppException('INVALID_INPUT', 'A restock adds stock; use an adjustment to take stock off', { fieldErrors: [{ path: 'delta', message: 'must be positive for a restock', code: 'invalid' }] });
    if (i.stockQty + b.delta < 0) throw new AppException('INVALID_INPUT', `Only ${i.stockQty} in stock`, { fieldErrors: [{ path: 'delta', message: 'would take stock below zero', code: 'invalid' }] });
    const [u] = await tx.update(barItems).set({ stockQty: sql`${barItems.stockQty} + ${b.delta}`, version: sql`${barItems.version} + 1`, updatedAt: this.clock.now() }).where(eq(barItems.id, id)).returning();
    await tx.insert(barStockMoves).values({ venueId: venue.id, itemId: id, delta: b.delta, reason: b.reason, actorUserId: actor });
    await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'bar.stock_changed', entityType: 'bar_item', entityId: id, after: { delta: b.delta, reason: b.reason, stockQty: u!.stockQty } }, tx);
    return this.itemOut(u!, venue.currency);
  }

  /** Soft-deletes a bar item so it leaves the menu while keeping past order lines and stock moves intact. */
  async archiveItem(tx: Tx, venue: VenueScope, actor: string, id: string, raw: unknown) {
    const b = parseInput(archiveItemBody, raw ?? {});
    const i = await this.lockItem(tx, venue.id, id);
    if (i.deletedAt) return this.itemOut(i, venue.currency);
    if (b.expectedVersion !== undefined) assertVersion(Number(i.version), b.expectedVersion, 'bar item');
    const now = this.clock.now();
    const [u] = await tx.update(barItems).set({ deletedAt: now, active: false, version: sql`${barItems.version} + 1`, updatedAt: now }).where(eq(barItems.id, id)).returning();
    await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'bar.item_archived', entityType: 'bar_item', entityId: id, after: { name: u!.name, archivedAt: u!.deletedAt?.toISOString() ?? null } }, tx);
    return this.itemOut(u!, venue.currency);
  }

  // ------------------------------------------------------------ orders

  private async orderOuts(r: Database | Tx, venue: VenueScope, rows: OrderRow[]) {
    if (rows.length === 0) return [];
    const ids = rows.map((o) => o.id);
    const ls = await r.select().from(barOrderLines).where(inArray(barOrderLines.orderId, ids));
    const bk = await r.select({ id: bookings.id, reference: bookings.reference, customerId: bookings.customerId, stationLabel: stations.label, customerName: customers.displayName })
      .from(bookings).innerJoin(stations, and(eq(stations.venueId, bookings.venueId), eq(stations.id, bookings.stationId)))
      .innerJoin(customers, and(eq(customers.venueId, bookings.venueId), eq(customers.id, bookings.customerId)))
      .where(and(eq(bookings.venueId, venue.id), inArray(bookings.id, [...new Set(rows.map((o) => o.bookingId))])));
    const byBooking = new Map(bk.map((b) => [b.id, b]));
    return rows.map((o) => {
      const b = byBooking.get(o.bookingId);
      return {
        id: o.id, version: Number(o.version), bookingId: o.bookingId, bookingReference: b?.reference ?? null, customerName: b?.customerName ?? null, stationLabel: b?.stationLabel ?? null,
        source: o.source, state: o.state, total: moneyOut(Number(o.totalMinor), venue.currency),
        lines: ls.filter((l) => l.orderId === o.id).map((l) => ({ itemId: l.itemId, name: l.name, qty: l.qty, unitPrice: moneyOut(Number(l.unitPriceMinor), venue.currency) })),
        createdAt: o.createdAt.toISOString(), servedAt: o.servedAt?.toISOString() ?? null,
      };
    });
  }

  async listOrders(venue: VenueScope, q: { state?: string; bookingId?: string }) {
    if (q.state && !['open', 'placed', 'served', 'cancelled', 'all'].includes(q.state)) throw new AppException('INVALID_INPUT', 'invalid state', { fieldErrors: [{ path: 'state', message: 'invalid' }] });
    if (q.bookingId && !z.uuid().safeParse(q.bookingId).success) throw new AppException('INVALID_INPUT', 'bookingId must be a UUID', { fieldErrors: [{ path: 'bookingId', message: 'invalid' }] });
    const state = q.state ?? 'open';
    const rows = await this.db.select().from(barOrders).where(and(
      eq(barOrders.venueId, venue.id), q.bookingId ? eq(barOrders.bookingId, q.bookingId) : undefined,
      state === 'open' || state === 'placed' ? eq(barOrders.state, 'placed') : state === 'all' ? undefined : eq(barOrders.state, state),
    )).orderBy(state === 'open' || state === 'placed' ? asc(barOrders.createdAt) : desc(barOrders.createdAt)).limit(100);
    return { items: await this.orderOuts(this.db, venue, rows), openCount: await this.openCount(venue.id) };
  }

  async openCount(venueId: string): Promise<number> {
    const [r] = await this.db.select({ n: sql<number>`count(*)::int` }).from(barOrders).where(and(eq(barOrders.venueId, venueId), eq(barOrders.state, 'placed')));
    return r?.n ?? 0;
  }

  /**
   * Places an order against a live session: stock is taken off the shelf in the same transaction, prices are the menu prices now, and the
   * total joins the tab. The booking must be live (checked in) so the bar only opens for people who are actually at the venue.
   */
  async placeOrder(tx: Tx, venue: VenueScope, actor: string, source: 'customer' | 'admin', bookingId: string, rawLines: z.infer<typeof lines>) {
    const b = await this.bookings.lockBooking(tx, venue.id, bookingId);
    if (b.state !== 'live') throw new AppException('INVALID_TRANSITION', 'The bar is open only while the session is live', { details: { state: b.state } });
    const want = new Map<string, number>();
    for (const l of rawLines) want.set(l.itemId, (want.get(l.itemId) ?? 0) + l.qty);
    const ids = [...want.keys()].sort(); // fixed lock order, so two orders never deadlock
    const items: ItemRow[] = [];
    for (const id of ids) items.push(await this.lockItem(tx, venue.id, id));
    let total = 0;
    for (const i of items) {
      const qty = want.get(i.id)!;
      if (i.deletedAt || !i.active) throw new AppException('RESOURCE_INACTIVE', `${i.name} is not on the menu`);
      if (i.stockQty < qty) throw new AppException('INVALID_INPUT', i.stockQty === 0 ? `${i.name} is out of stock` : `Only ${i.stockQty} ${i.name} left`, { fieldErrors: [{ path: 'lines', message: `${i.name}: only ${i.stockQty} left`, code: 'out_of_stock' }] });
      total += Number(i.priceMinor) * qty;
    }
    const [o] = await tx.insert(barOrders).values({ venueId: venue.id, bookingId, source, totalMinor: total, createdBy: actor }).returning();
    for (const i of items) {
      const qty = want.get(i.id)!;
      await tx.insert(barOrderLines).values({ venueId: venue.id, orderId: o!.id, itemId: i.id, name: i.name, unitPriceMinor: Number(i.priceMinor), qty });
      await tx.update(barItems).set({ stockQty: sql`${barItems.stockQty} - ${qty}`, version: sql`${barItems.version} + 1`, updatedAt: this.clock.now() }).where(eq(barItems.id, i.id));
      await tx.insert(barStockMoves).values({ venueId: venue.id, itemId: i.id, delta: -qty, reason: 'order', orderId: o!.id, actorUserId: actor });
    }
    await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'bar.order_placed', entityType: 'bar_order', entityId: o!.id, after: { bookingId, source, totalMinor: total } }, tx);
    return (await this.orderOuts(tx, venue, [o!]))[0]!;
  }

  createForAdmin(tx: Tx, venue: VenueScope, actor: string, raw: unknown) {
    const b = parseInput(orderBody, raw);
    return this.placeOrder(tx, venue, actor, 'admin', b.bookingId, b.lines);
  }

  private async lockOrder(tx: Tx, venueId: string, id: string): Promise<OrderRow> {
    const [o] = await tx.select().from(barOrders).where(and(eq(barOrders.venueId, venueId), eq(barOrders.id, id))).limit(1).for('update');
    if (!o) throw new AppException('NOT_FOUND', 'Bar order not found');
    return o;
  }

  async serve(tx: Tx, venue: VenueScope, actor: string, id: string, raw: unknown) {
    const b = parseInput(serveBody, raw ?? {});
    const o = await this.lockOrder(tx, venue.id, id);
    if (o.state === 'served') return (await this.orderOuts(tx, venue, [o]))[0]!;
    if (o.state !== 'placed') throw new AppException('INVALID_TRANSITION', `A ${o.state} order cannot be served`);
    if (b.expectedVersion !== undefined) assertVersion(Number(o.version), b.expectedVersion, 'bar order');
    const now = this.clock.now();
    const [u] = await tx.update(barOrders).set({ state: 'served', servedAt: now, version: sql`${barOrders.version} + 1`, updatedAt: now }).where(eq(barOrders.id, id)).returning();
    await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'bar.order_served', entityType: 'bar_order', entityId: id }, tx);
    return (await this.orderOuts(tx, venue, [u!]))[0]!;
  }

  /** Cancels an order that has not been served: the stock goes back on the shelf and the tab shrinks. */
  async cancel(tx: Tx, venue: VenueScope, actor: string, id: string, raw: unknown) {
    const b = parseInput(cancelBody, raw);
    const o = await this.lockOrder(tx, venue.id, id);
    if (o.state === 'cancelled') return (await this.orderOuts(tx, venue, [o]))[0]!;
    if (o.state !== 'placed') throw new AppException('INVALID_TRANSITION', 'A served order cannot be cancelled');
    assertVersion(Number(o.version), b.expectedVersion, 'bar order');
    const ls = await tx.select().from(barOrderLines).where(eq(barOrderLines.orderId, id));
    for (const l of [...ls].sort((x, y) => x.itemId.localeCompare(y.itemId))) {
      await this.lockItem(tx, venue.id, l.itemId);
      await tx.update(barItems).set({ stockQty: sql`${barItems.stockQty} + ${l.qty}`, version: sql`${barItems.version} + 1`, updatedAt: this.clock.now() }).where(eq(barItems.id, l.itemId));
      await tx.insert(barStockMoves).values({ venueId: venue.id, itemId: l.itemId, delta: l.qty, reason: 'order_cancel', orderId: id, actorUserId: actor });
    }
    const [u] = await tx.update(barOrders).set({ state: 'cancelled', version: sql`${barOrders.version} + 1`, updatedAt: this.clock.now() }).where(eq(barOrders.id, id)).returning();
    await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'bar.order_cancelled', entityType: 'bar_order', entityId: id, reason: b.reason ?? null }, tx);
    return (await this.orderOuts(tx, venue, [u!]))[0]!;
  }

  // ------------------------------------------------------------ the tab

  /** What the booking owes the bar: all non-cancelled orders less everything staff have marked paid. */
  async tabTotals(r: Database | Tx, venueId: string, bookingId: string): Promise<{ orderedMinor: number; paidMinor: number; dueMinor: number }> {
    const [o] = await r.select({ t: sql<string>`coalesce(sum(${barOrders.totalMinor}), 0)::text` }).from(barOrders).where(and(eq(barOrders.venueId, venueId), eq(barOrders.bookingId, bookingId), ne(barOrders.state, 'cancelled')));
    const [p] = await r.select({ t: sql<string>`coalesce(sum(${barSettlements.amountMinor}), 0)::text` }).from(barSettlements).where(and(eq(barSettlements.venueId, venueId), eq(barSettlements.bookingId, bookingId)));
    const orderedMinor = Number(o?.t ?? 0);
    const paidMinor = Number(p?.t ?? 0);
    return { orderedMinor, paidMinor, dueMinor: Math.max(0, orderedMinor - paidMinor) };
  }

  async tab(r: Database | Tx, venue: VenueScope, bookingId: string) {
    const rows = await r.select().from(barOrders).where(and(eq(barOrders.venueId, venue.id), eq(barOrders.bookingId, bookingId))).orderBy(asc(barOrders.createdAt));
    const t = await this.tabTotals(r, venue.id, bookingId);
    const sets = await r.select().from(barSettlements).where(and(eq(barSettlements.venueId, venue.id), eq(barSettlements.bookingId, bookingId))).orderBy(asc(barSettlements.createdAt));
    return {
      bookingId, ordered: moneyOut(t.orderedMinor, venue.currency), paid: moneyOut(t.paidMinor, venue.currency), due: moneyOut(t.dueMinor, venue.currency),
      orders: await this.orderOuts(r, venue, rows),
      payments: sets.map((s) => ({ id: s.id, amount: moneyOut(Number(s.amountMinor), venue.currency), method: s.method, utr: s.utr, note: s.note, createdAt: s.createdAt.toISOString() })),
    };
  }

  async getTab(venue: VenueScope, bookingId: string) {
    const [b] = await this.db.select({ id: bookings.id }).from(bookings).where(and(eq(bookings.venueId, venue.id), eq(bookings.id, bookingId))).limit(1);
    if (!b) throw new AppException('NOT_FOUND', 'Booking not found');
    return this.tab(this.db, venue, bookingId);
  }

  /** Staff record money taken for the tab (cash or UPI, UTR optional). Defaults to the full amount due; part payments are allowed. */
  async settle(tx: Tx, venue: VenueScope, actor: string, bookingId: string, raw: unknown) {
    const b = parseInput(settleBody, raw);
    const bk = await this.bookings.lockBooking(tx, venue.id, bookingId);
    if (bk.state !== 'live' && bk.state !== 'completed') throw new AppException('INVALID_TRANSITION', 'Only a live or completed session has a bar tab to settle');
    const t = await this.tabTotals(tx, venue.id, bookingId);
    if (t.dueMinor === 0) throw new AppException('INVALID_TRANSITION', 'The bar tab has nothing due');
    const amount = b.amountMinor === undefined ? t.dueMinor : Number(b.amountMinor);
    if (amount <= 0 || amount > t.dueMinor) throw new AppException('INVALID_INPUT', 'The amount must be between 1 and what is due', { fieldErrors: [{ path: 'amountMinor', message: `at most ${t.dueMinor}`, code: 'invalid' }] });
    const [s] = await tx.insert(barSettlements).values({ venueId: venue.id, bookingId, amountMinor: amount, method: b.method, utr: b.utr?.toUpperCase() ?? null, note: b.note ?? null, recordedBy: actor }).returning();
    await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'bar.tab_settled', entityType: 'booking', entityId: bookingId, after: { amountMinor: amount, method: b.method, utr: b.utr ?? null, settlementId: s!.id } }, tx);
    return this.tab(tx, venue, bookingId);
  }

  /** Called when a session is about to end: the bar tab must be paid first. */
  async assertSettled(tx: Tx, venue: VenueScope, bookingId: string): Promise<void> {
    const t = await this.tabTotals(tx, venue.id, bookingId);
    if (t.dueMinor > 0) {
      throw new AppException('PAYMENT_STATE_CONFLICT', 'The bar tab must be paid before the session can end', { details: { barDue: moneyOut(t.dueMinor, venue.currency), reason: 'bar_tab_unpaid' } });
    }
  }

  // ------------------------------------------------------------ customer view

  /** Menu (what is in stock) plus the customer's own orders. The caller has already proven the booking is theirs. */
  async customerView(venue: VenueScope, booking: { id: string; state: string }) {
    const open = booking.state === 'live';
    const menu = open
      ? (await this.db.select().from(barItems).where(and(eq(barItems.venueId, venue.id), eq(barItems.active, true), isNull(barItems.deletedAt), sql`${barItems.stockQty} > 0`)).orderBy(asc(barItems.name)))
        .map((i) => ({ id: i.id, name: i.name, price: moneyOut(Number(i.priceMinor), venue.currency), inStock: i.stockQty }))
      : [];
    const tab = await this.tab(this.db, venue, booking.id);
    return { open, menu, tab: { ordered: tab.ordered, paid: tab.paid, due: tab.due, orders: tab.orders.map((o) => ({ id: o.id, state: o.state, total: o.total, lines: o.lines, createdAt: o.createdAt })) } };
  }
}
