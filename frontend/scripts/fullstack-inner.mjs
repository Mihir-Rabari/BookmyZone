// Runs inside scripts/with-services.mjs (DATABASE_URL and REDIS_URL are set). See fullstack-up.mjs.
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const workDir = process.env.FULLSTACK_DIR;
const frontendDir = process.env.FRONTEND_DIR;
const copy = join(workDir, "backend");
const require = createRequire(join(copy, "package.json"));
const API_PORT = process.env.FULLSTACK_API_PORT ?? "38412";
const WEB_PORT = process.env.FULLSTACK_WEB_PORT ?? "3200";
const PASSWORD = "fullstack-correct-horse-1";
const appOrigin = `http://localhost:${WEB_PORT}`;
const exportDir = mkdtempSync(join(tmpdir(), "bmz-fullstack-exports-"));
const env = {
  ...process.env, NODE_ENV: "development", PORT: API_PORT, APP_ORIGIN: appOrigin, API_BASE_URL: `http://127.0.0.1:${API_PORT}`,
  BETTER_AUTH_URL: appOrigin, BETTER_AUTH_SECRET: "fullstack-secret-fullstack-secret-123456", LOG_LEVEL: "warn",
  REQUIRE_ADMIN_MFA: "true", PAYMENT_PROVIDER: "mock", RAZORPAY_KEY_SECRET: "fs-key-secret", RAZORPAY_WEBHOOK_SECRET: "fs-webhook-secret",
  JOBS_ENABLED: "true", JOB_TICK_SECONDS: "1", EXPORT_DIR: exportDir, AUTH_RATE_LIMIT_ENABLED: "false", API_RATE_LIMIT_PER_MINUTE: "100000",
};

const children = [];
const shutdown = () => { for (const c of children) try { c.kill("SIGTERM"); } catch { /* gone */ } setTimeout(() => process.exit(0), 1500); };
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

const waitFor = async (url, ok, label, tries = 600) => {
  for (let i = 0; i < tries; i++) {
    try { if (ok((await fetch(url)).status)) return; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`${label} did not become ready`);
};

try {
  const { runMigrations } = require("./dist/db/migrate");
  await runMigrations(env.DATABASE_URL);
  const { createApp } = require("./dist/app.factory");
  const { loadConfig } = require("./dist/config/validation");
  const { AdminBootstrapService } = require("./dist/modules/auth/bootstrap.service");
  const seedApp = await createApp(loadConfig(env), { logger: false });
  const svc = seedApp.get(AdminBootstrapService);
  const { org, venue } = await svc.createOrganizationWithVenue({ orgName: "Fullstack Org", venueName: "Fullstack Venue 1", timezone: "Asia/Kolkata" });
  const venue2 = await svc.createVenue({ orgId: org.id, name: "Fullstack Venue 2", timezone: "Asia/Kolkata" });
  const users = {
    owner: { email: "owner@fullstack.test", name: "Owner", role: "org_admin", venueId: null },
    manager: { email: "manager@fullstack.test", name: "Manager", role: "venue_admin", venueId: venue.id },
    desk: { email: "desk@fullstack.test", name: "Desk", role: "staff", venueId: venue.id },
  };
  for (const u of Object.values(users)) {
    await svc.createAdmin({ email: u.email, name: u.name, password: PASSWORD, orgId: org.id, venueId: u.venueId, role: u.role });
  }
  await seedApp.close();

  const api = spawn("node", ["dist/main.js"], { cwd: copy, env, stdio: "inherit" });
  children.push(api);
  api.on("exit", (c) => { if (c) console.error("[fullstack] backend exited", c); });
  await waitFor(`http://127.0.0.1:${API_PORT}/health/ready`, (s) => s === 200, "backend");

  console.log("[fullstack] building frontend (real adapter)");
  const buildEnv = { ...process.env, BMZ_FULLSTACK: "1", BMZ_BACKEND_URL: `http://127.0.0.1:${API_PORT}`, NEXT_TELEMETRY_DISABLED: "1" };
  delete buildEnv.NEXT_PUBLIC_API_MODE;
  const b = spawnSync("npm", ["run", "build"], { cwd: frontendDir, stdio: "inherit", env: buildEnv });
  if (b.status !== 0) throw new Error("frontend build failed");
  const web = spawn("npx", ["next", "start", "-p", WEB_PORT], { cwd: frontendDir, stdio: "inherit", env: buildEnv });
  children.push(web);
  await waitFor(`${appOrigin}/login`, (s) => s === 200, "frontend");

  writeFileSync(join(workDir, "env.json"), JSON.stringify({
    baseURL: appOrigin, apiURL: `http://127.0.0.1:${API_PORT}`, password: PASSWORD, orgId: org.id, venueId: venue.id, venue2Id: venue2.id,
    venueName: "Fullstack Venue 1", venue2Name: "Fullstack Venue 2", users,
  }, null, 2));
  console.log("[fullstack] ready");
  await new Promise(() => {});
} catch (e) {
  console.error("[fullstack] failed:", e);
  shutdown();
  process.exitCode = 1;
}
