import { sql } from 'drizzle-orm';
import { type AnyPgColumn, boolean, check, date, index, integer, jsonb, pgEnum, pgTable, text, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { archive, minor, pk, scopeCols, tenantFk, timestamps, tz, versionCol } from './_helpers';
import { venues } from './core';

export const pricingMode = pgEnum('pricing_mode', ['free', 'addon', 'own']);
export const assetStatus = pgEnum('asset_status', ['in_service', 'maintenance', 'retired']);
export const maintenanceStatus = pgEnum('maintenance_status', ['scheduled', 'active', 'completed', 'cancelled']);

const venueFk = <T extends { orgId: AnyPgColumn; venueId: AnyPgColumn }>(name: string, t: T) =>
  tenantFk(name, [t.orgId, t.venueId], [venues.orgId, venues.id]);

export const stationTypes = pgTable(
  'station_types',
  {
    id: pk(),
    ...scopeCols(),
    name: text('name').notNull(),
    description: text('description'),
    active: boolean('active').notNull().default(true),
    version: versionCol(),
    ...timestamps(),
    ...archive(),
  },
  (t) => [
    unique('station_types_venue_id_uq').on(t.venueId, t.id),
    venueFk('station_types_venue_fk', t),
    uniqueIndex('station_types_name_uq').on(t.venueId, t.name).where(sql`${t.deletedAt} is null`),
  ],
);

export const assetCategories = pgTable(
  'asset_categories',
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
    unique('asset_categories_venue_id_uq').on(t.venueId, t.id),
    venueFk('asset_categories_venue_fk', t),
    uniqueIndex('asset_categories_name_uq').on(t.venueId, t.name).where(sql`${t.deletedAt} is null`),
  ],
);

export const assets = pgTable(
  'assets',
  {
    id: pk(),
    ...scopeCols(),
    categoryId: uuid('category_id').notNull(),
    name: text('name').notNull(),
    serial: text('serial'),
    purchaseDate: date('purchase_date'),
    costMinor: minor('cost_minor'),
    warrantyEnd: date('warranty_end'),
    condition: text('condition'),
    status: assetStatus('status').notNull().default('in_service'),
    version: versionCol(),
    ...timestamps(),
    ...archive(),
  },
  (t) => [
    unique('assets_venue_id_uq').on(t.venueId, t.id),
    venueFk('assets_venue_fk', t),
    tenantFk('assets_category_fk', [t.venueId, t.categoryId], [assetCategories.venueId, assetCategories.id]),
    uniqueIndex('assets_serial_uq').on(t.venueId, t.serial).where(sql`${t.serial} is not null and ${t.deletedAt} is null`),
    check('assets_cost_chk', sql`${t.costMinor} is null or ${t.costMinor} >= 0`),
  ],
);

export const stations = pgTable(
  'stations',
  {
    id: pk(),
    ...scopeCols(),
    typeId: uuid('type_id').notNull(),
    /** Further station types this station also counts as (typeId stays the primary type: its tariff prices the station). */
    extraTypeIds: jsonb('extra_type_ids').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    label: text('label').notNull(),
    maxPlayers: integer('max_players').notNull(),
    active: boolean('active').notNull().default(true),
    assetId: uuid('asset_id'),
    version: versionCol(),
    ...timestamps(),
    ...archive(),
  },
  (t) => [
    unique('stations_venue_id_uq').on(t.venueId, t.id),
    venueFk('stations_venue_fk', t),
    tenantFk('stations_type_fk', [t.venueId, t.typeId], [stationTypes.venueId, stationTypes.id]),
    tenantFk('stations_asset_fk', [t.venueId, t.assetId], [assets.venueId, assets.id]),
    uniqueIndex('stations_label_uq').on(t.venueId, t.label).where(sql`${t.deletedAt} is null`),
    index('stations_type_idx').on(t.venueId, t.typeId),
    check('stations_max_players_chk', sql`${t.maxPlayers} > 0`),
  ],
);

export const games = pgTable(
  'games',
  {
    id: pk(),
    ...scopeCols(),
    name: text('name').notNull(),
    active: boolean('active').notNull().default(true),
    pricingMode: pricingMode('pricing_mode').notNull().default('free'),
    version: versionCol(),
    ...timestamps(),
    ...archive(),
  },
  (t) => [
    unique('games_venue_id_uq').on(t.venueId, t.id),
    venueFk('games_venue_fk', t),
    uniqueIndex('games_name_uq').on(t.venueId, t.name).where(sql`${t.deletedAt} is null`),
  ],
);

export const accessories = pgTable(
  'accessories',
  {
    id: pk(),
    ...scopeCols(),
    name: text('name').notNull(),
    active: boolean('active').notNull().default(true),
    pricingMode: pricingMode('pricing_mode').notNull().default('free'),
    totalQty: integer('total_qty').notNull().default(0),
    version: versionCol(),
    ...timestamps(),
    ...archive(),
  },
  (t) => [
    unique('accessories_venue_id_uq').on(t.venueId, t.id),
    venueFk('accessories_venue_fk', t),
    uniqueIndex('accessories_name_uq').on(t.venueId, t.name).where(sql`${t.deletedAt} is null`),
    check('accessories_qty_chk', sql`${t.totalQty} >= 0`),
  ],
);

