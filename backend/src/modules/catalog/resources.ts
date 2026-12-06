import type { AnyPgColumn, PgTable } from 'drizzle-orm/pg-core';
import { z, type ZodType } from 'zod';
import {
  accessories, assetCategories, assets, customers, games, stationTypes, stations,
} from '../../db/schema';

export interface FieldDef {
  /** Drizzle property name on the table. */
  prop: string;
  schema: ZodType;
  /** DB value -> API value. */
  out?: (v: never) => unknown;
  /** API value -> DB value. */
  in?: (v: never) => unknown;
}

export interface ResourceDef {
  slug: string;
  entity: string;
  table: PgTable;
  fields: Record<string, FieldDef>;
  required: string[];
  searchProp: string;
  /** Compatible-station link table support (games, accessories). */
  compat?: 'game' | 'accessory';
}

const str = (max = 200) => z.string().trim().min(1).max(max);
const optStr = (max = 2000) => z.string().trim().max(max).nullable();
const bool = z.boolean();
const mode = z.enum(['free', 'addon', 'own']);
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const moneyStr = z.string().regex(/^\d{1,15}$/);
const toMinor = (v: string) => Number(v);
const fromMinor = (v: number | null) => (v === null ? null : String(v));

export function normalizePhone(raw: string): string | null {
  const t = raw.trim();
  const digits = t.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return null;
  return /^[^\d]*\+/.test(t) ? `+${digits}` : digits;
}

export const RESOURCES: Record<string, ResourceDef> = {
  customers: {
    slug: 'customers', entity: 'customer', table: customers, searchProp: 'displayName', required: ['displayName'],
    fields: {
      displayName: { prop: 'displayName', schema: str() },
      phone: { prop: 'phoneNormalized', schema: z.string().refine((v) => normalizePhone(v) !== null, 'must contain 7-15 digits').nullable(), in: ((v: string | null) => (v === null ? null : normalizePhone(v))) as never },
      email: { prop: 'emailNormalized', schema: z.string().trim().toLowerCase().pipe(z.email()).nullable() },
      notes: { prop: 'notes', schema: optStr() },
    },
  },
  'station-types': {
    slug: 'station-types', entity: 'station type', table: stationTypes, searchProp: 'name', required: ['name'],
    fields: { name: { prop: 'name', schema: str() }, description: { prop: 'description', schema: optStr() }, active: { prop: 'active', schema: bool } },
  },
  stations: {
    slug: 'stations', entity: 'station', table: stations, searchProp: 'label', required: ['typeId', 'label', 'maxPlayers'],
    fields: {
      typeId: { prop: 'typeId', schema: z.uuid() }, extraTypeIds: { prop: 'extraTypeIds', schema: z.array(z.uuid()).max(20) }, label: { prop: 'label', schema: str() },
      maxPlayers: { prop: 'maxPlayers', schema: z.number().int().min(1).max(100) }, active: { prop: 'active', schema: bool },
      assetId: { prop: 'assetId', schema: z.uuid().nullable() },
    },
  },
  games: {
    slug: 'games', entity: 'game', table: games, searchProp: 'name', required: ['name'], compat: 'game',
    fields: { name: { prop: 'name', schema: str() }, active: { prop: 'active', schema: bool }, pricingMode: { prop: 'pricingMode', schema: mode } },
  },
  accessories: {
    slug: 'accessories', entity: 'accessory', table: accessories, searchProp: 'name', required: ['name', 'totalQty'], compat: 'accessory',
    fields: {
      name: { prop: 'name', schema: str() }, active: { prop: 'active', schema: bool }, pricingMode: { prop: 'pricingMode', schema: mode },
      totalQty: { prop: 'totalQty', schema: z.number().int().min(0).max(100000) },
    },
  },
  'asset-categories': {
    slug: 'asset-categories', entity: 'asset category', table: assetCategories, searchProp: 'name', required: ['name'],
    fields: { name: { prop: 'name', schema: str() }, active: { prop: 'active', schema: bool } },
  },
  assets: {
    slug: 'assets', entity: 'asset', table: assets, searchProp: 'name', required: ['categoryId', 'name'],
    fields: {
      categoryId: { prop: 'categoryId', schema: z.uuid() }, name: { prop: 'name', schema: str() }, serial: { prop: 'serial', schema: str(100).nullable() },
      purchaseDate: { prop: 'purchaseDate', schema: dateStr.nullable() }, costMinor: { prop: 'costMinor', schema: moneyStr.nullable(), in: ((v: string | null) => (v === null ? null : toMinor(v))) as never, out: fromMinor as never },
      warrantyEnd: { prop: 'warrantyEnd', schema: dateStr.nullable() }, condition: { prop: 'condition', schema: optStr(200) },
      status: { prop: 'status', schema: z.enum(['in_service', 'maintenance', 'retired']) },
    },
  },
};

export function column(table: PgTable, prop: string): AnyPgColumn {
  const c = (table as unknown as Record<string, AnyPgColumn>)[prop];
  if (!c) throw new Error(`Unknown column ${prop}`);
  return c;
}
