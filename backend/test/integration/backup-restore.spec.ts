import { execFile } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { createFixture, slot, type Fixture } from '../helpers/fixture';
import { startHarness, type TestHarness } from '../helpers/test-app';

const run = promisify(execFile);
const scripts = resolve(__dirname, '../../scripts');

/** pg_dump/pg_restore 17 are required (PG_BIN_DIR or PATH). CI sets REQUIRE_PG_TOOLS=1 so a missing tool fails instead of skipping. */
const binDir = process.env.PG_BIN_DIR ?? '';
const haveTools = binDir ? existsSync(join(binDir, 'pg_dump')) && existsSync(join(binDir, 'pg_restore')) : ['pg_dump', 'pg_restore'].every((t) => (process.env.PATH ?? '').split(':').some((d) => existsSync(join(d, t))));
if (!haveTools && process.env.REQUIRE_PG_TOOLS === '1') throw new Error('REQUIRE_PG_TOOLS=1 but pg_dump/pg_restore were not found (set PG_BIN_DIR)');

describe.skipIf(!haveTools)('backup and restore rehearsal against real PostgreSQL', () => {
  let h: TestHarness;
  let f: Fixture;
  let pool: Pool;
  let dir: string;
  const env = () => ({ ...process.env, DATABASE_URL: h.databaseUrl, BACKUP_DIR: dir, BACKUP_RETENTION_DAYS: '30' });
  const node = (script: string, args: string[] = [], extra: Record<string, string> = {}) =>
    run('node', [join(scripts, script), ...args], { env: { ...env(), ...extra } }).then((r) => ({ code: 0, out: r.stdout, err: r.stderr }), (e: { code: number; stdout: string; stderr: string }) => ({ code: e.code, out: e.stdout, err: e.stderr }));

  beforeAll(async () => {
    h = await startHarness();
    f = await createFixture(h, 'bk', { stations: 3 });
    pool = new Pool({ connectionString: h.databaseUrl, max: 3 });
    dir = mkdtempSync(join(tmpdir(), 'bmz-backup-'));
    for (let i = 0; i < 3; i++) {
      const r = await f.bookAt({ stationId: f.stationIds[i]!, startAt: slot(30 + i), method: 'cash' });
      expect(r.status, JSON.stringify(r.json)).toBe(201);
    }
  });
  afterAll(async () => {
    await pool?.end();
    await h?.close();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('backs up a consistent snapshot, records it, and reports it (redacted) through the API', async () => {
    const b = await node('backup.mjs');
    expect(b.code, b.err).toBe(0);
    const res = JSON.parse(b.out.trim().split('\n').pop()!);
    expect(res).toMatchObject({ ok: true });
    expect(res.sizeBytes).toBeGreaterThan(10_000);
    const files = readdirSync(dir);
    expect(files.filter((x) => x.endsWith('.dump')).length).toBe(1);
    expect(files.filter((x) => x.endsWith('.manifest.json')).length).toBe(1);
    const run1 = (await pool.query(`select status, checksum_sha256, size_bytes, retention_until from backup_runs order by started_at desc limit 1`)).rows[0];
    expect(run1.status).toBe('succeeded');
    expect(run1.checksum_sha256).toBe(res.sha256);
    expect(new Date(run1.retention_until).getTime()).toBeGreaterThan(Date.now() + 29 * 86_400_000);

    const s = await f.get('/backups/status');
    expect(s.status).toBe(200);
    expect(s.json).toMatchObject({ stale: false });
    expect(s.json.recent[0]).toMatchObject({ status: 'succeeded', failed: false });
    expect(JSON.stringify(s.json)).not.toContain('.dump'); // object key is redacted
    expect(s.json.recent[0].checksumPrefix).toBe(res.sha256.slice(0, 12));
    expect((await f.get('/backups/status', f.staff)).status).toBe(403);
  });

  it('restore rehearsal: row counts of every table and schema object counts match the backup snapshot, even after the source changed', async () => {
    await f.createCustomer('Added after the backup'); // the source moves on; the restore must equal the backup, not the live data
    const reportFile = join(dir, 'rehearsal.json');
    const r = await node('restore-rehearsal.mjs', [], { REPORT_FILE: reportFile });
    expect(r.code, r.out + r.err).toBe(0);
    const report = JSON.parse(readFileSync(reportFile, 'utf8'));
    expect(report.ok).toBe(true);
    expect(report.checks.checksum.ok).toBe(true);
    expect(report.checks.rowCounts).toMatchObject({ ok: true, mismatched: [] });
    expect(report.checks.rowCounts.tables).toBeGreaterThan(55);
    expect(report.checks.rowCounts.totalRows).toBeGreaterThan(50);
    expect(report.checks.schemaObjects.ok).toBe(true);
    expect(report.checks.schemaObjects.restored.extensions).toContain('btree_gist');
    expect(report.checks.schemaObjects.restored.triggers).toBeGreaterThan(0);
    expect(report.restoreDurationMs).toBeGreaterThan(0);
    // The scratch database is gone.
    expect((await pool.query(`select count(*)::int n from pg_database where datname like 'bmz_rehearsal_%'`)).rows[0].n).toBe(0);
    // And the live source really did diverge from the backup (so the equality above is not trivially live-vs-live).
    const live = (await pool.query(`select count(*)::int n from customers`)).rows[0].n;
    const manifest = JSON.parse(readFileSync(join(dir, readdirSync(dir).find((x) => x.endsWith('.manifest.json'))!), 'utf8'));
    expect(live).toBe(manifest.counts['public.customers'] + 1);
    expect(manifest.counts['public.bookings']).toBe(3);
    expect(manifest.counts['public.payments']).toBe(3);
    writeFileSync(join(process.env.TEST_REPORT_DIR ?? resolve(__dirname, '../../reports'), 'restore-rehearsal.json'), JSON.stringify({ ...report, measuredAt: new Date().toISOString() }, null, 2));
  });

  it('rejects a corrupted backup before restoring and still cleans up', async () => {
    const dump = readdirSync(dir).find((x) => x.endsWith('.dump'))!;
    const bad = join(dir, 'corrupt');
    rmSync(bad, { recursive: true, force: true });
    const { mkdirSync } = await import('node:fs');
    mkdirSync(bad);
    copyFileSync(join(dir, dump), join(bad, dump));
    copyFileSync(join(dir, dump.replace('.dump', '.manifest.json')), join(bad, dump.replace('.dump', '.manifest.json')));
    const buf = readFileSync(join(bad, dump));
    const at = Math.floor(buf.length / 2);
    buf[at] = buf[at]! ^ 0xff;
    writeFileSync(join(bad, dump), buf);
    const r = await node('restore-rehearsal.mjs', [join(bad, dump)]);
    expect(r.code).toBe(1);
    const report = JSON.parse(r.out.trim());
    expect(report.ok).toBe(false);
    expect(report.checks.checksum.ok).toBe(false);
    expect((await pool.query(`select count(*)::int n from pg_database where datname like 'bmz_rehearsal_%'`)).rows[0].n).toBe(0);
  });

  it('a failing backup is recorded as failed with a redacted status', async () => {
    const r = await node('backup.mjs', [], { PG_BIN_DIR: join(dir, 'does-not-exist') });
    expect(r.code).toBe(1);
    expect((await pool.query(`select status from backup_runs order by started_at desc limit 1`)).rows[0].status).toBe('failed');
    const s = await f.get('/backups/status');
    expect(s.json.recent[0]).toMatchObject({ status: 'failed', failed: true });
    expect(JSON.stringify(s.json)).not.toContain('does-not-exist');
    expect(s.json.lastSuccessAt).not.toBeNull(); // the earlier success is still reported
  });
});