export const gameStation = pgTable(
  'game_station',
  {
    id: pk(),
    venueId: uuid('venue_id').notNull(),
    gameId: uuid('game_id').notNull(),
    stationId: uuid('station_id').notNull(),
    createdAt: timestamps().createdAt,
  },
  (t) => [
    tenantFk('game_station_game_fk', [t.venueId, t.gameId], [games.venueId, games.id]),
    tenantFk('game_station_station_fk', [t.venueId, t.stationId], [stations.venueId, stations.id]),
    uniqueIndex('game_station_pair_uq').on(t.gameId, t.stationId),
  ],
);

export const accessoryStation = pgTable(
  'accessory_station',
  {
    id: pk(),
    venueId: uuid('venue_id').notNull(),
    accessoryId: uuid('accessory_id').notNull(),
    stationId: uuid('station_id').notNull(),
    createdAt: timestamps().createdAt,
  },
  (t) => [
    tenantFk('accessory_station_acc_fk', [t.venueId, t.accessoryId], [accessories.venueId, accessories.id]),
    tenantFk('accessory_station_station_fk', [t.venueId, t.stationId], [stations.venueId, stations.id]),
    uniqueIndex('accessory_station_pair_uq').on(t.accessoryId, t.stationId),
  ],
);

/**
 * Accessories a game works with (a racing game with the wheel). A game with no rows here accepts any accessory that fits the
 * station; once it has rows, only those accessories can be booked with it.
 */
export const gameAccessory = pgTable(
  'game_accessory',
  {
    id: pk(),
    venueId: uuid('venue_id').notNull(),
    gameId: uuid('game_id').notNull(),
    accessoryId: uuid('accessory_id').notNull(),
    createdAt: timestamps().createdAt,
  },
  (t) => [
    tenantFk('game_accessory_game_fk', [t.venueId, t.gameId], [games.venueId, games.id]),
    tenantFk('game_accessory_acc_fk', [t.venueId, t.accessoryId], [accessories.venueId, accessories.id]),
    uniqueIndex('game_accessory_pair_uq').on(t.gameId, t.accessoryId),
  ],
);

/** Exactly one of station_id / accessory_id. One active link per asset. */
export const assetLinks = pgTable(
  'asset_links',
  {
    id: pk(),
    venueId: uuid('venue_id').notNull(),
    assetId: uuid('asset_id').notNull(),
    stationId: uuid('station_id'),
    accessoryId: uuid('accessory_id'),
    active: boolean('active').notNull().default(true),
    ...timestamps(),
  },
  (t) => [
    tenantFk('asset_links_asset_fk', [t.venueId, t.assetId], [assets.venueId, assets.id]),
    tenantFk('asset_links_station_fk', [t.venueId, t.stationId], [stations.venueId, stations.id]),
    tenantFk('asset_links_acc_fk', [t.venueId, t.accessoryId], [accessories.venueId, accessories.id]),
    check('asset_links_one_target_chk', sql`(${t.stationId} is not null)::int + (${t.accessoryId} is not null)::int = 1`),
    uniqueIndex('asset_links_active_uq').on(t.assetId).where(sql`${t.active}`),
  ],
);

export const maintenance = pgTable(
  'maintenance',
  {
    id: pk(),
    ...scopeCols(),
    stationId: uuid('station_id'),
    accessoryId: uuid('accessory_id'),
    assetId: uuid('asset_id'),
    startAt: tz('start_at').notNull(),
    endAt: tz('end_at').notNull(),
    qty: integer('qty'),
    reason: text('reason').notNull(),
    status: maintenanceStatus('status').notNull().default('scheduled'),
    version: versionCol(),
    ...timestamps(),
  },
  (t) => [
    unique('maintenance_venue_id_uq').on(t.venueId, t.id),
    venueFk('maintenance_venue_fk', t),
    tenantFk('maintenance_station_fk', [t.venueId, t.stationId], [stations.venueId, stations.id]),
    tenantFk('maintenance_acc_fk', [t.venueId, t.accessoryId], [accessories.venueId, accessories.id]),
    tenantFk('maintenance_asset_fk', [t.venueId, t.assetId], [assets.venueId, assets.id]),
    check('maintenance_interval_chk', sql`${t.endAt} > ${t.startAt}`),
    check('maintenance_one_target_chk', sql`(${t.stationId} is not null)::int + (${t.accessoryId} is not null)::int + (${t.assetId} is not null)::int = 1`),
    check('maintenance_qty_chk', sql`(${t.accessoryId} is null and ${t.qty} is null) or (${t.accessoryId} is not null and ${t.qty} > 0)`),
    index('maintenance_time_idx').on(t.venueId, t.startAt),
  ],
);
