// Black-box e2e runner. Run via with-services.mjs (real PostgreSQL and Redis). Steps:
//  1. migrate and seed one organization, two venues, an org admin and venue admins using the COMPILED build
//  2. boot dist/main.js as a separate process (mock gateway, MFA required, jobs enabled)
//  3. run Playwright (APIRequestContext) against it, then stop the server
// There is no admin frontend in this repository, so no browser pages are driven (see TEST_REPORT.md).
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
// Ask the OS for a free port on all interfaces (the server binds 0.0.0.0). A fixed port inside Linux's ephemeral range
// (32768-60999) can be taken by any outgoing connection or by the Postgres/Redis ports picked by with-services.mjs.
const freePort = () => new Promise((res, rej) => { const s = createServer(); s.on('error', rej); s.listen(0, '0.0.0.0', () => { const { port } = s.address(); s.close(() => res(String(port))); }); });

const require = createRequire(import.meta.url);
const PORT = process.env.E2E_PORT ?? (await freePort());
const PASSWORD = 'e2e-correct-horse-battery-1';
const exportDir = mkdtempSync(join(tmpdir(), 'bmz-e2e-exports-'));
const env = {
  ...process.env, NODE_ENV: 'development', PORT, APP_ORIGIN: 'http://localhost:3000', API_BASE_URL: `http://localhost:${PORT}`,
  BETTER_AUTH_URL: `http://localhost:${PORT}`, BETTER_AUTH_SECRET: 'e2e-secret-e2e-secret-e2e-secret-123456', LOG_LEVEL: 'warn',
  // Razorpay is off by default (RAZORPAY_ENABLED=false, covered by test/integration/upi-manual-payments.spec.ts and unit/config.spec.ts); the kept
  // Razorpay path (order, webhook, refund) is exercised here, so this server turns it on explicitly.
  RAZORPAY_ENABLED: 'true', AUTOPAY_ENABLED: 'false',
  REQUIRE_ADMIN_MFA: 'true', PAYMENT_PROVIDER: 'mock', RAZORPAY_KEY_SECRET: 'e2e-key-secret', RAZORPAY_WEBHOOK_SECRET: 'e2e-webhook-secret',
  JOBS_ENABLED: 'true', JOB_TICK_SECONDS: '1', EXPORT_DIR: exportDir, AUTH_RATE_LIMIT_ENABLED: 'false', API_RATE_LIMIT_PER_MINUTE: '100000',
};

let server;
let code = 1;
try {
  const { runMigrations } = require('../dist/db/migrate');
  await runMigrations(env.DATABASE_URL);
  const { createApp } = require('../dist/app.factory');
  const { loadConfig } = require('../dist/config/validation');
  const { AdminBootstrapService } = require('../dist/modules/auth/bootstrap.service');
  const seedApp = await createApp(loadConfig(env), { logger: false });
  const svc = seedApp.get(AdminBootstrapService);
  const { org, venue } = await svc.createOrganizationWithVenue({ orgName: 'E2E Org', venueName: 'E2E Venue 1', timezone: 'Asia/Kolkata' });
  const venue2 = await svc.createVenue({ orgId: org.id, name: 'E2E Venue 2', timezone: 'Asia/Kolkata' });
  await svc.createAdmin({ email: 'owner@e2e.test', name: 'Owner', password: PASSWORD, orgId: org.id, venueId: null, role: 'org_admin' });
  await svc.createAdmin({ email: 'desk@e2e.test', name: 'Desk', password: PASSWORD, orgId: org.id, venueId: venue.id, role: 'venue_admin' });
  await svc.createAdmin({ email: 'newhire@e2e.test', name: 'New Hire', password: PASSWORD, orgId: org.id, venueId: venue2.id, role: 'venue_admin' });
  await seedApp.close();

  // A server left over from an earlier run on this port would answer the readiness probe and then die mid-test (the first
  // test to send requests, [S03][AU-02], would see a connection reset). Refuse to start instead.
  const taken = await fetch(`http://127.0.0.1:${PORT}/health/ready`).then(() => true, () => false);
  if (taken) throw new Error(`port ${PORT} is already serving requests; stop the other server or set E2E_PORT`);
  server = spawn('node', ['dist/main.js'], { env, stdio: 'inherit' });
  server.on('exit', (c) => { if (code === 1 && c) console.error('server exited early', c); });
  let ready = false;
  for (let i = 0; i < 100 && !ready; i++) {
    await new Promise((r) => setTimeout(r, 200));
    try { ready = (await fetch(`http://127.0.0.1:${PORT}/health/ready`)).status === 200; } catch {}
  }
  if (!ready) throw new Error('server did not become ready');

  const pw = spawnSync('npx', ['playwright', 'test', '--config', 'playwright.config.ts', ...process.argv.slice(2)], {
    stdio: 'inherit',
    env: { ...env, E2E_BASE_URL: `http://127.0.0.1:${PORT}`, E2E_PASSWORD: PASSWORD, E2E_VENUE_ID: venue.id, E2E_VENUE2_ID: venue2.id, E2E_ORG_ID: org.id },
  });
  code = pw.status ?? 1;
} catch (e) {
  console.error('e2e runner failed:', e);
} finally {
  if (server && server.exitCode === null) {
    // Wait for the server to exit so the port is free before the next run starts.
    const exited = new Promise((r) => server.once('exit', r));
    server.kill('SIGTERM');
    await Promise.race([exited, new Promise((r) => setTimeout(r, 10_000))]);
    if (server.exitCode === null) server.kill('SIGKILL');
  }
  rmSync(exportDir, { recursive: true, force: true });
}
process.exit(code);
