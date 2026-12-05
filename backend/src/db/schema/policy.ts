import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, jsonb, pgEnum, pgTable, smallint, text, time, unique, uniqueIndex, uuid, date } from 'drizzle-orm/pg-core';
import { minor, pk, scopeCols, tenantFk, tz } from './_helpers';
import { authUser } from './auth';
import { venues } from './core';

export const policyKind = pgEnum('policy_kind', [
  'venue_config', 'booking_rules', 'showup', 'cancellation', 'shift', 'hold', 'schedule', 'pricing', 'loyalty_defaults',
]);

/** Immutable once inserted (trigger enforced). */
export const policyVersions = pgTable(
  'policy_versions',
  {
    id: pk(),
    ...scopeCols(),
    kind: policyKind('kind').notNull(),
    versionNo: integer('version_no').notNull(),
    effectiveAt: tz('effective_at').notNull(),
    payload: jsonb('payload').notNull(),
    actorUserId: uuid('actor_user_id').references(() => authUser.id),
    createdAt: tz('created_at').notNull().defaultNow(),
  },
  (t) => [
    unique('policy_versions_venue_id_uq').on(t.venueId, t.id),
    tenantFk('policy_versions_venue_fk', [t.orgId, t.venueId], [venues.orgId, venues.id]),
    uniqueIndex('policy_versions_kind_no_uq').on(t.venueId, t.kind, t.versionNo),
    index('policy_versions_effective_idx').on(t.venueId, t.kind, t.effectiveAt),
    check('policy_versions_no_chk', sql`${t.versionNo} > 0`),
  ],
);

export const weeklyHours = pgTable(
  'weekly_hours',
  {
    id: pk(),
    venueId: uuid('venue_id').notNull(),
    policyVersionId: uuid('policy_version_id').notNull(),
    weekday: smallint('weekday').notNull(),
    opensLocal: time('opens_local').notNull(),
    closesLocal: time('closes_local').notNull(),
    overnight: boolean('overnight').notNull().default(false),
  },
  (t) => [
    tenantFk('weekly_hours_pv_fk', [t.venueId, t.policyVersionId], [policyVersions.venueId, policyVersions.id]),
    check('weekly_hours_weekday_chk', sql`${t.weekday} between 0 and 6`),
    check('weekly_hours_order_chk', sql`${t.overnight} or ${t.closesLocal} > ${t.opensLocal}`),
    index('weekly_hours_pv_idx').on(t.policyVersionId, t.weekday),
  ],
);

export const scheduleExceptions = pgTable(
  'schedule_exceptions',
  {
    id: pk(),
    venueId: uuid('venue_id').notNull(),
    policyVersionId: uuid('policy_version_id').notNull(),
    startDate: date('start_date').notNull(),
    endDate: date('end_date').notNull(),
    closed: boolean('closed').notNull().default(true),
    opensLocal: time('opens_local'),
    closesLocal: time('closes_local'),
    label: text('label'),
  },
  (t) => [
    tenantFk('schedule_exceptions_pv_fk', [t.venueId, t.policyVersionId], [policyVersions.venueId, policyVersions.id]),
    check('schedule_exceptions_range_chk', sql`${t.endDate} >= ${t.startDate}`),
    check('schedule_exceptions_hours_chk', sql`${t.closed} or (${t.opensLocal} is not null and ${t.closesLocal} is not null)`),
    index('schedule_exceptions_range_idx').on(t.venueId, t.startDate, t.endDate),
  ],
);

export const tariffTarget = pgEnum('tariff_target', ['station', 'station_type', 'game', 'accessory']);

export const tariffVersions = pgTable(
  'tariff_versions',
  {
    id: pk(),
    ...scopeCols(),
    versionNo: integer('version_no').notNull(),
    effectiveAt: tz('effective_at').notNull(),
    actorUserId: uuid('actor_user_id').references(() => authUser.id),
    createdAt: tz('created_at').notNull().defaultNow(),
  },
  (t) => [
    unique('tariff_versions_venue_id_uq').on(t.venueId, t.id),
    tenantFk('tariff_versions_venue_fk', [t.orgId, t.venueId], [venues.orgId, venues.id]),
    uniqueIndex('tariff_versions_no_uq').on(t.venueId, t.versionNo),
  ],
);

export const tariffLines = pgTable(
  'tariff_lines',
  {
    id: pk(),
    venueId: uuid('venue_id').notNull(),
    tariffVersionId: uuid('tariff_version_id').notNull(),
    targetKind: tariffTarget('target_kind').notNull(),
    targetId: uuid('target_id').notNull(),
    playerCount: integer('player_count'),
    durationMinutes: integer('duration_minutes').notNull(),
    amountMinor: minor('amount_minor').notNull(),
    mode: text('mode').notNull().default('base'),
  },
  (t) => [
    tenantFk('tariff_lines_tv_fk', [t.venueId, t.tariffVersionId], [tariffVersions.venueId, tariffVersions.id]),
    check('tariff_lines_duration_chk', sql`${t.durationMinutes} > 0`),
    check('tariff_lines_amount_chk', sql`${t.amountMinor} >= 0`),
    check('tariff_lines_players_chk', sql`${t.playerCount} is null or ${t.playerCount} > 0`),
    check('tariff_lines_mode_chk', sql`${t.mode} in ('base','addon','own')`),
    uniqueIndex('tariff_lines_key_uq').on(
      t.tariffVersionId, t.targetKind, t.targetId, t.mode, sql`coalesce(${t.playerCount}, 0)`, t.durationMinutes,
    ),
  ],
);
