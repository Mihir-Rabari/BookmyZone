import { afterAll, describe, expect, it } from 'vitest';
import { Redis } from 'ioredis';
import { Client, startHarness, type TestHarness } from '../helpers/test-app';

/** Fixed-window counters reset on the minute; avoid straddling a boundary mid-test. */
const avoidMinuteBoundary = async () => {
  const msIntoMinute = Date.now() % 60_000;
  if (msIntoMinute > 55_000) await new Promise((r) => setTimeout(r, 60_000 - msIntoMinute + 100));
};

describe('Redis coordination and fail-safe behaviour', () => {
  const open: TestHarness[] = [];
  afterAll(async () => {
    for (const h of open) await h.close();
  });

  it('reports Redis up when a real Redis is reachable', async () => {
    expect(process.env.REDIS_URL, 'REDIS_URL must come from scripts/with-services.mjs').toBeTruthy();
    const h = await startHarness();
    open.push(h);
    const r = await new Client(h.url).get('/health/ready');
    expect(r.json).toMatchObject({ status: 'ok', checks: { postgres: 'up', redis: 'up' } });
  });

  it('shares the API rate limit counter in Redis and returns the 429 envelope', async () => {
    // Counters live in Redis; use a separate logical database (/1) so other test files running in parallel cannot touch these counters.
    const isolated = `${process.env.REDIS_URL!.replace(/\/\d*$/, '')}/1`;
    const admin = new Redis(isolated);
    const keys = await admin.keys('rl:*');
    if (keys.length) await admin.del(...keys);
    await avoidMinuteBoundary();
    const h = await startHarness({ API_RATE_LIMIT_PER_MINUTE: '5', REDIS_URL: isolated });
    open.push(h);
    const c = new Client(h.url);
    const statuses: number[] = [];
    for (let i = 0; i < 8; i++) statuses.push((await c.get('/api/v1/admin/venues')).status);
    expect(statuses.slice(0, 5).every((s) => s === 401)).toBe(true);
    const limited = await c.get('/api/v1/admin/venues');
    expect(limited.status).toBe(429);
    expect(limited.json.code).toBe('RATE_LIMITED');
    const counters = await Promise.all((await admin.keys('rl:*')).map((k) => admin.get(k)));
    expect(counters.reduce((sum, v) => sum + Number(v), 0)).toBeGreaterThanOrEqual(6);
    await admin.quit();
  });

  it('keeps serving and still rate limits (in-process) when Redis is down; readiness reports degraded', async () => {
    await avoidMinuteBoundary();
    const h = await startHarness({ REDIS_URL: 'redis://127.0.0.1:1', API_RATE_LIMIT_PER_MINUTE: '4' });
    open.push(h);
    const c = new Client(h.url);
    const ready = await c.get('/health/ready');
    expect(ready.status).toBe(200);
    expect(ready.json).toMatchObject({ status: 'degraded', checks: { postgres: 'up', redis: 'down' } });
    const statuses: number[] = [];
    for (let i = 0; i < 7; i++) statuses.push((await c.get('/api/v1/admin/venues')).status);
    expect(statuses).toContain(429);
    expect(statuses[0]).toBe(401);
  });

  it('readiness fails with 503 when PostgreSQL is unavailable', async () => {
    const h = await startHarness();
    open.push(h);
    const pool = h.app.get('PG_POOL') as { end: () => Promise<void> };
    await pool.end();
    const r = await new Client(h.url).get('/health/ready');
    expect(r.status).toBe(503);
    expect(r.json.checks.postgres).toBe('down');
  });
});
