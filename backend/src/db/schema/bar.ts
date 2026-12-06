import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, pgTable, text, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { authUser } from './auth';
import { bookings } from './booking';
import { archive, minor, pk, scopeCols, tenantFk, timestamps, tz, versionCol } from './_helpers';
import { venues } from './core';

/** A thing the bar sells. `stockQty` is what is on the shelf; every change goes through `bar_stock_moves`. */
export const barItems = pgTable(
  'bar_items',
  {
    id: pk(),
    ...scopeCols(),
    name: text('name').notNull(),
    priceMinor: minor('price_minor').notNull(),
    stockQty: integer('stock_qty').notNull().default(0),
    active: boolean('active').notNull().default(true),
    version: versionCol(),
    ...timestamps(),
    ...archive(),
  },
  (t) => [
    unique('bar_items_venue_id_uq').on(t.venueId, t.id),
    tenantFk('bar_items_venue_fk', [t.orgId, t.venueId], [venues.orgId, venues.id]),
    uniqueIndex('bar_items_name_uq').on(t.venueId, t.name).where(sql`${t.deletedAt} is null`),
    check('bar_items_price_chk', sql`${t.priceMinor} >= 0`),
    check('bar_items_stock_chk', sql`${t.stockQty} >= 0`),
  ],
);

export const barStockMoves = pgTable(
  'bar_stock_moves',
  {
    id: pk(),
    venueId: uuid('venue_id').notNull(),
    itemId: uuid('item_id').notNull(),
    delta: integer('delta').notNull(),
    reason: text('reason').notNull(),
    orderId: uuid('order_id'),
    actorUserId: uuid('actor_user_id').references(() => authUser.id),
    createdAt: tz('created_at').notNull().defaultNow(),
  },
  (t) => [
    tenantFk('bar_stock_moves_item_fk', [t.venueId, t.itemId], [barItems.venueId, barItems.id]),
    index('bar_stock_moves_item_idx').on(t.itemId, t.createdAt),
    check('bar_stock_moves_reason_chk', sql`${t.reason} in ('restock','adjust','order','order_cancel')`),
  ],
);

/** One order placed during a live session. The customer's tab is the sum of the non-cancelled orders of the booking. */
export const barOrders = pgTable(
  'bar_orders',
  {
    id: pk(),
    venueId: uuid('venue_id').notNull(),
    bookingId: uuid('booking_id').notNull(),
    source: text('source').notNull(),
    state: text('state').notNull().default('placed'),
    totalMinor: minor('total_minor').notNull(),
    createdBy: uuid('created_by').references(() => authUser.id),
    servedAt: tz('served_at'),
    version: versionCol(),
    ...timestamps(),
  },
  (t) => [
    unique('bar_orders_venue_id_uq').on(t.venueId, t.id),
    tenantFk('bar_orders_booking_fk', [t.venueId, t.bookingId], [bookings.venueId, bookings.id]),
    index('bar_orders_booking_idx').on(t.bookingId),
    index('bar_orders_open_idx').on(t.venueId, t.state, t.createdAt),
    check('bar_orders_source_chk', sql`${t.source} in ('customer','admin')`),
    check('bar_orders_state_chk', sql`${t.state} in ('placed','served','cancelled')`),
  ],
);

export const barOrderLines = pgTable(
  'bar_order_lines',
  {
    id: pk(),
    venueId: uuid('venue_id').notNull(),
    orderId: uuid('order_id').notNull(),
    itemId: uuid('item_id').notNull(),
    name: text('name').notNull(),
    unitPriceMinor: minor('unit_price_minor').notNull(),
    qty: integer('qty').notNull(),
  },
  (t) => [
    tenantFk('bar_order_lines_order_fk', [t.venueId, t.orderId], [barOrders.venueId, barOrders.id]),
    tenantFk('bar_order_lines_item_fk', [t.venueId, t.itemId], [barItems.venueId, barItems.id]),
    index('bar_order_lines_order_idx').on(t.orderId),
    check('bar_order_lines_qty_chk', sql`${t.qty} > 0`),
  ],
);

/** Money the admin took for the bar tab of a booking. The UTR is optional for staff. Kept apart from the booking's own payments. */
export const barSettlements = pgTable(
  'bar_settlements',
  {
    id: pk(),
    venueId: uuid('venue_id').notNull(),
    bookingId: uuid('booking_id').notNull(),
    amountMinor: minor('amount_minor').notNull(),
    method: text('method').notNull(),
    utr: text('utr'),
    note: text('note'),
    recordedBy: uuid('recorded_by').references(() => authUser.id),
    createdAt: tz('created_at').notNull().defaultNow(),
  },
  (t) => [
    tenantFk('bar_settlements_booking_fk', [t.venueId, t.bookingId], [bookings.venueId, bookings.id]),
    index('bar_settlements_booking_idx').on(t.bookingId),
    check('bar_settlements_amount_chk', sql`${t.amountMinor} > 0`),
    check('bar_settlements_method_chk', sql`${t.method} in ('cash','upi')`),
  ],
);
