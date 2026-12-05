#!/usr/bin/env node
// Restore rehearsal: restores a backup into a scratch database on the same server, verifies the checksum,
// compares exact row counts and schema object counts with the manifest taken at backup time, measures the
// restore duration, drops the scratch database and prints a JSON report. Exit code 1 on any mismatch.
// Usage: DATABASE_URL=... BACKUP_DIR=... node scripts/restore-rehearsal.mjs [path/to/bmz-....dump]
import { randomBytes } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import pg from 'pg';
import { fingerprint, pgEnv, pgTool, run, sha256File, withDatabase } from './backup-lib.mjs';

const url = process.env.DATABASE_URL;
if (!url) { console.error('DATABASE_URL is required'); process.exit(2); }
const dir = resolve(process.env.BACKUP_DIR ?? 'backups');
let dump = process.argv[2] ? resolve(process.argv[2]) : null;
if (!dump) {
  const dumps = (await readdir(dir)).filter((f) => f.endsWith('.dump')).sort();
  if (dumps.length === 0) { console.error(`no .dump files in ${dir}`); process.exit(2); }
  dump = join(dir, dumps[dumps.length - 1]);
}
const manifest = JSON.parse(await readFile(dump.replace(/\.dump$/, '.manifest.json'), 'utf8'));
const scratch = `bmz_rehearsal_${randomBytes(4).toString('hex')}`;
const report = { backup: manifest.name, scratchDatabase: scratch, checks: {}, ok: false };
const admin = new pg.Client({ connectionString: url });
await admin.connect();
let target = null;
try {
  const sha = await sha256File(dump);
  report.checks.checksum = { expected: manifest.sha256, actual: sha, ok: sha === manifest.sha256 };
  await admin.query(`create database ${scratch}`);
  const t0 = Date.now();
  await run(pgTool('pg_restore'), ['--no-owner', '--no-privileges', '--exit-on-error', '--dbname', scratch, dump], pgEnv(url, scratch));
  report.restoreDurationMs = Date.now() - t0;
  target = new pg.Client({ connectionString: withDatabase(url, scratch) });
  await target.connect();
  const fp = await fingerprint(target);
  const mismatched = [];
  for (const k of new Set([...Object.keys(manifest.counts), ...Object.keys(fp.counts)])) {
    if (manifest.counts[k] !== fp.counts[k]) mismatched.push({ table: k, backup: manifest.counts[k] ?? null, restored: fp.counts[k] ?? null });
  }
  report.checks.rowCounts = { tables: Object.keys(manifest.counts).length, totalRows: Object.values(fp.counts).reduce((a, b) => a + b, 0), mismatched, ok: mismatched.length === 0 };
  const objectsOk = JSON.stringify(manifest.objects) === JSON.stringify(fp.objects);
  report.checks.schemaObjects = { backup: manifest.objects, restored: fp.objects, ok: objectsOk };
  report.ok = Object.values(report.checks).every((c) => c.ok);
} catch (err) {
  report.error = String(err.message).slice(0, 800);
} finally {
  await target?.end().catch(() => undefined);
  await admin.query(`drop database if exists ${scratch} with (force)`).catch((e) => { report.cleanupError = e.message; });
  await admin.end().catch(() => undefined);
}
if (process.env.REPORT_FILE) await writeFile(process.env.REPORT_FILE, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report));
process.exit(report.ok ? 0 : 1);
