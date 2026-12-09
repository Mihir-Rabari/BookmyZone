import { sql } from 'drizzle-orm';
import { char, check, date, index, integer, jsonb, pgEnum, pgTable, primaryKey, text, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { minor, pk, scopeCols, tenantFk, timestamps, tz, versionCol } from './_helpers';
import { authUser } from './auth';
import { bookings } from './booking';
import { customers, venues } from './core';
import { customerMemberships } from './membership';

export const paymentMethod = pgEnum('payment_method', ['cash', 'upi', 'razorpay']);
export const paymentState = pgEnum('payment_state', ['created', 'pending', 'captured', 'failed', 'voided']);
export const refundState = pgEnum('refund_state', ['requested', 'processing', 'processed', 'failed']);
export const paymentIntentKind = pgEnum('payment_intent_kind', ['order', 'refund']);
export const paymentIntentState = pgEnum('payment_intent_state', ['requested', 'sent', 'succeeded', 'failed', 'unknown']);
export const holdState = pgEnum('hold_state', ['active', 'converted', 'expired', 'released']);

export const paymentOrders = pgTable(
  'payment_orders',
  {
    id: pk(),
    ...scopeCols(),
    bookingId: uuid('booking_id'),
    membershipId: uuid('membership_id'),
    expectedAmountMinor: minor('expected_amount_minor').notNull(),
    currency: char('currency', { length: 3 }).notNull(),
    method: paymentMethod('method').notNull(),
    providerOrderId: text('provider_order_id'),
    state: paymentState('state').notNull().default('created'),
    version: versionCol(),
    ...timestamps(),
  },
  (t) => [
    unique('payment_orders_venue_id_uq').on(t.venueId, t.id),
    tenantFk('payment_orders_venue_fk', [t.orgId, t.venueId], [venues.orgId, venues.id]),
    tenantFk('payment_orders_booking_fk', [t.venueId, t.bookingId], [bookings.venueId, bookings.id]),
    tenantFk('payment_orders_membership_fk', [t.venueId, t.membershipId], [customerMemberships.venueId, customerMemberships.id]),
    uniqueIndex('payment_orders_provider_uq').on(t.providerOrderId).where(sql`${t.providerOrderId} is not null`),
    check('payment_orders_target_chk', sql`(${t.bookingId} is not null)::int + (${t.membershipId} is not null)::int = 1`),
    check('payment_orders_amount_chk', sql`${t.expectedAmountMinor} >= 0`),
  ],
);

export const bookingHolds = pgTable(
  'booking_holds',
  {
    id: pk(),
    venueId: uuid('venue_id').notNull(),
    bookingId: uuid('booking_id').notNull(),
    state: holdState('state').notNull().default('active'),
    expiresAt: tz('expires_at').notNull(),
    paymentOrderId: uuid('payment_order_id'),
    version: versionCol(),
    ...timestamps(),
  },
  (t) => [
    tenantFk('booking_holds_booking_fk', [t.venueId, t.bookingId], [bookings.venueId, bookings.id]),
    tenantFk('booking_holds_order_fk', [t.venueId, t.paymentOrderId], [paymentOrders.venueId, paymentOrders.id]),
    uniqueIndex('booking_holds_active_uq').on(t.bookingId).where(sql`${t.state} = 'active'`),
    index('booking_holds_expiry_idx').on(t.state, t.expiresAt),
  ],
);

export const payments = pgTable(
  'payments',
  {
    id: pk(),
    venueId: uuid('venue_id').notNull(),
    orderId: uuid('order_id'),
    bookingId: uuid('booking_id'),
    membershipId: uuid('membership_id'),
    amountMinor: minor('amount_minor').notNull(),
    currency: char('currency', { length: 3 }).notNull(),
    method: paymentMethod('method').notNull(),
    providerPaymentId: text('provider_payment_id'),
    /** Bank reference of a manually confirmed UPI payment (normalized upper case). Unique per venue when set. */
    utr: text('utr'),
    /** Optional note the admin typed when confirming the payment. */
    note: text('note'),
    state: paymentState('state').notNull(),
    capturedAt: tz('captured_at'),
    /** Set when staff marked a manual (cash or UPI) payment as not received. The row stays; it only stops counting as money kept. */
    voidedAt: tz('voided_at'),
    voidedBy: uuid('voided_by').references(() => authUser.id),
    voidReason: text('void_reason'),
    recordedBy: uuid('recorded_by').references(() => authUser.id),
    version: versionCol(),
    ...timestamps(),
  },
  (t) => [
    unique('payments_venue_id_uq').on(t.venueId, t.id),
    tenantFk('payments_order_fk', [t.venueId, t.orderId], [paymentOrders.venueId, paymentOrders.id]),
    tenantFk('payments_booking_fk', [t.venueId, t.bookingId], [bookings.venueId, bookings.id]),
    tenantFk('payments_membership_fk', [t.venueId, t.membershipId], [customerMemberships.venueId, customerMemberships.id]),
    uniqueIndex('payments_provider_uq').on(t.providerPaymentId).where(sql`${t.providerPaymentId} is not null`),
    uniqueIndex('payments_venue_utr_uq').on(t.venueId, t.utr).where(sql`${t.utr} is not null`),
    check('payments_amount_chk', sql`${t.amountMinor} >= 0`),
    check('payments_target_chk', sql`${t.bookingId} is not null or ${t.membershipId} is not null`),
    index('payments_booking_idx').on(t.venueId, t.bookingId),
  ],
);

export const refunds = pgTable(
  'refunds',
  {
    id: pk(),
    venueId: uuid('venue_id').notNull(),
    paymentId: uuid('payment_id').notNull(),
    amountMinor: minor('amount_minor').notNull(),
    feeSnapshot: jsonb('fee_snapshot'),
    providerRefundId: text('provider_refund_id'),
    state: refundState('state').notNull().default('requested'),
    reason: text('reason').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    requestedBy: uuid('requested_by').references(() => authUser.id),
    version: versionCol(),
    ...timestamps(),
  },
  (t) => [
    tenantFk('refunds_payment_fk', [t.venueId, t.paymentId], [payments.venueId, payments.id]),
    uniqueIndex('refunds_provider_uq').on(t.providerRefundId).where(sql`${t.providerRefundId} is not null`),
    uniqueIndex('refunds_idem_uq').on(t.venueId, t.idempotencyKey),
    check('refunds_amount_chk', sql`${t.amountMinor} > 0`),
  ],
);

/**
 * Durable outbox for gateway side effects (B-016). The row is committed BEFORE the gateway is called; the call happens
 * outside any database transaction; the result is recorded in a new short transaction. `idempotency_key` is sent to the
 * gateway (Razorpay receipt for orders, notes + header for refunds) and is how reconciliation finds what the gateway did.
 */
export const paymentIntents = pgTable(
  'payment_intents',
  {
    id: pk(),
    venueId: uuid('venue_id').notNull(),
    kind: paymentIntentKind('kind').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    state: paymentIntentState('state').notNull().default('requested'),
    paymentOrderId: uuid('payment_order_id'),
    refundId: uuid('refund_id').references(() => refunds.id),
    providerPaymentId: text('provider_payment_id'),
    amountMinor: minor('amount_minor').notNull(),
    currency: char('currency', { length: 3 }).notNull(),
    providerRef: text('provider_ref'),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    sentAt: tz('sent_at'),
    version: versionCol(),
    ...timestamps(),
  },
  (t) => [
    tenantFk('payment_intents_order_fk', [t.venueId, t.paymentOrderId], [paymentOrders.venueId, paymentOrders.id]),
    uniqueIndex('payment_intents_key_uq').on(t.idempotencyKey),
    uniqueIndex('payment_intents_order_uq').on(t.paymentOrderId).where(sql`${t.paymentOrderId} is not null`),
    uniqueIndex('payment_intents_refund_uq').on(t.refundId).where(sql`${t.refundId} is not null`),
    index('payment_intents_open_idx').on(t.state, t.updatedAt).where(sql`${t.state} in ('requested','sent','unknown')`),
    check('payment_intents_target_chk', sql`(${t.kind} = 'order' and ${t.paymentOrderId} is not null) or (${t.kind} = 'refund' and ${t.refundId} is not null)`),
    check('payment_intents_amount_chk', sql`${t.amountMinor} > 0`),
  ],
);

/**
 * Append-only ledger of everything that changes what a booking costs AFTER its quote was accepted: extending a live session, ending it early,
 * overtime, a later game change, a manual adjustment. The quote stays immutable; the amount owed for a booking is
 * quote total + SUM(amount_minor) here (DuesService.balanceOf is the one place that adds them up). Negative rows are credits.
 * `idempotency_key` is unique per venue, so a replayed request can never charge twice.
 */
export const bookingCharges = pgTable(
  'booking_charges',
  {
    id: pk(),
    ...scopeCols(),
    bookingId: uuid('booking_id').notNull(),
    kind: text('kind').notNull(),
    /** Signed: minutes added (extension, overtime) or given back (early_end_credit). */
    minutes: integer('minutes').notNull(),
    /** Signed minor units (paise), tax inclusive like every price. */
    amountMinor: minor('amount_minor').notNull(),
    currency: char('currency', { length: 3 }).notNull(),
    /** What the amount was derived from: tariff version, priced lines, game, the interval. */
    provenance: jsonb('provenance').notNull(),
    reason: text('reason'),
    createdBy: uuid('created_by').references(() => authUser.id),
    idempotencyKey: text('idempotency_key').notNull(),
    createdAt: tz('created_at').notNull().defaultNow(),
  },
  (t) => [
    unique('booking_charges_venue_id_uq').on(t.venueId, t.id),
    tenantFk('booking_charges_venue_fk', [t.orgId, t.venueId], [venues.orgId, venues.id]),
    tenantFk('booking_charges_booking_fk', [t.venueId, t.bookingId], [bookings.venueId, bookings.id]),
    uniqueIndex('booking_charges_idem_uq').on(t.venueId, t.idempotencyKey),
    index('booking_charges_booking_idx').on(t.venueId, t.bookingId),
    check('booking_charges_kind_chk', sql`${t.kind} in ('extension','overtime','early_end_credit','game_change','adjustment')`),
    check('booking_charges_sign_chk', sql`(${t.kind} in ('extension','overtime') and ${t.amountMinor} >= 0 and ${t.minutes} >= 0) or (${t.kind} = 'early_end_credit' and ${t.amountMinor} <= 0 and ${t.minutes} <= 0) or ${t.kind} in ('game_change','adjustment')`),
  ],
);

export const invoices = pgTable(
  'invoices',
  {
    id: pk(),
    venueId: uuid('venue_id').notNull(),
    customerId: uuid('customer_id').notNull(),
    bookingId: uuid('booking_id'),
    membershipId: uuid('membership_id'),
    number: text('number').notNull(),
    /** Numbering series (INV, RCP, CN) and the business-year period the sequence belongs to (U-8). */
    series: text('series').notNull(),
    period: text('period').notNull(),
    seq: integer('seq').notNull(),
    kind: text('kind').notNull().default('invoice'),
    correctsInvoiceId: uuid('corrects_invoice_id'),
    /** Receipts point at the captured payment, credit notes at the processed refund (each at most once). */
    paymentId: uuid('payment_id'),
    refundId: uuid('refund_id').references(() => refunds.id),
    /** Supplementary invoices and the credit notes of a charge point at the booking charge they document (each at most once). */
    chargeId: uuid('charge_id'),
    amountMinor: minor('amount_minor').notNull(),
    currency: char('currency', { length: 3 }).notNull(),
    issuedSnapshot: jsonb('issued_snapshot').notNull(),
    issuedAt: tz('issued_at').notNull().defaultNow(),
  },
  (t) => [
    unique('invoices_venue_id_uq').on(t.venueId, t.id),
    tenantFk('invoices_customer_fk', [t.venueId, t.customerId], [customers.venueId, customers.id]),
    tenantFk('invoices_booking_fk', [t.venueId, t.bookingId], [bookings.venueId, bookings.id]),
    tenantFk('invoices_membership_fk', [t.venueId, t.membershipId], [customerMemberships.venueId, customerMemberships.id]),
    tenantFk('invoices_charge_fk', [t.venueId, t.chargeId], [bookingCharges.venueId, bookingCharges.id]),
    tenantFk('invoices_payment_fk', [t.venueId, t.paymentId], [payments.venueId, payments.id]),
    tenantFk('invoices_corrects_fk', [t.venueId, t.correctsInvoiceId], [t.venueId, t.id]),
    uniqueIndex('invoices_number_uq').on(t.venueId, t.number),
    uniqueIndex('invoices_series_seq_uq').on(t.venueId, t.series, t.period, t.seq),
    uniqueIndex('invoices_payment_uq').on(t.paymentId).where(sql`${t.paymentId} is not null`),
    uniqueIndex('invoices_charge_uq').on(t.chargeId).where(sql`${t.chargeId} is not null`),
    uniqueIndex('invoices_refund_uq').on(t.refundId).where(sql`${t.refundId} is not null`),
    uniqueIndex('invoices_booking_doc_uq').on(t.bookingId).where(sql`${t.kind} = 'invoice' and ${t.bookingId} is not null`),
    uniqueIndex('invoices_membership_doc_uq').on(t.membershipId).where(sql`${t.kind} = 'invoice' and ${t.membershipId} is not null`),
    index('invoices_issued_idx').on(t.venueId, t.issuedAt, t.id),
    index('invoices_customer_idx').on(t.venueId, t.customerId),
    check('invoices_link_chk', sql`(${t.kind} <> 'receipt' or ${t.paymentId} is not null) and (${t.kind} <> 'credit_note' or ${t.refundId} is not null or ${t.chargeId} is not null) and (${t.kind} <> 'supplementary_invoice' or ${t.chargeId} is not null)`),
    check('invoices_kind_chk', sql`${t.kind} in ('invoice','credit_note','receipt','supplementary_invoice')`),
    check('invoices_amount_chk', sql`${t.amountMinor} >= 0`),
  ],
);

/** Gap-free counters, one row per venue, series and business-year period. Only ever advanced by exactly one (trigger enforced). */
export const documentSequences = pgTable(
  'document_sequences',
  {
    venueId: uuid('venue_id').notNull().references(() => venues.id),
    series: text('series').notNull(),
    period: text('period').notNull(),
    lastValue: integer('last_value').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.venueId, t.series, t.period] }), check('document_sequences_value_chk', sql`${t.lastValue} >= 0`)],
);

