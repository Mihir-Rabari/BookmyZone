import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';

/** Seeds a reward grant plus its `earn` ledger entry directly (the fast path for tests that are not about earning). */
export async function seedGrant(pool: Pool, venueId: string, customerId: string, minutes: number, expiresAt: Date): Promise<string> {
  const key = `seed:${randomUUID()}`;
  const g = await pool.query(`insert into reward_grants (venue_id, customer_id, earned_minutes, expires_at, source_event_key) values ($1,$2,$3,$4,$5) returning id`, [venueId, customerId, minutes, expiresAt, key]);
  await pool.query(`insert into benefit_ledger (venue_id, customer_id, grant_id, kind, minutes_delta, idempotency_key, reason) values ($1,$2,$3,'earn',$4,$5,'test seed')`, [venueId, customerId, g.rows[0].id, minutes, key]);
  return g.rows[0].id as string;
}

export async function grantBalance(pool: Pool, grantId: string): Promise<number> {
  const r = await pool.query(`select coalesce(sum(minutes_delta),0)::int n from benefit_ledger where grant_id = $1`, [grantId]);
  return r.rows[0].n as number;
}

export const days = (n: number) => new Date(Date.now() + n * 86_400_000);

/** Loyalty integration fixtures use the first morning of the next Asia/Kolkata calendar month.
 * The harness seeds this venue timezone and current pricing policies. Starting in the future
 * keeps those policies effective, while providing a full month for ordinary earning tests.
 * Only explicit turnover cases schedule sessions in a later month.
 */
export function loyaltyMonthStart(now = new Date()): Date {
  const istOffsetMs = 5.5 * 3_600_000;
  const local = new Date(now.getTime() + istOffsetMs);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + 1, 1, 10) - istOffsetMs);
}
