import { sql } from 'drizzle-orm';
import {
  boolean, char, check, index, integer, jsonb, pgEnum, pgTable, smallint, text, uniqueIndex, unique, uuid,
} from 'drizzle-orm/pg-core';
import { archive, minor, pk, scopeCols, tenantFk, timestamps, tz, versionCol } from './_helpers';
import { authUser } from './auth';

/** 'staff' is a LEGACY value kept only so history rows stay readable (U-12). admin_access_no_active_staff_chk forbids active staff grants. */
export const adminRole = pgEnum('admin_role', ['org_admin', 'venue_admin', 'staff']);

export const organizations = pgTable('organizations', {
  id: pk(),
  name: text('name').notNull(),
  active: boolean('active').notNull().default(true),
  version: versionCol(),
  ...timestamps(),
});

export const venues = pgTable(
  'venues',
  {
    id: pk(),
    orgId: uuid('org_id').notNull().references(() => organizations.id),
    name: text('name').notNull(),
    timezone: text('timezone').notNull(),
    currency: char('currency', { length: 3 }).notNull().default('INR'),
    active: boolean('active').notNull().default(true),
    /** Tax rate in basis points on tax-inclusive prices (U-8). NULL = no tax printed on documents. */
    taxRateBps: integer('tax_rate_bps'),
    /** GSTIN printed on documents (U-8). */
    taxRegistrationNumber: text('tax_registration_number'),
    /** Prices are tax-inclusive. Exclusive pricing is stored for later but refused by the settings API until quotes carry tax. */
    taxInclusive: boolean('tax_inclusive').notNull().default(true),
    /** GST state code (two digits) printed as place of supply. Configuration only; no CGST/SGST/IGST split is computed. */
    taxPlaceOfSupply: text('tax_place_of_supply'),
    /** HSN/SAC code printed on booking lines, and optionally a different one for membership lines. */
    taxHsnSac: text('tax_hsn_sac'),
    taxHsnSacMembership: text('tax_hsn_sac_membership'),
    /** First month (1..12) of the business year used in document numbers (U-8). 1 = calendar year. */
    invoiceYearStartMonth: integer('invoice_year_start_month').notNull().default(1),
    version: versionCol(),
    ...timestamps(),
    ...archive(),
  },
  (t) => [
    unique('venues_org_id_uq').on(t.orgId, t.id),
    index('venues_org_idx').on(t.orgId),
    check('venues_currency_chk', sql`${t.currency} ~ '^[A-Z]{3}$'`),
    check('venues_tax_rate_chk', sql`${t.taxRateBps} is null or ${t.taxRateBps} between 0 and 10000`),
    check('venues_year_start_chk', sql`${t.invoiceYearStartMonth} between 1 and 12`),
  ],
);

/** Admin-only access grants. venue_id NULL = organization-wide. */
export const adminAccess = pgTable(
  'admin_access',
  {
    id: pk(),
    userId: uuid('user_id').notNull().references(() => authUser.id),
    orgId: uuid('org_id').notNull().references(() => organizations.id),
    venueId: uuid('venue_id'),
    role: adminRole('role').notNull(),
    active: boolean('active').notNull().default(true),
    version: versionCol(),
    ...timestamps(),
  },
  (t) => [
    tenantFk('admin_access_venue_fk', [t.orgId, t.venueId], [venues.orgId, venues.id]),
    uniqueIndex('admin_access_scope_uq').on(t.userId, t.orgId, sql`coalesce(${t.venueId}, '00000000-0000-0000-0000-000000000000'::uuid)`),
    index('admin_access_user_idx').on(t.userId),
    check('admin_access_role_scope_chk', sql`(${t.role} = 'org_admin') = (${t.venueId} is null)`),
    check('admin_access_no_active_staff_chk', sql`${t.role} <> 'staff' or ${t.active} = false`),
  ],
);

export const customers = pgTable(
  'customers',
  {
    id: pk(),
    ...scopeCols(),
    displayName: text('display_name').notNull(),
    phoneNormalized: text('phone_normalized'),
    emailNormalized: text('email_normalized'),
    notes: text('notes'),
    version: versionCol(),
    ...timestamps(),
    ...archive(),
  },
  (t) => [
    unique('customers_venue_id_uq').on(t.venueId, t.id),
    tenantFk('customers_venue_fk', [t.orgId, t.venueId], [venues.orgId, venues.id]),
    index('customers_phone_idx').on(t.venueId, t.phoneNormalized),
    index('customers_email_idx').on(t.venueId, t.emailNormalized),
  ],
);

/** Append-only (trigger enforced). */
export const auditEvents = pgTable(
  'audit_events',
  {
    id: pk(),
    // NULL org_id = platform-level event (e.g. failed sign-in for an unknown identity).
    orgId: uuid('org_id').references(() => organizations.id),
    venueId: uuid('venue_id'),
    actorUserId: uuid('actor_user_id'),
    actorLabel: text('actor_label'),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id'),
    reason: text('reason'),
    beforeRedacted: jsonb('before_redacted'),
    afterRedacted: jsonb('after_redacted'),
    correlationId: text('correlation_id'),
    occurredAt: tz('occurred_at').notNull().defaultNow(),
  },
  (t) => [
    index('audit_events_tenant_time_idx').on(t.orgId, t.venueId, t.occurredAt),
    index('audit_events_entity_idx').on(t.entityType, t.entityId),
  ],
);

