import { sql } from 'drizzle-orm';
import { boolean, char, check, index, integer, jsonb, pgEnum, pgTable, text, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { minor, pk, scopeCols, tenantFk, timestamps, tz, versionCol } from './_helpers';
import { authUser } from './auth';
import { accessories, games, maintenance, stations } from './catalog';
import { customers, venues } from './core';
import { policyVersions } from './policy';

export const bookingState = pgEnum('booking_state', [
  'pending_payment', 'confirmed', 'live', 'completed', 'cancelled', 'no_show', 'expired', 'released_attention',
]);
export const sessionState = pgEnum('session_state', ['live', 'completed']);
export const attentionKind = pgEnum('attention_kind', [
  'missed_checkin', 'late_arrival', 'overrun', 'payment_mismatch', 'outstanding_dues', 'job_dead', 'other', 'payment_confirmation', 'payment_for_released_booking', 'membership_upi_unconfirmed', 'membership_expiring',
]);
export const attentionState = pgEnum('attention_state', ['open', 'resolved']);

/** Immutable once inserted (trigger enforced). */
export const quotes = pgTable(
  'quotes',
  {
    id: pk(),
    ...scopeCols(),
    customerId: uuid('customer_id').notNull(),
    stationId: uuid('station_id').notNull(),
    gameId: uuid('game_id'),
    accessoryId: uuid('accessory_id'),
    /** Set when a bundle was booked; stationId is then the bundle's anchor (first) station. */
    bundleId: uuid('bundle_id'),
    /** All accessories of the booking (accessoryId is the first). */
    accessoryIds: jsonb('accessory_ids').notNull().default(sql`'[]'::jsonb`),
    players: integer('players').notNull(),
    startAt: tz('start_at').notNull(),
    durationMinutes: integer('duration_minutes').notNull(),
    currency: char('currency', { length: 3 }).notNull(),
    totalMinor: minor('total_minor').notNull(),
    resourceSnapshot: jsonb('resource_snapshot').notNull(),
    policyVersions: jsonb('policy_versions').notNull(),
    evaluationTrace: jsonb('evaluation_trace'),
    expiresAt: tz('expires_at').notNull(),
    createdBy: uuid('created_by').references(() => authUser.id),
    createdAt: tz('created_at').notNull().defaultNow(),
  },
  (t) => [
    unique('quotes_venue_id_uq').on(t.venueId, t.id),
    tenantFk('quotes_venue_fk', [t.orgId, t.venueId], [venues.orgId, venues.id]),
    tenantFk('quotes_customer_fk', [t.venueId, t.customerId], [customers.venueId, customers.id]),
    tenantFk('quotes_station_fk', [t.venueId, t.stationId], [stations.venueId, stations.id]),
    check('quotes_total_chk', sql`${t.totalMinor} >= 0`),
    check('quotes_duration_chk', sql`${t.durationMinutes} > 0 and ${t.players} > 0`),
  ],
);

export const quoteLines = pgTable(
  'quote_lines',
  {
    id: pk(),
    venueId: uuid('venue_id').notNull(),
    quoteId: uuid('quote_id').notNull(),
    lineNo: integer('line_no').notNull(),
    kind: text('kind').notNull(),
    targetSnapshot: jsonb('target_snapshot').notNull(),
    paidMinutes: integer('paid_minutes').notNull().default(0),
    rewardMinutes: integer('reward_minutes').notNull().default(0),
    amountMinor: minor('amount_minor').notNull(),
    discountMinor: minor('discount_minor').notNull().default(0),
    provenance: jsonb('provenance'),
  },
  (t) => [
    tenantFk('quote_lines_quote_fk', [t.venueId, t.quoteId], [quotes.venueId, quotes.id]),
    uniqueIndex('quote_lines_no_uq').on(t.quoteId, t.lineNo),
    check('quote_lines_nonneg_chk', sql`${t.amountMinor} >= 0 and ${t.discountMinor} >= 0 and ${t.paidMinutes} >= 0 and ${t.rewardMinutes} >= 0`),
  ],
);

/**
 * A checkout hold: while a customer is on the review (checkout) screen their quote keeps its station and slot reserved until `expiresAt`
 * (the hold policy, default 7 minutes). A quote on its own only prices and holds nothing. At most one unreleased hold per customer per venue
 * (a new hold replaces the previous one); a booking made from the quote consumes it.
 */
export const checkoutHolds = pgTable(
  'checkout_holds',
  {
    id: pk(),
    ...scopeCols(),
    quoteId: uuid('quote_id').notNull(),
    customerId: uuid('customer_id').notNull(),
    expiresAt: tz('expires_at').notNull(),
    releasedAt: tz('released_at'),
    createdAt: tz('created_at').notNull().defaultNow(),
  },
  (t) => [
    tenantFk('checkout_holds_venue_fk', [t.orgId, t.venueId], [venues.orgId, venues.id]),
    tenantFk('checkout_holds_quote_fk', [t.venueId, t.quoteId], [quotes.venueId, quotes.id]),
    tenantFk('checkout_holds_customer_fk', [t.venueId, t.customerId], [customers.venueId, customers.id]),
    uniqueIndex('checkout_holds_one_active_uq').on(t.venueId, t.customerId).where(sql`${t.releasedAt} is null`),
    index('checkout_holds_quote_idx').on(t.quoteId),
  ],
);

export const bookings = pgTable(
  'bookings',
  {
    id: pk(),
    ...scopeCols(),
    reference: text('reference').notNull(),
    customerId: uuid('customer_id').notNull(),
    stationId: uuid('station_id').notNull(),
    gameId: uuid('game_id'),
    accessoryId: uuid('accessory_id'),
    bundleId: uuid('bundle_id'),
    accessoryIds: jsonb('accessory_ids').notNull().default(sql`'[]'::jsonb`),
    players: integer('players').notNull(),
    originalStartAt: tz('original_start_at').notNull(),
    originalEndAt: tz('original_end_at').notNull(),
    scheduledStartAt: tz('scheduled_start_at').notNull(),
    scheduledEndAt: tz('scheduled_end_at').notNull(),
    reservedMinutes: integer('reserved_minutes').notNull(),
    state: bookingState('state').notNull(),
    quoteId: uuid('quote_id').notNull(),
    policyVersionId: uuid('policy_version_id'),
    shiftCount: integer('shift_count').notNull().default(0),
    walkIn: boolean('walk_in').notNull().default(false),
    /** Six digit code the customer shows at the desk; set only for bookings made in the customer app. Staff must enter it to check in. */
    checkinCode: text('checkin_code'),
    checkinAttempts: integer('checkin_attempts').notNull().default(0),
    createdBy: uuid('created_by').references(() => authUser.id),
    version: versionCol(),
    ...timestamps(),
  },
  (t) => [
    unique('bookings_venue_id_uq').on(t.venueId, t.id),
    tenantFk('bookings_venue_fk', [t.orgId, t.venueId], [venues.orgId, venues.id]),
    tenantFk('bookings_customer_fk', [t.venueId, t.customerId], [customers.venueId, customers.id]),
    tenantFk('bookings_station_fk', [t.venueId, t.stationId], [stations.venueId, stations.id]),
    tenantFk('bookings_game_fk', [t.venueId, t.gameId], [games.venueId, games.id]),
    tenantFk('bookings_accessory_fk', [t.venueId, t.accessoryId], [accessories.venueId, accessories.id]),
    tenantFk('bookings_quote_fk', [t.venueId, t.quoteId], [quotes.venueId, quotes.id]),
    tenantFk('bookings_policy_fk', [t.venueId, t.policyVersionId], [policyVersions.venueId, policyVersions.id]),
    uniqueIndex('bookings_reference_uq').on(t.venueId, t.reference),
    uniqueIndex('bookings_quote_uq').on(t.quoteId),
    index('bookings_venue_start_state_idx').on(t.venueId, t.scheduledStartAt, t.state),
    index('bookings_customer_idx').on(t.venueId, t.customerId),
    index('bookings_station_idx').on(t.venueId, t.stationId, t.scheduledStartAt),
    check('bookings_interval_chk', sql`${t.scheduledEndAt} > ${t.scheduledStartAt} and ${t.originalEndAt} > ${t.originalStartAt}`),
    check('bookings_shift_count_chk', sql`${t.shiftCount} between 0 and 1`),
    check('bookings_players_chk', sql`${t.players} > 0 and ${t.reservedMinutes} > 0`),
  ],
);

/**
 * One row per (booking|maintenance, station) interval. A gist exclusion constraint added in the
 * custom constraints migration forbids overlapping [start,end) for the same station while active.
 */
export const stationAllocations = pgTable(
  'station_allocations',
  {
    id: pk(),
    venueId: uuid('venue_id').notNull(),
    bookingId: uuid('booking_id'),
    maintenanceId: uuid('maintenance_id'),
    stationId: uuid('station_id').notNull(),
    startAt: tz('start_at').notNull(),
    endAt: tz('end_at').notNull(),
    active: boolean('active').notNull().default(true),
    releasedAt: tz('released_at'),
    ...timestamps(),
  },
  (t) => [
    tenantFk('station_alloc_booking_fk', [t.venueId, t.bookingId], [bookings.venueId, bookings.id]),
    tenantFk('station_alloc_maint_fk', [t.venueId, t.maintenanceId], [maintenance.venueId, maintenance.id]),
    tenantFk('station_alloc_station_fk', [t.venueId, t.stationId], [stations.venueId, stations.id]),
    check('station_alloc_interval_chk', sql`${t.endAt} > ${t.startAt}`),
    check('station_alloc_one_owner_chk', sql`(${t.bookingId} is not null)::int + (${t.maintenanceId} is not null)::int = 1`),
    index('station_alloc_active_idx').on(t.stationId, t.startAt, t.endAt).where(sql`${t.active}`),
    uniqueIndex('station_alloc_booking_station_active_uq').on(t.bookingId, t.stationId).where(sql`${t.active} and ${t.bookingId} is not null`),
  ],
);

export const accessoryAllocations = pgTable(
  'accessory_allocations',
  {
    id: pk(),
    venueId: uuid('venue_id').notNull(),
    bookingId: uuid('booking_id'),
    maintenanceId: uuid('maintenance_id'),
    accessoryId: uuid('accessory_id').notNull(),
    startAt: tz('start_at').notNull(),
    endAt: tz('end_at').notNull(),
    qty: integer('qty').notNull().default(1),
    active: boolean('active').notNull().default(true),
    releasedAt: tz('released_at'),
    ...timestamps(),
  },
  (t) => [
    tenantFk('acc_alloc_booking_fk', [t.venueId, t.bookingId], [bookings.venueId, bookings.id]),
    tenantFk('acc_alloc_maint_fk', [t.venueId, t.maintenanceId], [maintenance.venueId, maintenance.id]),
    tenantFk('acc_alloc_acc_fk', [t.venueId, t.accessoryId], [accessories.venueId, accessories.id]),
    check('acc_alloc_interval_chk', sql`${t.endAt} > ${t.startAt}`),
    check('acc_alloc_qty_chk', sql`${t.qty} > 0`),
    check('acc_alloc_one_owner_chk', sql`(${t.bookingId} is not null)::int + (${t.maintenanceId} is not null)::int = 1`),
    check('acc_alloc_booking_qty_chk', sql`${t.bookingId} is null or ${t.qty} = 1`),
    index('acc_alloc_active_idx').on(t.accessoryId, t.startAt, t.endAt).where(sql`${t.active}`),
  ],
);

export const bookingShifts = pgTable(
  'booking_shifts',
  {
    id: pk(),
    venueId: uuid('venue_id').notNull(),
    bookingId: uuid('booking_id').notNull(),
    oldStartAt: tz('old_start_at').notNull(),
    oldEndAt: tz('old_end_at').notNull(),
    newStartAt: tz('new_start_at').notNull(),
    newEndAt: tz('new_end_at').notNull(),
    actorUserId: uuid('actor_user_id').notNull().references(() => authUser.id),
    reason: text('reason').notNull(),
    createdAt: tz('created_at').notNull().defaultNow(),
  },
  (t) => [
    tenantFk('booking_shifts_booking_fk', [t.venueId, t.bookingId], [bookings.venueId, bookings.id]),
    uniqueIndex('booking_shifts_one_success_uq').on(t.bookingId),
    check('booking_shifts_later_chk', sql`${t.newStartAt} > ${t.oldStartAt} and (${t.newEndAt} - ${t.newStartAt}) = (${t.oldEndAt} - ${t.oldStartAt})`),
  ],
);

export const bookingAdjustments = pgTable(
  'booking_adjustments',
  {
    id: pk(),
    venueId: uuid('venue_id').notNull(),
    bookingId: uuid('booking_id').notNull(),
    kind: text('kind').notNull().default('late_arrival_full_duration'),
    oldStartAt: tz('old_start_at').notNull(),
    oldEndAt: tz('old_end_at').notNull(),
    newStartAt: tz('new_start_at').notNull(),
    newEndAt: tz('new_end_at').notNull(),
    actorUserId: uuid('actor_user_id').notNull().references(() => authUser.id),
    reason: text('reason').notNull(),
    createdAt: tz('created_at').notNull().defaultNow(),
  },
  (t) => [
    tenantFk('booking_adjustments_booking_fk', [t.venueId, t.bookingId], [bookings.venueId, bookings.id]),
    index('booking_adjustments_booking_idx').on(t.bookingId),
  ],
);

export const sessions = pgTable(
  'sessions',
  {
    id: pk(),
    venueId: uuid('venue_id').notNull(),
    bookingId: uuid('booking_id').notNull(),
    actualArrivalAt: tz('actual_arrival_at'),
    actualStartAt: tz('actual_start_at'),
    actualEndAt: tz('actual_end_at'),
    state: sessionState('state').notNull().default('live'),
    completionKey: text('completion_key'),
    /** Minutes the session started before its booked start (the booking moved to start now); null for on-time and late starts. */
    earlyStartMinutes: integer('early_start_minutes'),
    version: versionCol(),
    ...timestamps(),
  },
  (t) => [
    unique('sessions_venue_id_uq').on(t.venueId, t.id),
    tenantFk('sessions_booking_fk', [t.venueId, t.bookingId], [bookings.venueId, bookings.id]),
    uniqueIndex('sessions_booking_uq').on(t.bookingId),
    check('sessions_end_chk', sql`${t.actualEndAt} is null or ${t.actualStartAt} is null or ${t.actualEndAt} >= ${t.actualStartAt}`),
  ],
);

export const attentionCases = pgTable(
  'attention_cases',
  {
    id: pk(),
    venueId: uuid('venue_id').notNull(),
    bookingId: uuid('booking_id'),
    sessionId: uuid('session_id'),
    paymentId: uuid('payment_id'),
    /** Membership the case is about when no booking, session or payment exists (an uncharged autopay renewal). */
    membershipId: uuid('membership_id'),
    kind: attentionKind('kind').notNull(),
    state: attentionState('state').notNull().default('open'),
    dedupeKey: text('dedupe_key').notNull(),
    reason: text('reason'),
    resolution: text('resolution'),
    resolvedBy: uuid('resolved_by').references(() => authUser.id),
    resolvedAt: tz('resolved_at'),
    version: versionCol(),
    ...timestamps(),
  },
  (t) => [
    tenantFk('attention_booking_fk', [t.venueId, t.bookingId], [bookings.venueId, bookings.id]),
    tenantFk('attention_session_fk', [t.venueId, t.sessionId], [sessions.venueId, sessions.id]),
    uniqueIndex('attention_open_dedupe_uq').on(t.venueId, t.dedupeKey).where(sql`${t.state} = 'open'`),
    index('attention_state_idx').on(t.venueId, t.state, t.kind),
    check('attention_target_chk', sql`${t.bookingId} is not null or ${t.sessionId} is not null or ${t.paymentId} is not null or ${t.membershipId} is not null`),
  ],
);

/** Server-side record of a cancellation preview; cancel must reference an unexpired preview made against the current booking version. */
export const cancellationPreviews = pgTable(
  'cancellation_previews',
  {
    id: pk(),
    venueId: uuid('venue_id').notNull(),
    bookingId: uuid('booking_id').notNull(),
    bookingVersion: integer('booking_version').notNull(),
    capturedMinor: minor('captured_minor').notNull(),
    feeMinor: minor('fee_minor').notNull(),
    refundMinor: minor('refund_minor').notNull(),
    policyVersionId: uuid('policy_version_id'),
    reason: text('reason'),
    expiresAt: tz('expires_at').notNull(),
    createdBy: uuid('created_by').references(() => authUser.id),
    createdAt: tz('created_at').notNull().defaultNow(),
  },
  (t) => [
    tenantFk('cancellation_previews_booking_fk', [t.venueId, t.bookingId], [bookings.venueId, bookings.id]),
    index('cancellation_previews_booking_idx').on(t.bookingId),
    check('cancellation_previews_amounts_chk', sql`${t.capturedMinor} >= 0 and ${t.feeMinor} >= 0 and ${t.refundMinor} >= 0 and ${t.feeMinor} <= ${t.capturedMinor}`),
  ],
);
