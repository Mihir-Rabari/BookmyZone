import { randomUUID } from 'node:crypto';
import { Client as PgClient } from 'pg';
import { expect } from 'vitest';
import { Client, PASSWORD, seedTenant, type TestHarness } from './test-app';

export const ADMIN = '/api/v1/admin';
export const idem = () => ({ 'idempotency-key': `k-${randomUUID()}` });

export interface Fixture {
  h: TestHarness;
  tenant: Awaited<ReturnType<typeof seedTenant>>;
  admin: Client;
  /** A second admin scoped to venue 1 only (role venue_admin); there is no staff role (U-12). */
  venueAdmin: Client;
  v: string;
  base: string;
  typeId: string;
  stationIds: string[];
  customerId: string;
  /** helpers */
  /** Admin POST. A check-in (`/bookings/:id/check-in`) sent without a `code` gets the booking's real code from the database, because starting a session always needs it. Use `rawPost` to send exactly what you give. */
  post: (path: string, body?: unknown, c?: Client, headers?: Record<string, string>) => ReturnType<Client['post']>;
  rawPost: (path: string, body?: unknown, c?: Client, headers?: Record<string, string>) => ReturnType<Client['post']>;
  /** The booking's check-in code straight from the database (null for walk-ins and old bookings). */
  checkinCodeOf: (bookingId: string) => Promise<string | null>;
  get: (path: string, c?: Client) => ReturnType<Client['get']>;
  patch: (path: string, body: unknown, c?: Client) => ReturnType<Client['request']>;
  createStation: (label: string, maxPlayers?: number) => Promise<string>;
  createCustomer: (name: string) => Promise<string>;
  quote: (o: { stationId: string; startAt: Date; minutes?: number; players?: number; gameId?: string; gameChoice?: 'other'; accessoryId?: string; customerId?: string; walkIn?: boolean }) => Promise<{ status: number; json: any }>;
  book: (quoteId: string, total: string, method?: 'cash' | 'upi' | 'razorpay', walkIn?: boolean, key?: Record<string, string>) => Promise<{ status: number; json: any; headers: Headers }>;
  bookAt: (o: { stationId: string; startAt: Date; minutes?: number; method?: 'cash' | 'upi' | 'razorpay'; walkIn?: boolean; gameId?: string; gameChoice?: 'other'; accessoryId?: string; customerId?: string }) => Promise<{ status: number; json: any }>;
}

export async function login(h: TestHarness, email: string): Promise<Client> {
  const c = new Client(h.url);
  const r = await c.post('/api/auth/sign-in/email', { email, password: PASSWORD });
  expect(r.status).toBe(200);
  return c;
}

/** Start time `hours` from now rounded up to the 15-minute grid (never in the lead-time window). */
export function slot(hoursAhead: number, extraMinutes = 0): Date {
  const t = Date.now() + hoursAhead * 3_600_000 + extraMinutes * 60_000;
  return new Date(Math.ceil(t / 900_000) * 900_000);
}

/**
 * The n-th test slot: three per day (10:00, 12:30 and 15:00 Asia/Kolkata) on days 2 to 12 from today. A fixed time of day keeps a 60-minute booking and a
 * 30-minute extension inside the venue's opening hours whatever time the suite runs, which `slot(hours)` (relative to now) cannot promise. Every n is a
 * different window, so tests never share a station window, and nothing sits far enough ahead to leave the policies in force today.
 */
export function daySlot(n: number): Date {
  const IST_MS = 5.5 * 3_600_000;
  const istMidnightUtc = Math.floor((Date.now() + IST_MS) / 86_400_000) * 86_400_000 - IST_MS;
  const startsAtHour = [10, 12.5, 15][n % 3]!;
  return new Date(istMidnightUtc + (2 + Math.floor(n / 3)) * 86_400_000 + startsAtHour * 3_600_000);
}

