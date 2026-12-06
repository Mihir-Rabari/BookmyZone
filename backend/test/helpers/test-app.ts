import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Pool } from 'pg';
import { createApp } from '../../src/app.factory';
import { loadConfig, type AppConfig } from '../../src/config/validation';
import { runMigrations } from '../../src/db/migrate';
import { AdminBootstrapService } from '../../src/modules/auth/bootstrap.service';
import type { AdminRole } from '../../src/modules/auth/rbac';

export const ORIGIN = 'http://localhost:3000';
export const PASSWORD = 'correct-horse-battery-1';

export function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set. Run via "npm run test:integration" (scripts/with-services.mjs provisions real Postgres/Redis).`);
  return v;
}

/** Creates an isolated, empty database on the real PostgreSQL server and returns its URL. */
export async function createIsolatedDatabase(): Promise<{ url: string; drop: () => Promise<void> }> {
  const adminUrl = requireEnv('PG_ADMIN_URL');
  const name = `t_${randomBytes(6).toString('hex')}`;
  const admin = new Pool({ connectionString: adminUrl, max: 1 });
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  return {
    url: url.toString(),
    drop: async () => {
      const a = new Pool({ connectionString: adminUrl, max: 1 });
      await a.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await a.end();
    },
  };
}

export function testConfig(databaseUrl: string, overrides: Record<string, string | undefined> = {}): AppConfig {
  return loadConfig({
    NODE_ENV: 'test',
    APP_ORIGIN: ORIGIN,
    API_BASE_URL: 'http://localhost:3001',
    BETTER_AUTH_URL: 'http://localhost:3001',
    BETTER_AUTH_SECRET: 'test-secret-test-secret-test-secret-123456',
    DATABASE_URL: databaseUrl,
    ...(process.env.REDIS_URL ? { REDIS_URL: process.env.REDIS_URL } : {}),
    AUTH_RATE_LIMIT_ENABLED: 'false',
    CUSTOMER_OTP_DEV_ECHO: 'true',
    LOG_LEVEL: 'silent',
    // Existing gateway specs exercise the razorpay code path; the disabled default has its own spec.
    RAZORPAY_ENABLED: 'true',
    AUTOPAY_ENABLED: 'true',
    // Test files share one Redis and one client IP; keep the shared API limit out of the way (the rate-limit specs set their own).
    API_RATE_LIMIT_PER_MINUTE: '100000',
    JOBS_ENABLED: 'false',
    // Specs that drain the queue must not run pg_dump; the backup specs opt in explicitly.
    BACKUP_JOB_ENABLED: 'false',
    ...(process.env.PG_BIN_DIR ? { PG_BIN_DIR: process.env.PG_BIN_DIR } : {}),
    EXPORT_DIR: process.env.EXPORT_DIR ?? join(tmpdir(), `bmz-exports-test-${process.pid}`),
    ...overrides,
  } as NodeJS.ProcessEnv);
}

export interface TestHarness {
  app: NestExpressApplication;
  config: AppConfig;
  url: string;
  databaseUrl: string;
  bootstrap: AdminBootstrapService;
  close: () => Promise<void>;
}

export async function startHarness(overrides: Record<string, string | undefined> = {}): Promise<TestHarness> {
  const db = await createIsolatedDatabase();
  await runMigrations(db.url);
  const config = testConfig(db.url, overrides);
  const app = await createApp(config, { logger: false });
  await app.listen(0, '127.0.0.1');
  const address = app.getHttpServer().address() as { port: number };
  return {
    app,
    config,
    url: `http://127.0.0.1:${address.port}`,
    databaseUrl: db.url,
    bootstrap: app.get(AdminBootstrapService),
    close: async () => {
      await app.close();
      await db.drop();
    },
  };
}

export interface SeedUser { role: AdminRole; scope: 'org' | 'venue1' | 'venue2' }

/** One organization with two venues and the requested admin users. */
export async function seedTenant(h: TestHarness, label: string, users: SeedUser[] = []) {
  const { org, venue: venue1 } = await h.bootstrap.createOrganizationWithVenue({
    orgName: `${label} org`, venueName: `${label} v1`, timezone: 'Asia/Kolkata',
  });
  const venue2 = await h.bootstrap.createVenue({ orgId: org.id, name: `${label} v2`, timezone: 'Asia/Kolkata' });
  const created: { email: string; userId: string; role: AdminRole; scope: SeedUser['scope'] }[] = [];
  for (const u of users) {
    const email = `${label}-${randomUUID().slice(0, 8)}@example.test`;
    const venueId = u.scope === 'org' ? null : u.scope === 'venue1' ? venue1.id : venue2.id;
    const { userId } = await h.bootstrap.createAdmin({ email, name: label, password: PASSWORD, orgId: org.id, venueId, role: u.role });
    created.push({ email, userId, role: u.role, scope: u.scope });
  }
  return { org, venue1, venue2, users: created };
}

/** Minimal cookie-jar HTTP client around fetch. */
export class Client {
  private cookies = new Map<string, string>();
  constructor(private readonly base: string) {}

  private cookieHeader(): string {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
  }

  async request(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await fetch(this.base + path, {
      method,
      headers: {
        origin: ORIGIN,
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(this.cookies.size ? { cookie: this.cookieHeader() } : {}),
        ...headers,
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      redirect: 'manual',
    });
    for (const sc of res.headers.getSetCookie()) {
      const [pair] = sc.split(';');
      const idx = pair!.indexOf('=');
      const name = pair!.slice(0, idx);
      const value = pair!.slice(idx + 1);
      if (value === '' || /max-age=0/i.test(sc)) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    const text = await res.text();
    let json: any;
    try { json = text ? JSON.parse(text) : undefined; } catch { json = undefined; }
    return { status: res.status, json, headers: res.headers, text };
  }

  get(path: string, headers?: Record<string, string>) { return this.request('GET', path, undefined, headers); }
  post(path: string, body?: unknown, headers?: Record<string, string>) { return this.request('POST', path, body ?? {}, headers); }
  clearCookies() { this.cookies.clear(); }
  hasCookie(name: string) { return this.cookies.has(name); }
  cookieNames() { return [...this.cookies.keys()]; }
}
