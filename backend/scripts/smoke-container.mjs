// Smoke test of the built container image against real PostgreSQL (run via with-services.mjs).
// Usage: IMAGE=bmz-backend:test CONTAINER_BIN=docker node scripts/with-services.mjs node scripts/smoke-container.mjs
// Steps: migrate inside the image, boot it, probe /health/ready, run a backup and a restore rehearsal with the
// image's own pg_dump 17 through dist/cli/backup.js, confirm it runs as non-root. Exit code 1 on any failure.
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
// Ask the OS for a free port on all interfaces (the server binds 0.0.0.0). A fixed port inside Linux's ephemeral range
// (32768-60999) can be taken by any outgoing connection or by the Postgres/Redis ports picked by with-services.mjs.
const freePort = () => new Promise((res, rej) => { const s = createServer(); s.on('error', rej); s.listen(0, '0.0.0.0', () => { const { port } = s.address(); s.close(() => res(String(port))); }); });

const bin = (process.env.CONTAINER_BIN ?? 'docker').split(' ');
const image = process.env.IMAGE ?? 'bmz-backend:test';
const port = process.env.SMOKE_PORT ?? (await freePort());
const name = `bmz-smoke-${process.pid}`;
const dbUrl = process.env.DATABASE_URL;
if (!dbUrl) { console.error('DATABASE_URL is required (run via with-services.mjs)'); process.exit(2); }
const envs = ['-e', `DATABASE_URL=${dbUrl}`, '-e', 'NODE_ENV=development', '-e', `PORT=${port}`, '-e', 'APP_ORIGIN=http://localhost:3000', '-e', `API_BASE_URL=http://localhost:${port}`,
  '-e', `BETTER_AUTH_URL=http://localhost:${port}`, '-e', 'BETTER_AUTH_SECRET=smoke-secret-smoke-secret-smoke-secret-1', '-e', 'LOG_LEVEL=warn', '-e', 'JOBS_ENABLED=false'];
const docker = (args, opts = {}) => spawnSync(bin[0], [...bin.slice(1), ...args], { encoding: 'utf8', ...opts });
const step = (label, r, okIf = (x) => x.status === 0) => {
  const ok = okIf(r);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${ok ? '' : `\n${(r.stdout ?? '').slice(-800)}${(r.stderr ?? '').slice(-800)}`}`);
  if (!ok) { docker(['rm', '-f', name]); process.exit(1); }
  return r;
};

step('non-root user', docker(['run', '--rm', image, 'id', '-u']), (r) => r.status === 0 && r.stdout.trim() !== '0');
step('pg_dump 17 present', docker(['run', '--rm', image, 'pg_dump', '--version']), (r) => r.status === 0 && /17\./.test(r.stdout));
step('migrate inside image', docker(['run', '--rm', '--network', 'host', ...envs, image, 'node', 'scripts/migrate-dist.cjs']), (r) => r.status === 0 && r.stdout.includes('migrated'));
step('boot image', docker(['run', '-d', '--name', name, '--network', 'host', ...envs, image]));
let ready = null;
for (let i = 0; i < 60 && !ready; i++) {
  await new Promise((r) => setTimeout(r, 500));
  try {
    const res = await fetch(`http://127.0.0.1:${port}/health/ready`);
    if (res.status === 200) ready = await res.text();
  } catch { /* not up yet */ }
}
step(`/health/ready returns 200 ${ready ?? ''}`, { status: ready ? 0 : 1, stdout: docker(['logs', name]).stdout, stderr: docker(['logs', name]).stderr });
const run = step('backup via dist/cli/backup.js (local storage in /data/backups)', docker(['exec', name, 'node', 'dist/cli/backup.js', 'run']), (r) => r.status === 0 && r.stdout.includes('"ok":true'));
console.log(run.stdout.trim());
const rehearse = step('restore rehearsal via dist/cli/backup.js', docker(['exec', name, 'node', 'dist/cli/backup.js', 'rehearse']), (r) => r.status === 0 && r.stdout.includes('"ok":true'));
console.log(rehearse.stdout.trim());
docker(['rm', '-f', name]);
console.log('container smoke OK');
