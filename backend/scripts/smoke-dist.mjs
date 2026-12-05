// Smoke test of the compiled build: migrate, boot dist/main.js, hit health endpoints. Run via with-services.mjs.
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
// Ask the OS for a free port on all interfaces (the server binds 0.0.0.0). A fixed port inside Linux's ephemeral range
// (32768-60999) can be taken by any outgoing connection or by the Postgres/Redis ports picked by with-services.mjs.
const freePort = () => new Promise((res, rej) => { const s = createServer(); s.on('error', rej); s.listen(0, '0.0.0.0', () => { const { port } = s.address(); s.close(() => res(String(port))); }); });
const PORT = process.env.SMOKE_PORT ?? (await freePort());

const env = {
  ...process.env, NODE_ENV: 'development', PORT, APP_ORIGIN: 'http://localhost:3000', API_BASE_URL: `http://localhost:${PORT}`,
  BETTER_AUTH_URL: `http://localhost:${PORT}`, BETTER_AUTH_SECRET: 'smoke-secret-smoke-secret-smoke-secret-1', LOG_LEVEL: 'warn',
};
const mig = spawnSync('node', ['-e', "require('./dist/db/migrate').runMigrations(process.env.DATABASE_URL).then(()=>console.log('migrated'),e=>{console.error(e);process.exit(1)})"], { env, stdio: 'inherit' });
if (mig.status !== 0) process.exit(1);
const srv = spawn('node', ['dist/main.js'], { env, stdio: 'inherit' });
let ok = false;
for (let i = 0; i < 50 && !ok; i++) {
  await new Promise((r) => setTimeout(r, 200));
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/health/ready`);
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