export const invoiceLines = pgTable(
  'invoice_lines',
  {
    id: pk(),
    venueId: uuid('venue_id').notNull(),
    invoiceId: uuid('invoice_id').notNull(),
    lineNo: integer('line_no').notNull(),
    description: text('description').notNull(),
    amountMinor: minor('amount_minor').notNull(),
  },
  (t) => [
    tenantFk('invoice_lines_invoice_fk', [t.venueId, t.invoiceId], [invoices.venueId, invoices.id]),
    uniqueIndex('invoice_lines_no_uq').on(t.invoiceId, t.lineNo),
    check('invoice_lines_amount_chk', sql`${t.amountMinor} >= 0`),
  ],
);

export const expenses = pgTable(
  'expenses',
  {
    id: pk(),
    ...scopeCols(),
    category: text('category').notNull(),
    businessDate: date('business_date').notNull(),
    amountMinor: minor('amount_minor').notNull(),
    method: paymentMethod('method').notNull(),
    receiptRef: text('receipt_ref'),
    reversalOfId: uuid('reversal_of_id'),
    createdBy: uuid('created_by').references(() => authUser.id),
    version: versionCol(),
    ...timestamps(),
  },
  (t) => [
    unique('expenses_venue_id_uq').on(t.venueId, t.id),
    tenantFk('expenses_venue_fk', [t.orgId, t.venueId], [venues.orgId, venues.id]),
    check('expenses_amount_chk', sql`${t.amountMinor} >= 0`),
    index('expenses_date_idx').on(t.venueId, t.businessDate),
  ],
);

export const dailyClosings = pgTable(
  'daily_closings',
  {
    id: pk(),
    ...scopeCols(),
    businessDate: date('business_date').notNull(),
    revision: integer('revision').notNull().default(1),
    expectedCashMinor: minor('expected_cash_minor').notNull(),
    actualCashMinor: minor('actual_cash_minor').notNull(),
    differenceMinor: minor('difference_minor').notNull(),
    snapshot: jsonb('snapshot').notNull(),
    reason: text('reason'),
    actorUserId: uuid('actor_user_id').notNull().references(() => authUser.id),
    closedAt: tz('closed_at').notNull().defaultNow(),
  },
  (t) => [
    tenantFk('daily_closings_venue_fk', [t.orgId, t.venueId], [venues.orgId, venues.id]),
    uniqueIndex('daily_closings_rev_uq').on(t.venueId, t.businessDate, t.revision),
    check('daily_closings_cash_chk', sql`${t.actualCashMinor} >= 0 and ${t.differenceMinor} = ${t.actualCashMinor} - ${t.expectedCashMinor}`),
  ],
);
