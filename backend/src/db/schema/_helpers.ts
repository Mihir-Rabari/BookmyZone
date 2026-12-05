import { sql, type SQL } from 'drizzle-orm';
import { bigint, foreignKey, timestamp, uuid, type AnyPgColumn, type AnyPgTable } from 'drizzle-orm/pg-core';

export const pk = () => uuid('id').primaryKey().defaultRandom();

export const timestamps = () => ({
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
});

/** Optimistic concurrency counter (expectedVersion in API). */
export const versionCol = () => bigint('version', { mode: 'number' }).notNull().default(1);

export const tz = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const archive = () => ({
  deletedAt: tz('deleted_at'),
  deletedBy: uuid('deleted_by'),
});

/** Money in integer minor units (paise). Never floats. */
export const minor = (name: string) => bigint(name, { mode: 'number' });

export const scopeCols = () => ({
  orgId: uuid('org_id').notNull(),
  venueId: uuid('venue_id').notNull(),
});

/**
 * Composite tenant foreign key: (venue_id, <ref>_id) -> parent(venue_id, id).
 * Prevents a child row in venue A from referencing a parent in venue B.
 */
export function tenantFk(
  name: string,
  columns: [AnyPgColumn, AnyPgColumn],
  foreignColumns: [AnyPgColumn, AnyPgColumn],
) {
  return foreignKey({ name, columns, foreignColumns });
}

export const nonNeg = (col: AnyPgColumn): SQL => sql`${col} >= 0`;
export type { AnyPgTable };
