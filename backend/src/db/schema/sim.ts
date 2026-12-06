import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, jsonb, pgTable, text, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { archive, minor, pk, scopeCols, tenantFk, timestamps, versionCol } from './_helpers';
import { stations } from './catalog';
import { customers, venues } from './core';

/** A fixed set of stations reserved together (simulator "bundle"). Own hourly price and optional 30-minute price (null = half hour not bookable). */
export const bundles = pgTable(
  'bundles',
  {
    id: pk(),
    ...scopeCols(),
    name: text('name').notNull(),
    playerCount: integer('player_count').notNull(),
    ratePerHourMinor: minor('rate_per_hour_minor').notNull(),
    halfHourPriceMinor: minor('half_hour_price_minor'),
    allowAccessory: boolean('allow_accessory').notNull().default(false),
    active: boolean('active').notNull().default(true),
    version: versionCol(),
    ...timestamps(),
    ...archive(),
  },
  (t) => [
    unique('bundles_venue_id_uq').on(t.venueId, t.id),
    tenantFk('bundles_venue_fk', [t.orgId, t.venueId], [venues.orgId, venues.id]),
    uniqueIndex('bundles_name_uq').on(t.venueId, t.name).where(sql`${t.deletedAt} is null`),
    check('bundles_amounts_chk', sql`${t.playerCount} > 0 and ${t.ratePerHourMinor} >= 0 and (${t.halfHourPriceMinor} is null or ${t.halfHourPriceMinor} >= 0)`),
  ],
);

export const bundleStations = pgTable(
  'bundle_stations',
  {
    id: pk(),
    venueId: uuid('venue_id').notNull(),
    bundleId: uuid('bundle_id').notNull(),
    stationId: uuid('station_id').notNull(),
  },
  (t) => [
    tenantFk('bundle_stations_bundle_fk', [t.venueId, t.bundleId], [bundles.venueId, bundles.id]),
    tenantFk('bundle_stations_station_fk', [t.venueId, t.stationId], [stations.venueId, stations.id]),
    uniqueIndex('bundle_stations_pair_uq').on(t.bundleId, t.stationId),
  ],
);

/** Separate loyalty pool (e.g. normal and GTA 6). Hours count only inside the pool; free hours are only usable inside it. */
export const loyaltyPools = pgTable(
  'loyalty_pools',
  {
    id: pk(),
    ...scopeCols(),
    name: text('name').notNull(),
    thresholdMinutes: integer('threshold_minutes').notNull(),
    rewardMinutes: integer('reward_minutes').notNull(),
    /** Max rewards issued per customer per calendar month (venue time zone). null = unlimited. */
    repeatsPerMonth: integer('repeats_per_month'),
    expiryDays: integer('expiry_days').notNull().default(90),
    excludedStationTypeIds: jsonb('excluded_station_type_ids').notNull().default(sql`'[]'::jsonb`),
    excludedAccessoryIds: jsonb('excluded_accessory_ids').notNull().default(sql`'[]'::jsonb`),
    /** Include lists: empty = no restriction. Games and station types are matched by id; see loyalty/pool-scope.ts. */
    includedStationTypeIds: jsonb('included_station_type_ids').notNull().default(sql`'[]'::jsonb`),
    includedGameIds: jsonb('included_game_ids').notNull().default(sql`'[]'::jsonb`),
    excludedGameIds: jsonb('excluded_game_ids').notNull().default(sql`'[]'::jsonb`),
    includedAccessoryIds: jsonb('included_accessory_ids').notNull().default(sql`'[]'::jsonb`),
    /** Player-count range this pool covers (maxPlayers null = no upper limit). */
    minPlayers: integer('min_players').notNull().default(1),
    maxPlayers: integer('max_players'),
    /** When several pools match one booking, the highest priority earns. Equal priorities may not overlap. */
    priority: integer('priority').notNull().default(100),
    active: boolean('active').notNull().default(true),
    version: versionCol(),
    ...timestamps(),
    ...archive(),
  },
  (t) => [
    unique('loyalty_pools_venue_id_uq').on(t.venueId, t.id),
    tenantFk('loyalty_pools_venue_fk', [t.orgId, t.venueId], [venues.orgId, venues.id]),
    uniqueIndex('loyalty_pools_name_uq').on(t.venueId, t.name).where(sql`${t.deletedAt} is null`),
    check('loyalty_pools_positive_chk', sql`${t.thresholdMinutes} > 0 and ${t.rewardMinutes} > 0 and ${t.expiryDays} > 0 and (${t.repeatsPerMonth} is null or ${t.repeatsPerMonth} > 0)`),
    check('loyalty_pools_players_chk', sql`${t.minPlayers} >= 1 and (${t.maxPlayers} is null or ${t.maxPlayers} >= ${t.minPlayers}) and ${t.priority} between 1 and 1000`),
  ],
);

/** One row per customer, pool and calendar month. Old months are kept as history (the monthly reset is simply a new row). */
export const loyaltyPoolProgress = pgTable(
  'loyalty_pool_progress',
  {
    id: pk(),
    venueId: uuid('venue_id').notNull(),
    customerId: uuid('customer_id').notNull(),
    poolId: uuid('pool_id').notNull(),
    month: text('month').notNull(),
    paidMinutes: integer('paid_minutes').notNull().default(0),
    rewardsIssued: integer('rewards_issued').notNull().default(0),
    ...timestamps(),
  },
  (t) => [
    tenantFk('loyalty_pool_progress_customer_fk', [t.venueId, t.customerId], [customers.venueId, customers.id]),
    tenantFk('loyalty_pool_progress_pool_fk', [t.venueId, t.poolId], [loyaltyPools.venueId, loyaltyPools.id]),
    uniqueIndex('loyalty_pool_progress_uq').on(t.customerId, t.poolId, t.month),
    index('loyalty_pool_progress_pool_idx').on(t.poolId, t.month),
    check('loyalty_pool_progress_chk', sql`${t.paidMinutes} >= 0 and ${t.rewardsIssued} >= 0`),
  ],
);
