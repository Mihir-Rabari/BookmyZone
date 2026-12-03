// Smoke test of the compiled build: migrate, boot dist/main.js, hit health endpoints. Run via with-services.mjs.
import { spawn, spawnSync } from 'node:child_process';

const env = {
  ...process.env, NODE_ENV: 'development', PORT: '38211', APP_ORIGIN: 'http://localhost:3000', API_BASE_URL: 'http://localhost:38211',
  BETTER_AUTH_URL: 'http://localhost:38211', BETTER_AUTH_SECRET: 'smoke-secret-smoke-secret-smoke-secret-1', LOG_LEVEL: 'warn',
};
const mig = spawnSync('node', ['-e', "require('./dist/db/migrate').runMigrations(process.env.DATABASE_URL).then(()=>console.log('migrated'),e=>{console.error(e);process.exit(1)})"], { env, stdio: 'inherit' });
if (mig.status !== 0) process.exit(1);
const srv = spawn('node', ['dist/main.js'], { env, stdio: 'inherit' });
let ok = false;
for (let i = 0; i < 50 && !ok; i++) {
  await new Promise((r) => setTimeout(r, 200));
  try {
    const r = await fetch('http://127.0.0.1:38211/health/ready');
    const body = await r.json();
    console.log('ready:', r.status, JSON.stringify(body));
    ok = r.status === 200;
  } catch {}
}
// Let the server shut down cleanly before the services are stopped under it.
const exited = new Promise((r) => srv.once('exit', r));
srv.kill('SIGTERM');
await Promise.race([exited, new Promise((r) => setTimeout(r, 10_000))]);
process.exit(ok ? 0 : 1);
