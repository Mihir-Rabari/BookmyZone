import { sql } from 'drizzle-orm';
import { check, index, integer, pgEnum, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { minor, pk, tenantFk, timestamps, tz, versionCol } from './_helpers';
import { bookings } from './booking';
import { customers } from './core';
import { paymentOrders, payments } from './finance';
import { customerMemberships, membershipRules, renewalConsents, reservationState } from './membership';

/**
 * Included membership minutes and sessions (U-5 default, pending owner confirmation): one row per booking and rule.
 * `reserved` at booking, `consumed` at session completion, `forfeited` at a confirmed no-show, `released` on cancellation or hold expiry.
 * Allowance per (membership term, rule, window) is checked under a row lock on the customer membership, so parallel bookings cannot overspend.
 */
export const includedUsage = pgTable(
  'included_usage',
  {
    id: pk(),
    venueId: uuid('venue_id').notNull(),
    customerId: uuid('customer_id').notNull(),
    membershipId: uuid('membership_id').notNull(),
    ruleId: uuid('rule_id').notNull().references(() => membershipRules.id),
    bookingId: uuid('booking_id').notNull(),
    unit: text('unit').notNull(),
    amount: integer('amount').notNull(),
    /** Gameplay minutes of the booking this allocation covers (all of them for a session). */
    coveredMinutes: integer('covered_minutes').notNull(),
    state: reservationState('state').notNull().default('reserved'),
    windowStart: tz('window_start').notNull(),
    windowEnd: tz('window_end'),
    ...timestamps(),
  },
  (t) => [
    tenantFk('included_usage_customer_fk', [t.venueId, t.customerId], [customers.venueId, customers.id]),
    tenantFk('included_usage_membership_fk', [t.venueId, t.membershipId], [customerMemberships.venueId, customerMemberships.id]),
    tenantFk('included_usage_booking_fk', [t.venueId, t.bookingId], [bookings.venueId, bookings.id]),
    uniqueIndex('included_usage_booking_rule_uq').on(t.bookingId, t.ruleId),
    index('included_usage_window_idx').on(t.membershipId, t.ruleId, t.windowStart),
    check('included_usage_amount_chk', sql`${t.amount} > 0 and ${t.coveredMinutes} > 0 and ${t.unit} in ('minutes','sessions')`),
  ],
);

export const autopayChargeState = pgEnum('autopay_charge_state', ['requested', 'charging', 'succeeded', 'failed', 'skipped']);

/**
 * One autopay renewal attempt per (source membership term, renewal period start). The unique key makes the renewal job idempotent:
 * the same period is charged at most once. Failed charges are never retried automatically (U-3 default, pending owner confirmation).
 */
export const autopayCharges = pgTable(
  'autopay_charges',
  {
    id: pk(),
    venueId: uuid('venue_id').notNull(),
    customerId: uuid('customer_id').notNull(),
    sourceMembershipId: uuid('source_membership_id').notNull(),
    newMembershipId: uuid('new_membership_id'),
    consentId: uuid('consent_id').notNull(),
    periodStart: tz('period_start').notNull(),
    amountMinor: minor('amount_minor').notNull(),
    state: autopayChargeState('state').notNull().default('requested'),
    paymentOrderId: uuid('payment_order_id'),
    paymentId: uuid('payment_id'),
    attempts: integer('attempts').notNull().default(0),
    failureReason: text('failure_reason'),
    version: versionCol(),
    ...timestamps(),
  },
  (t) => [
    tenantFk('autopay_charges_source_fk', [t.venueId, t.sourceMembershipId], [customerMemberships.venueId, customerMemberships.id]),
    tenantFk('autopay_charges_consent_fk', [t.venueId, t.consentId], [renewalConsents.venueId, renewalConsents.id]),
    tenantFk('autopay_charges_order_fk', [t.venueId, t.paymentOrderId], [paymentOrders.venueId, paymentOrders.id]),
    tenantFk('autopay_charges_payment_fk', [t.venueId, t.paymentId], [payments.venueId, payments.id]),
    uniqueIndex('autopay_charges_period_uq').on(t.sourceMembershipId, t.periodStart),
    index('autopay_charges_open_idx').on(t.state, t.updatedAt).where(sql`${t.state} in ('requested','charging')`),
    check('autopay_charges_amount_chk', sql`${t.amountMinor} > 0`),
  ],
);
