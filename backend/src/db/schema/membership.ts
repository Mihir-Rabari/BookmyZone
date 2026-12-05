import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, jsonb, pgEnum, pgTable, text, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { archive, minor, pk, scopeCols, tenantFk, timestamps, tz, versionCol } from './_helpers';
import { authUser } from './auth';
import { bookings } from './booking';
import { customers, venues } from './core';

export const membershipState = pgEnum('membership_state', ['upcoming', 'active', 'expired', 'cancelled', 'pending_payment']);
export const reservationState = pgEnum('reservation_state', ['reserved', 'consumed', 'forfeited', 'released']);
export const ledgerKind = pgEnum('ledger_kind', ['earn', 'reserve', 'release', 'consume', 'forfeit', 'expire', 'adjust']);

export const membershipPlans = pgTable(
  'membership_plans',
  {
    id: pk(),
    ...scopeCols(),
    name: text('name').notNull(),
    isDefault: boolean('is_default').notNull().default(false),
    active: boolean('active').notNull().default(true),
    version: versionCol(),
    ...timestamps(),
    ...archive(),
  },
  (t) => [
    unique('membership_plans_venue_id_uq').on(t.venueId, t.id),
    tenantFk('membership_plans_venue_fk', [t.orgId, t.venueId], [venues.orgId, venues.id]),
    uniqueIndex('membership_plans_default_uq').on(t.venueId).where(sql`${t.isDefault} and ${t.deletedAt} is null`),
    uniqueIndex('membership_plans_name_uq').on(t.venueId, t.name).where(sql`${t.deletedAt} is null`),
  ],
);

/** Immutable versions (trigger enforced). */
export const membershipVersions = pgTable(
  'membership_versions',
  {
    id: pk(),
    venueId: uuid('venue_id').notNull(),
    planId: uuid('plan_id').notNull(),
    versionNo: integer('version_no').notNull(),
    priceMinor: minor('price_minor').notNull().default(0),
    validityDays: integer('validity_days'),
    stackable: boolean('stackable').notNull().default(false),
    priority: integer('priority').notNull().default(100),
    /** Round 3: false = the plan version cannot be renewed (manually or by autopay). */
    renewable: boolean('renewable').notNull().default(true),
    effectiveAt: tz('effective_at').notNull(),
    createdBy: uuid('created_by').references(() => authUser.id),
    createdAt: tz('created_at').notNull().defaultNow(),
  },
  (t) => [
    unique('membership_versions_venue_id_uq').on(t.venueId, t.id),
    tenantFk('membership_versions_plan_fk', [t.venueId, t.planId], [membershipPlans.venueId, membershipPlans.id]),
    uniqueIndex('membership_versions_no_uq').on(t.planId, t.versionNo),
    check('membership_versions_price_chk', sql`${t.priceMinor} >= 0 and (${t.validityDays} is null or ${t.validityDays} > 0)`),
  ],
);

export const membershipRules = pgTable(
  'membership_rules',
  {
    id: pk(),
    venueId: uuid('venue_id').notNull(),
    versionId: uuid('version_id').notNull(),
    /** Round 3: optional human label of the rule. */
    name: text('name'),
    ruleKind: text('rule_kind').notNull(),
    priority: integer('priority').notNull().default(100),
    predicate: jsonb('predicate').notNull(),
    effect: jsonb('effect').notNull(),
    enabled: boolean('enabled').notNull().default(true),
  },
  (t) => [
    tenantFk('membership_rules_version_fk', [t.venueId, t.versionId], [membershipVersions.venueId, membershipVersions.id]),
    check('membership_rules_kind_chk', sql`${t.ruleKind} in ('access','discount','special_tariff','included','earn')`),
    index('membership_rules_version_idx').on(t.versionId),
  ],
);

export const renewalConsents = pgTable(
  'renewal_consents',
  {
    id: pk(),
    venueId: uuid('venue_id').notNull(),
    customerId: uuid('customer_id').notNull(),
    providerMandateId: text('provider_mandate_id').notNull().unique(),
    scope: text('scope').notNull(),
    consentAt: tz('consent_at').notNull(),
    revokedAt: tz('revoked_at'),
    evidenceRef: text('evidence_ref').notNull(),
    /** U-3: the plan version and price the customer consented to; a renewal at a higher price needs a fresh consent. Null on legacy rows. */
    planVersionId: uuid('plan_version_id'),
    consentedPriceMinor: minor('consented_price_minor'),
    ...timestamps(),
  },
  (t) => [
    unique('renewal_consents_venue_id_uq').on(t.venueId, t.id),
    tenantFk('renewal_consents_customer_fk', [t.venueId, t.customerId], [customers.venueId, customers.id]),
  ],
);

