#!/usr/bin/env node
// Starts a real PostgreSQL (embedded-postgres binaries) and a real Redis, exports their URLs,
// runs the given command, then tears everything down. No containers are involved.
import { spawn, spawnSync } from 'node:child_process';
import { chownSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const cmd = process.argv.slice(2);
if (cmd.length === 0) {
  console.error('usage: with-services.mjs <command...>');
  process.exit(2);
}

const freePort = () =>
  new Promise((res, rej) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => res(port));
    });
    s.on('error', rej);
  });

const redisBinary = () => {
  const candidates = [
    process.env.REDIS_SERVER_BIN,
    resolve(import.meta.dirname, '../../../.bmz-tools/redis-7.2.5/src/redis-server'),
    resolve(import.meta.dirname, '../../../../.bmz-tools/redis-7.2.5/src/redis-server'),
    '/projects/sandbox/.bmz-tools/redis-7.2.5/src/redis-server',
  ].filter(Boolean);
  const found = candidates.find((c) => existsSync(c));
  if (found) return found;
  const which = spawnSync('which', ['redis-server']);
  return which.status === 0 ? which.stdout.toString().trim() : null;
};

// pg_dump/pg_restore 17 for the backup specs: use the tools built by scripts/build-pgtools.sh when PG_BIN_DIR is not set.
const pgToolsDir = () => {
  if (process.env.PG_BIN_DIR) return process.env.PG_BIN_DIR;
  const candidates = [
    resolve(import.meta.dirname, '../../../.bmz-tools/pg17bin'),
    resolve(import.meta.dirname, '../../../../.bmz-tools/pg17bin'),
    '/projects/sandbox/.bmz-tools/pg17bin',
  ];
  return candidates.find((c) => existsSync(join(c, 'pg_dump')) && existsSync(join(c, 'pg_restore')));
};

let pgProc;
let redis;
let dataDir;
let redisDir;
const cleanup = async () => {
  try { pgProc?.kill('SIGINT'); await new Promise((r) => setTimeout(r, 800)); } catch {}
  try { redis?.kill('SIGTERM'); } catch {}
  for (const d of [dataDir, redisDir]) if (d) rmSync(d, { recursive: true, force: true });
};

// PostgreSQL refuses to run as root. In root-only sandboxes we drop to an existing unprivileged user.
const dropPrivileges = () => {
  if (process.getuid?.() !== 0) return {};
  const uid = Number(process.env.PG_RUN_UID ?? 1000);
  const gid = Number(process.env.PG_RUN_GID ?? 1001);
  return { uid, gid };
};

const waitForPostgres = async (port) => {
  const { default: pg } = await import('pg');
  for (let i = 0; i < 100; i++) {
    const c = new pg.Client({ connectionString: `postgres://bmz:bmz@127.0.0.1:${port}/postgres` });
    try { await c.connect(); await c.end(); return; } catch { await new Promise((r) => setTimeout(r, 150)); }
  }
  throw new Error('postgres did not become ready');
};

let exitCode = 1;
try {
  const nativeDir = resolve(import.meta.dirname, '..', 'node_modules', '@embedded-postgres', 'linux-x64', 'native');
  const priv = dropPrivileges();
  dataDir = mkdtempSync(join(tmpdir(), 'bmz-pg-'));
  if (priv.uid !== undefined) chownSync(dataDir, priv.uid, priv.gid);
  const pwFile = join(dataDir, '..', `bmz-pw-${process.pid}`);
  writeFileSync(pwFile, 'bmz\n');
  if (priv.uid !== undefined) chownSync(pwFile, priv.uid, priv.gid);
  const init = spawnSync(join(nativeDir, 'bin', 'initdb'), ['-D', join(dataDir, 'data'), '-U', 'bmz', '--auth=scram-sha-256', `--pwfile=${pwFile}`, '-E', 'UTF8', '--locale=C'], { ...priv, encoding: 'utf8' });
  rmSync(pwFile, { force: true });
  if (init.status !== 0) throw new Error(`initdb failed: ${init.stderr || init.stdout}`);
  const pgPort = await freePort();
  pgProc = spawn(
    join(nativeDir, 'bin', 'postgres'),
    ['-D', join(dataDir, 'data'), '-p', String(pgPort), '-c', 'listen_addresses=127.0.0.1', '-c', `unix_socket_directories=${dataDir}`, '-c', 'fsync=off', '-c', 'max_connections=300'],
    { ...priv, stdio: 'ignore' },
  );
  await waitForPostgres(pgPort);

  const env = { ...process.env, DATABASE_URL: `postgres://bmz:bmz@127.0.0.1:${pgPort}/bmz_test`, PG_ADMIN_URL: `postgres://bmz:bmz@127.0.0.1:${pgPort}/postgres` };
  {
    const { default: pg } = await import('pg');
    const c = new pg.Client({ connectionString: env.PG_ADMIN_URL });
    await c.connect();
    await c.query('CREATE DATABASE bmz_test');
    await c.end();
  }

  const bin = redisBinary();
  if (bin) {
    redisDir = mkdtempSync(join(tmpdir(), 'bmz-redis-'));
    const redisPort = await freePort();
    redis = spawn(bin, ['--port', String(redisPort), '--bind', '127.0.0.1', '--save', '', '--appendonly', 'no', '--dir', redisDir], { stdio: 'ignore' });
    await new Promise((r) => setTimeout(r, 600));
    env.REDIS_URL = `redis://127.0.0.1:${redisPort}`;
    env.REDIS_SERVER_BIN = bin;
  } else {
    console.error('WARNING: no redis-server binary found; REDIS_URL is not set (see BLOCKERS.md)');
  }

  const pgTools = pgToolsDir();
  if (pgTools) env.PG_BIN_DIR = pgTools;
  else if (spawnSync('which', ['pg_dump']).status !== 0) console.error('WARNING: no pg_dump/pg_restore found; the backup specs will be skipped (run scripts/build-pgtools.sh, see BLOCKERS.md)');

  const child = spawn(cmd[0], cmd.slice(1), { stdio: 'inherit', env });
  exitCode = await new Promise((r) => child.on('exit', (c) => r(c ?? 1)));
} catch (err) {
  console.error('with-services failed:', err);
} finally {
  await cleanup();
}
process.exit(exitCode);
