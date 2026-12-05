#!/usr/bin/env node
// Logical backup: pg_dump (custom format) of a transaction-consistent snapshot, with a sidecar manifest
// holding the row counts of that same snapshot, a SHA-256 checksum and a backup_runs record.
// Env: DATABASE_URL (required), BACKUP_DIR (default ./backups), BACKUP_RETENTION_DAYS (default 30), PG_BIN_DIR.
// Upload to an encrypted private bucket is NOT done here (no AWS in this build, BLOCKERS B-005).
import { randomUUID } from 'node:crypto';
import { chmod, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import pg from 'pg';
import { fingerprint, pgEnv, pgTool, run, sha256File } from './backup-lib.mjs';

const url = process.env.DATABASE_URL;
if (!url) { console.error('DATABASE_URL is required'); process.exit(2); }
const dir = resolve(process.env.BACKUP_DIR ?? 'backups');
const retentionDays = Number(process.env.BACKUP_RETENTION_DAYS ?? 30);
await mkdir(dir, { recursive: true, mode: 0o700 });

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const name = `bmz-${stamp}-${randomUUID().slice(0, 8)}`;
const tmp = join(dir, `${name}.dump.partial`);
const started = Date.now();
const runId = randomUUID();
const control = new pg.Client({ connectionString: url });
const snap = new pg.Client({ connectionString: url });
await control.connect();
await control.query(`insert into backup_runs (id, status) values ($1, 'running')`, [runId]);

try {
  await snap.connect();
  await snap.query('begin isolation level repeatable read read only');
  const snapshot = (await snap.query('select pg_export_snapshot() as s')).rows[0].s;
  const fp = await fingerprint(snap);
  const version = (await snap.query('show server_version')).rows[0].server_version;
  await run(pgTool('pg_dump'), ['--format=custom', '--no-owner', '--no-privileges', `--snapshot=${snapshot}`, '--file', tmp], pgEnv(url));
  await snap.query('commit');

  const file = join(dir, `${name}.dump`);
  await rename(tmp, file);
  await chmod(file, 0o600);
  const sha = await sha256File(file);
  const size = (await stat(file)).size;
  const dumpVersion = (await run(pgTool('pg_dump'), ['--version'], pgEnv(url))).out.trim();
  const manifest = { name, createdAt: new Date().toISOString(), serverVersion: version, dumpTool: dumpVersion, sha256: sha, sizeBytes: size, durationMs: Date.now() - started, ...fp };
  await writeFile(join(dir, `${name}.manifest.json`), JSON.stringify(manifest, null, 2), { mode: 0o600 });
  await control.query(
    `update backup_runs set status = 'succeeded', finished_at = now(), object_key = $2, checksum_sha256 = $3, size_bytes = $4, retention_until = now() + ($5 || ' days')::interval, updated_at = now() where id = $1`,
    [runId, `${name}.dump`, sha, size, String(retentionDays)],
  );

  // Retention: delete local backups older than the retention window (manifest createdAt).
  let removed = 0;
  for (const f of await readdir(dir)) {
    if (!f.endsWith('.manifest.json') || f.startsWith(name)) continue;
    const m = JSON.parse(await readFile(join(dir, f), 'utf8'));
    if (Date.now() - Date.parse(m.createdAt) > retentionDays * 86_400_000) {
      await rm(join(dir, f)); await rm(join(dir, `${m.name}.dump`), { force: true }); removed++;
    }
  }
  console.log(JSON.stringify({ ok: true, file, sha256: sha, sizeBytes: size, durationMs: manifest.durationMs, tables: fp.objects.tables, rows: Object.values(fp.counts).reduce((a, b) => a + b, 0), removedExpired: removed }));
} catch (err) {
  await snap.query('rollback').catch(() => undefined);
  await rm(tmp, { force: true });
  await control.query(`update backup_runs set status = 'failed', finished_at = now(), last_error = $2, updated_at = now() where id = $1`, [runId, String(err.message).slice(0, 500)]).catch(() => undefined);
  console.error(`backup failed: ${err.message}`);
  process.exitCode = 1;
} finally {
  await snap.end().catch(() => undefined);
  await control.end().catch(() => undefined);
}