export async function createFixture(h: TestHarness, label: string, opts: { stations?: number; withTariff?: boolean } = {}): Promise<Fixture> {
  const tenant = await seedTenant(h, label, [{ role: 'org_admin', scope: 'org' }, { role: 'venue_admin', scope: 'venue1' }]);
  const admin = await login(h, tenant.users[0]!.email);
  const venueAdmin = await login(h, tenant.users[1]!.email);
  const v = tenant.venue1.id;
  const base = `${ADMIN}/venues/${v}`;
  const rawPost: Fixture['rawPost'] = (path, body, c = admin, headers) => c.post(`${base}${path}`, body ?? {}, headers);
  const checkinCodeOf: Fixture['checkinCodeOf'] = async (bookingId) => {
    const pg = new PgClient({ connectionString: h.databaseUrl });
    await pg.connect();
    try {
      const r = await pg.query('select checkin_code from bookings where id = $1', [bookingId]);
      return (r.rows[0]?.checkin_code as string | null | undefined) ?? null;
    } finally { await pg.end(); }
  };
  const post: Fixture['post'] = async (path, body, c = admin, headers) => {
    const m = /^\/bookings\/([0-9a-f-]{36})\/check-in$/.exec(path);
    if (m && body && typeof body === 'object' && !('code' in body)) {
      const code = await checkinCodeOf(m[1]!);
      if (code) return rawPost(path, { ...body, code }, c, headers);
    }
    return rawPost(path, body, c, headers);
  };
  const get: Fixture['get'] = (path, c = admin) => c.get(`${base}${path}`);
  const patch: Fixture['patch'] = (path, body, c = admin) => c.request('PATCH', `${base}${path}`, body);

  const type = await post('/station-types', { name: 'PS5' });
  expect(type.status).toBe(201);
  const typeId = type.json.id as string;
  const createStation = async (stationLabel: string, maxPlayers = 4) => {
    const r = await post('/stations', { typeId, label: stationLabel, maxPlayers });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    return r.json.id as string;
  };
  const createCustomer = async (name: string) => {
    const r = await post('/customers', { displayName: name, phone: '+91 98765 43210' });
    expect(r.status).toBe(201);
    return r.json.id as string;
  };
  const stationIds: string[] = [];
  for (let i = 0; i < (opts.stations ?? 2); i++) stationIds.push(await createStation(`S${i + 1}`));
  const customerId = await createCustomer('Asha');

  if (opts.withTariff !== false) {
    const lines = [30, 60, 90, 120].map((m) => ({ targetKind: 'station_type', targetId: typeId, durationMinutes: m, amountMinor: String(m * 250), mode: 'base' }));
    const r = await post('/pricing/versions', { expectedVersion: 0, payload: { lines } }, admin, idem());
    expect(r.status, JSON.stringify(r.json)).toBe(201);
  }

  const quote: Fixture['quote'] = (o) =>
    post('/quotes', { customerId: o.customerId ?? customerId, stationId: o.stationId, players: o.players ?? 2, startAt: o.startAt.toISOString(), durationMinutes: o.minutes ?? 60, ...(o.gameId ? { gameId: o.gameId } : {}), ...(o.gameChoice ? { gameChoice: o.gameChoice } : {}), ...(o.accessoryId ? { accessoryId: o.accessoryId } : {}), ...(o.walkIn ? { walkIn: true } : {}) });
  const book: Fixture['book'] = (quoteId, total, method = 'cash', walkIn, key = idem()) =>
    post('/bookings', { quoteId, paymentMethod: method, expectedQuoteTotal: { amountMinor: total, currency: 'INR' }, ...(walkIn ? { walkIn: true } : {}) }, admin, key) as never;
  const bookAt: Fixture['bookAt'] = async (o) => {
    const q = await quote(o);
    if (q.status !== 201) return q;
    return book(q.json.quoteId, q.json.total.amountMinor, o.method ?? 'cash', o.walkIn);
  };
  return { h, tenant, admin, venueAdmin, v, base, typeId, stationIds, customerId, post, rawPost, checkinCodeOf, get, patch, createStation, createCustomer, quote, book, bookAt };
}