export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    id: pk(),
    orgId: uuid('org_id').notNull(),
    venueId: uuid('venue_id'),
    actorUserId: uuid('actor_user_id').notNull(),
    route: text('route').notNull(),
    key: text('key').notNull(),
    requestHash: text('request_hash').notNull(),
    responseStatus: smallint('response_status'),
    responseRef: jsonb('response_ref'),
    expiresAt: tz('expires_at').notNull(),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex('idempotency_scope_uq').on(t.orgId, t.actorUserId, t.route, t.key),
    index('idempotency_expiry_idx').on(t.expiresAt),
  ],
);

export const jobState = pgEnum('job_state', ['queued', 'running', 'succeeded', 'retry', 'dead']);

export const outbox = pgTable(
  'outbox',
  {
    id: pk(),
    orgId: uuid('org_id'),
    venueId: uuid('venue_id'),
    kind: text('kind').notNull(),
    dedupeKey: text('dedupe_key').notNull(),
    payload: jsonb('payload').notNull(),
    runAt: tz('run_at').notNull().defaultNow(),
    leaseUntil: tz('lease_until'),
    attempts: integer('attempts').notNull().default(0),
    state: jobState('state').notNull().default('queued'),
    lastError: text('last_error'),
    ...timestamps(),
  },
  (t) => [uniqueIndex('outbox_dedupe_uq').on(t.kind, t.dedupeKey), index('outbox_state_run_idx').on(t.state, t.runAt)],
);

export const jobRuns = pgTable(
  'job_runs',
  {
    id: pk(),
    kind: text('kind').notNull(),
    dedupeKey: text('dedupe_key').notNull(),
    payload: jsonb('payload').notNull().default(sql`'{}'::jsonb`),
    runAt: tz('run_at').notNull().defaultNow(),
    leaseUntil: tz('lease_until'),
    heartbeatAt: tz('heartbeat_at'),
    attempts: integer('attempts').notNull().default(0),
    state: jobState('state').notNull().default('queued'),
    lastError: text('last_error'),
    ...timestamps(),
  },
  (t) => [uniqueIndex('job_runs_dedupe_uq').on(t.kind, t.dedupeKey), index('job_runs_state_run_idx').on(t.state, t.runAt)],
);

export const webhookEvents = pgTable(
  'webhook_events',
  {
    id: pk(),
    provider: text('provider').notNull(),
    eventId: text('event_id').notNull(),
    signatureVerified: boolean('signature_verified').notNull(),
    payloadRedacted: jsonb('payload_redacted'),
    processingStatus: text('processing_status').notNull().default('received'),
    receivedAt: tz('received_at').notNull().defaultNow(),
    processedAt: tz('processed_at'),
  },
  (t) => [uniqueIndex('webhook_events_provider_event_uq').on(t.provider, t.eventId)],
);

export const runStatus = pgEnum('run_status', ['queued', 'running', 'succeeded', 'failed']);

export const reportRuns = pgTable(
  'report_runs',
  {
    id: pk(),
    ...scopeCols(),
    reportType: text('report_type').notNull(),
    businessDate: text('business_date').notNull(),
    revision: integer('revision').notNull().default(1),
    status: runStatus('status').notNull().default('queued'),
    objectKey: text('object_key'),
    checksum: text('checksum'),
    rowCount: integer('row_count'),
    actorUserId: uuid('actor_user_id'),
    ...timestamps(),
  },
  (t) => [
    tenantFk('report_runs_venue_fk', [t.orgId, t.venueId], [venues.orgId, venues.id]),
    uniqueIndex('report_runs_logical_uq').on(t.venueId, t.reportType, t.businessDate, t.revision),
  ],
);

export const backupRuns = pgTable(
  'backup_runs',
  {
    id: pk(),
    startedAt: tz('started_at').notNull().defaultNow(),
    finishedAt: tz('finished_at'),
    status: runStatus('status').notNull().default('queued'),
    objectKey: text('object_key'),
    checksumSha256: text('checksum_sha256'),
    sizeBytes: minor('size_bytes'),
    retentionUntil: tz('retention_until'),
    lastError: text('last_error'),
    ...timestamps(),
  },
  (t) => [index('backup_runs_started_idx').on(t.startedAt)],
);

export const exportRuns = pgTable(
  'export_runs',
  {
    id: pk(),
    ...scopeCols(),
    exportType: text('export_type').notNull(),
    format: text('format').notNull(),
    filters: jsonb('filters').notNull().default(sql`'{}'::jsonb`),
    status: runStatus('status').notNull().default('queued'),
    objectKey: text('object_key'),
    checksum: text('checksum'),
    rowCount: integer('row_count'),
    actorUserId: uuid('actor_user_id').notNull(),
    expiresAt: tz('expires_at'),
    ...timestamps(),
  },
  (t) => [
    tenantFk('export_runs_venue_fk', [t.orgId, t.venueId], [venues.orgId, venues.id]),
    check('export_runs_format_chk', sql`${t.format} in ('csv','xlsx')`),
  ],
);