export const customerMemberships = pgTable(
  'customer_memberships',
  {
    id: pk(),
    venueId: uuid('venue_id').notNull(),
    customerId: uuid('customer_id').notNull(),
    versionId: uuid('version_id').notNull(),
    isDefaultPlan: boolean('is_default_plan').notNull().default(false),
    startsAt: tz('starts_at').notNull(),
    endsAt: tz('ends_at'),
    state: membershipState('state').notNull(),
    renewalConsentId: uuid('renewal_consent_id'),
    version: versionCol(),
    ...timestamps(),
  },
  (t) => [
    unique('customer_memberships_venue_id_uq').on(t.venueId, t.id),
    tenantFk('customer_memberships_customer_fk', [t.venueId, t.customerId], [customers.venueId, customers.id]),
    tenantFk('customer_memberships_version_fk', [t.venueId, t.versionId], [membershipVersions.venueId, membershipVersions.id]),
    tenantFk('customer_memberships_consent_fk', [t.venueId, t.renewalConsentId], [renewalConsents.venueId, renewalConsents.id]),
    uniqueIndex('customer_memberships_default_uq').on(t.customerId).where(sql`${t.isDefaultPlan}`),
    index('customer_memberships_customer_end_idx').on(t.customerId, t.endsAt),
    check('customer_memberships_end_chk', sql`${t.endsAt} is null or ${t.endsAt} > ${t.startsAt}`),
    check('customer_memberships_default_end_chk', sql`not ${t.isDefaultPlan} or ${t.endsAt} is null`),
  ],
);

export const loyaltyPrograms = pgTable(
  'loyalty_programs',
  {
    id: pk(),
    ...scopeCols(),
    name: text('name').notNull(),
    active: boolean('active').notNull().default(true),
    version: versionCol(),
    ...timestamps(),
    ...archive(),
  },
  (t) => [
    unique('loyalty_programs_venue_id_uq').on(t.venueId, t.id),
    tenantFk('loyalty_programs_venue_fk', [t.orgId, t.venueId], [venues.orgId, venues.id]),
    uniqueIndex('loyalty_programs_name_uq').on(t.venueId, t.name).where(sql`${t.deletedAt} is null`),
  ],
);

export const loyaltyVersions = pgTable(
  'loyalty_versions',
  {
    id: pk(),
    venueId: uuid('venue_id').notNull(),
    programId: uuid('program_id').notNull(),
    versionNo: integer('version_no').notNull(),
    thresholdMinutes: integer('threshold_minutes').notNull(),
    rewardMinutes: integer('reward_minutes').notNull(),
    periodDays: integer('period_days').notNull(),
    expiryDays: integer('expiry_days').notNull(),
    repeatable: boolean('repeatable').notNull().default(false),
    predicate: jsonb('predicate').notNull(),
    coverage: jsonb('coverage').notNull(),
    effectiveAt: tz('effective_at').notNull(),
    createdAt: tz('created_at').notNull().defaultNow(),
  },
  (t) => [
    unique('loyalty_versions_venue_id_uq').on(t.venueId, t.id),
    tenantFk('loyalty_versions_program_fk', [t.venueId, t.programId], [loyaltyPrograms.venueId, loyaltyPrograms.id]),
    uniqueIndex('loyalty_versions_no_uq').on(t.programId, t.versionNo),
    check('loyalty_versions_positive_chk', sql`${t.thresholdMinutes} > 0 and ${t.rewardMinutes} > 0 and ${t.periodDays} > 0 and ${t.expiryDays} > 0`),
  ],
);

