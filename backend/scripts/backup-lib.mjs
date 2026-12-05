// Shared helpers for backup.mjs and restore-rehearsal.mjs (plain Node, no build step: runs on a bare server or in CI).
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { delimiter, join } from 'node:path';

export function pgTool(name) {
  const dir = process.env.PG_BIN_DIR;
  return dir ? join(dir, name) : name;
}

/** Splits a connection URL into libpq environment variables so the password never appears in a process list. */
export function pgEnv(url, database) {
  const u = new URL(url);
  const env = { ...process.env };
  if (process.env.PG_BIN_DIR) env.LD_LIBRARY_PATH = [process.env.PG_BIN_DIR, process.env.LD_LIBRARY_PATH].filter(Boolean).join(delimiter);
  env.PGHOST = u.hostname;
  env.PGPORT = u.port || '5432';
  env.PGUSER = decodeURIComponent(u.username);
  env.PGPASSWORD = decodeURIComponent(u.password);
  env.PGDATABASE = database ?? decodeURIComponent(u.pathname.slice(1));
  return env;
}

export function withDatabase(url, database) {
  const u = new URL(url);
  u.pathname = `/${database}`;
  return u.toString();
}

export function run(cmd, args, env) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('error', (e) => reject(new Error(`cannot run ${cmd}: ${e.message}`)));
    p.on('close', (code) => (code === 0 ? resolve({ out, err }) : reject(new Error(`${cmd} exited ${code}: ${err.trim().slice(0, 800)}`))));
  });
}

export function sha256File(path) {
  return new Promise((resolve, reject) => {
    const h = createHash('sha256');
    createReadStream(path).on('data', (d) => h.update(d)).on('error', reject).on('end', () => resolve(h.digest('hex')));
  });
}

/** Exact row counts for every user table plus index/trigger/constraint totals (used as the restore oracle). */
export async function fingerprint(client) {
  const tables = (await client.query(
    `select n.nspname as schema, c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where c.relkind in ('r','p') and n.nspname not in ('pg_catalog','information_schema') and n.nspname not like 'pg_toast%' order by 1, 2`,
  )).rows;
  const counts = {};
  for (const t of tables) {
    const q = `"${t.schema.replace(/"/g, '""')}"."${t.name.replace(/"/g, '""')}"`;
    counts[`${t.schema}.${t.name}`] = Number((await client.query(`select count(*) as n from ${q}`)).rows[0].n);
  }
  const one = async (sql) => Number((await client.query(sql)).rows[0].n);
  return {
    counts,
    objects: {
      tables: tables.length,
      indexes: await one(`select count(*) as n from pg_indexes where schemaname = 'public'`),
      triggers: await one(`select count(*) as n from pg_trigger where not tgisinternal`),
      constraints: await one(`select count(*) as n from pg_constraint c join pg_namespace n on n.oid = c.connamespace where n.nspname = 'public'`),
      extensions: (await client.query(`select extname from pg_extension order by 1`)).rows.map((r) => r.extname),
    },
  };
}
