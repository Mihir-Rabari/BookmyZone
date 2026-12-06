import { index, integer, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { pk, timestamps, tz } from './_helpers';
import { authUser } from './auth';

/**
 * Customer app accounts, one per verified mobile number. The account owns an auth_user row (never given admin access)
 * so bookings and audit events made by the customer have a real actor. Per-venue `customers` rows are linked by phone.
 */
export const customerAccounts = pgTable(
  'customer_accounts',
  {
    id: pk(),
    userId: uuid('user_id').notNull().unique().references(() => authUser.id, { onDelete: 'cascade' }),
    /** E.164, e.g. +919876543210. */
    phone: text('phone').notNull().unique(),
    name: text('name').notNull(),
    email: text('email'),
    phoneVerifiedAt: tz('phone_verified_at').notNull(),
    ...timestamps(),
  },
);

/** One-time passcodes (hashed). Sent through ConnectOTP; short lived, attempt limited, single use. */
export const customerOtps = pgTable(
  'customer_otps',
  {
    id: pk(),
    phone: text('phone').notNull(),
    codeHash: text('code_hash').notNull(),
    attempts: integer('attempts').notNull().default(0),
    expiresAt: tz('expires_at').notNull(),
    consumedAt: tz('consumed_at'),
    createdAt: tz('created_at').notNull().defaultNow(),
  },
  (t) => [index('customer_otps_phone_idx').on(t.phone, t.createdAt)],
);

/** Opaque bearer sessions for the customer app; only the SHA-256 of the token is stored. */
export const customerSessions = pgTable(
  'customer_sessions',
  {
    id: pk(),
    accountId: uuid('account_id').notNull().references(() => customerAccounts.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    userAgent: text('user_agent'),
    expiresAt: tz('expires_at').notNull(),
    revokedAt: tz('revoked_at'),
    createdAt: tz('created_at').notNull().defaultNow(),
  },
  (t) => [index('customer_sessions_account_idx').on(t.accountId)],
);