export const benefitProgress = pgTable(
  'benefit_progress',
  {
    id: pk(),
    venueId: uuid('venue_id').notNull(),
    customerId: uuid('customer_id').notNull(),
    loyaltyVersionId: uuid('loyalty_version_id'),
    membershipRuleId: uuid('membership_rule_id'),
    windowStart: tz('window_start').notNull(),
    windowEnd: tz('window_end').notNull(),
    paidMinutes: integer('paid_minutes').notNull().default(0),
    ...timestamps(),
  },
  (t) => [
    tenantFk('benefit_progress_customer_fk', [t.venueId, t.customerId], [customers.venueId, customers.id]),
    tenantFk('benefit_progress_lv_fk', [t.venueId, t.loyaltyVersionId], [loyaltyVersions.venueId, loyaltyVersions.id]),
    check('benefit_progress_one_source_chk', sql`(${t.loyaltyVersionId} is not null)::int + (${t.membershipRuleId} is not null)::int = 1`),
    check('benefit_progress_window_chk', sql`${t.windowEnd} > ${t.windowStart} and ${t.paidMinutes} >= 0`),
    uniqueIndex('benefit_progress_window_uq').on(
      t.customerId, sql`coalesce(${t.loyaltyVersionId}, ${t.membershipRuleId})`, t.windowStart,
    ),
  ],
);

export const rewardGrants = pgTable(
  'reward_grants',
  {
    id: pk(),
    venueId: uuid('venue_id').notNull(),
    customerId: uuid('customer_id').notNull(),
    loyaltyVersionId: uuid('loyalty_version_id'),
    membershipRuleId: uuid('membership_rule_id'),
    /** Set for grants earned in a loyalty pool; usable only on bookings of that pool. */
    loyaltyPoolId: uuid('loyalty_pool_id'),
    earnedMinutes: integer('earned_minutes').notNull(),
    expiresAt: tz('expires_at').notNull(),
    sourceEventKey: text('source_event_key').notNull(),
    createdAt: tz('created_at').notNull().defaultNow(),
  },
  (t) => [
    unique('reward_grants_venue_id_uq').on(t.venueId, t.id),
    tenantFk('reward_grants_customer_fk', [t.venueId, t.customerId], [customers.venueId, customers.id]),
    tenantFk('reward_grants_lv_fk', [t.venueId, t.loyaltyVersionId], [loyaltyVersions.venueId, loyaltyVersions.id]),
    uniqueIndex('reward_grants_source_uq').on(t.venueId, t.sourceEventKey),
    index('reward_grants_customer_idx').on(t.customerId, t.expiresAt),
    check('reward_grants_minutes_chk', sql`${t.earnedMinutes} > 0`),
  ],
);

export const rewardReservations = pgTable(
  'reward_reservations',
  {
    id: pk(),
    venueId: uuid('venue_id').notNull(),
    bookingId: uuid('booking_id').notNull(),
    grantId: uuid('grant_id').notNull(),
    minutes: integer('minutes').notNull(),
    state: reservationState('state').notNull().default('reserved'),
    ...timestamps(),
  },
  (t) => [
    tenantFk('reward_reservations_booking_fk', [t.venueId, t.bookingId], [bookings.venueId, bookings.id]),
    tenantFk('reward_reservations_grant_fk', [t.venueId, t.grantId], [rewardGrants.venueId, rewardGrants.id]),
    uniqueIndex('reward_reservations_pair_uq').on(t.bookingId, t.grantId),
    check('reward_reservations_minutes_chk', sql`${t.minutes} > 0`),
  ],
);

/** Append-only (trigger enforced). Signed minutes delta. */
export const benefitLedger = pgTable(
  'benefit_ledger',
  {
    id: pk(),
    venueId: uuid('venue_id').notNull(),
    customerId: uuid('customer_id').notNull(),
    grantId: uuid('grant_id'),
    loyaltyVersionId: uuid('loyalty_version_id'),
    bookingId: uuid('booking_id'),
    kind: ledgerKind('kind').notNull(),
    minutesDelta: integer('minutes_delta').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    reason: text('reason'),
    createdAt: tz('created_at').notNull().defaultNow(),
  },
  (t) => [
    tenantFk('benefit_ledger_customer_fk', [t.venueId, t.customerId], [customers.venueId, customers.id]),
    tenantFk('benefit_ledger_grant_fk', [t.venueId, t.grantId], [rewardGrants.venueId, rewardGrants.id]),
    tenantFk('benefit_ledger_booking_fk', [t.venueId, t.bookingId], [bookings.venueId, bookings.id]),
    uniqueIndex('benefit_ledger_idem_uq').on(t.venueId, t.idempotencyKey),
    index('benefit_ledger_customer_idx').on(t.customerId, t.createdAt),
  ],
);
