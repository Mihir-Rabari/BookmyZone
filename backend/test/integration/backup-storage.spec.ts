import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { ClockService } from '../../src/common/clock';
import { BackupService } from '../../src/modules/backups/backup.service';
import { JobSchedulerService } from '../../src/modules/jobs/job-scheduler.service';
import { JobsService } from '../../src/modules/jobs/jobs.service';
import { createFixture, idem, slot, type Fixture } from '../helpers/fixture';
import { S3Stub } from '../helpers/s3-stub';
import { startHarness, type TestHarness } from '../helpers/test-app';

const binDir = process.env.PG_BIN_DIR ?? '';
const haveTools = binDir ? existsSync(join(binDir, 'pg_dump')) && existsSync(join(binDir, 'pg_restore')) : ['pg_dump', 'pg_restore'].every((t) => (process.env.PATH ?? '').split(':').some((d) => existsSync(join(d, t))));
if (!haveTools && process.env.REQUIRE_PG_TOOLS === '1') throw new Error('REQUIRE_PG_TOOLS=1 but pg_dump/pg_restore were not found (set PG_BIN_DIR)');

const KMS = 'arn:aws:kms:us-east-1:111122223333:key/stub-key';

describe.skipIf(!haveTools)('storage-backed backups, scheduled daily backup, and exports through the S3 adapter (real PostgreSQL, S3-compatible stub)', () => {
  const stub = new S3Stub();
  let h: TestHarness;
  let f: Fixture;
  let pool: Pool;
  let clock: ClockService;
  let svc: BackupService;

  beforeAll(async () => {
    await stub.start();
    h = await startHarness({
      BACKUP_S3_BUCKET: stub.bucket, EXPORT_S3_BUCKET: stub.bucket, S3_ENDPOINT: stub.endpoint, S3_FORCE_PATH_STYLE: 'true',
      S3_SSE_KMS_KEY_ID: KMS, S3_ACCESS_KEY_ID: 'AKIATESTTESTTESTTEST', S3_SECRET_ACCESS_KEY: 'test-secret', BACKUP_JOB_ENABLED: 'true',
    });
    f = await createFixture(h, 'bks3', { stations: 2 });
    pool = new Pool({ connectionString: h.databaseUrl, max: 3 });
    clock = h.app.get(ClockService);
    svc = h.app.get(BackupService);
    const r = await f.bookAt({ stationId: f.stationIds[0]!, startAt: slot(30), method: 'cash' });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
  });
  afterAll(async () => {
    clock?.freeze(null);
    await pool?.end();
    await h?.close();
    await stub.stop();
  });

  const scratchDatabases = async () => (await pool.query(`select count(*)::int n from pg_database where datname like 'bmz_rehearsal_%'`)).rows[0].n as number;

  it('[O08][A-27] uploads the dump and manifest to S3 with SSE-KMS and a checksum, and records the run', async () => {
    const res = await svc.runBackup();
    expect(res.storage).toBe('s3');
    const dump = stub.objects.get(`backups/${res.objectKey}`)!;
    expect(dump).toBeTruthy();
    expect(dump.body.length).toBe(res.sizeBytes);
    expect(dump.metadata['sha256']).toBe(res.sha256);
    expect(dump.headers).toMatchObject({ 'x-amz-server-side-encryption': 'aws:kms', 'x-amz-server-side-encryption-aws-kms-key-id': KMS });
    const manifestObj = stub.objects.get(`backups/${res.name}.manifest.json`)!;
    expect(manifestObj.headers['x-amz-server-side-encryption']).toBe('aws:kms');
    const manifest = JSON.parse(manifestObj.body.toString('utf8'));
    expect(manifest).toMatchObject({ name: res.name, sha256: res.sha256, sizeBytes: res.sizeBytes });
    expect(manifest.counts['public.bookings']).toBe(1);
    const run = (await pool.query(`select status, object_key, checksum_sha256, size_bytes from backup_runs order by started_at desc limit 1`)).rows[0];
    expect(run).toMatchObject({ status: 'succeeded', object_key: res.objectKey, checksum_sha256: res.sha256 });
    const s = await f.get('/backups/status');
    expect(s.json).toMatchObject({ stale: false, storage: 's3', scheduled: false, staleAfterHours: 26 }); // JOBS_ENABLED=false in tests: nothing is scheduled
    expect(JSON.stringify(s.json)).not.toContain('.dump');
  });

  it('[O08][A-27] restore rehearsal from S3 verifies the checksum chain, row counts and schema objects, even after the source changed', async () => {
    await f.createCustomer('Added after the S3 backup');
    const report = await svc.rehearse();
    expect(report.ok, JSON.stringify(report)).toBe(true);
    expect(report.storage).toBe('s3');
    expect(report.checks['checksum']).toMatchObject({ ok: true });
    expect(report.checks['checksum']!['storedWithObject']).toBe(report.checks['checksum']!['expected']);
    expect(report.checks['checksum']!['recordedInBackupRuns']).toBe(report.checks['checksum']!['expected']);
    expect(report.checks['rowCounts']).toMatchObject({ ok: true, mismatched: [] });
    expect(report.checks['schemaObjects']).toMatchObject({ ok: true });
    expect(await scratchDatabases()).toBe(0);
  });

  it('[O08][A-27] rehearsal refuses a dump altered in the bucket and cleans up', async () => {
    const res = await svc.runBackup();
    const key = `backups/${res.objectKey}`;
    const original = stub.objects.get(key)!.body;
    const bad = Buffer.from(original);
    bad[Math.floor(bad.length / 2)] = bad[Math.floor(bad.length / 2)]! ^ 0xff;
    stub.objects.get(key)!.body = bad;
    const report = await svc.rehearse(res.name);
    expect(report.ok).toBe(false);
    expect(report.error).toMatch(/checksum/);
    expect(await scratchDatabases()).toBe(0);
    stub.objects.get(key)!.body = original;
    expect((await svc.rehearse(res.name)).ok).toBe(true);
  });

  it('rehearsal catches a manifest or run record that disagrees with the stored dump', async () => {
    const res = await svc.runBackup();
    await pool.query(`update backup_runs set checksum_sha256 = $2 where object_key = $1`, [res.objectKey, 'f'.repeat(64)]);
    const report = await svc.rehearse(res.name);
    expect(report.ok).toBe(false);
    expect(report.checks['checksum']).toMatchObject({ ok: false, recordedInBackupRuns: 'f'.repeat(64) });
    await pool.query(`update backup_runs set checksum_sha256 = $2 where object_key = $1`, [res.objectKey, res.sha256]);
    expect((await svc.rehearse(res.name)).ok).toBe(true);
  });

  it('[O08][A-27] a failed S3 upload marks the run failed and leaves no manifest, so it is never listed as a backup', async () => {
    const before = stub.objects.size;
    const sizeBefore = (await pool.query(`select count(*)::int n from backup_runs where status = 'failed'`)).rows[0].n;
    stub.failNext = { method: 'PUT', status: 403 };
    await expect(svc.runBackup()).rejects.toThrow(/s3 request failed/);
    expect(stub.objects.size).toBe(before);
    expect((await pool.query(`select count(*)::int n from backup_runs where status = 'failed'`)).rows[0].n).toBe(sizeBefore + 1);
  });

  it('[O08][A-27] daily job: one per UTC day, runs through the durable queue, records the run, and drives stale detection', async () => {
    const scheduler = h.app.get(JobSchedulerService);
    const jobs = h.app.get(JobsService);
    clock.freeze(new Date('2032-05-10T00:05:00Z'));
    await scheduler.enqueueRecurring();
    await scheduler.enqueueRecurring();
    const rows = (await pool.query(`select state, dedupe_key from job_runs where kind = 'backup_daily'`)).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0].dedupe_key).toBe(`backup_daily:${Math.floor(Date.parse('2032-05-10T00:05:00Z') / 86_400_000)}`);
    await jobs.drain();
    const job = (await pool.query(`select state, payload from job_runs where kind = 'backup_daily'`)).rows[0];
    expect(job.state).toBe('succeeded');
    expect(job.payload.result).toMatchObject({ storage: 's3' });
    expect((await pool.query(`select count(*)::int n from backup_runs where status = 'succeeded'`)).rows[0].n).toBeGreaterThanOrEqual(4);

    // Fresh right after the run; stale once the newest success is older than the threshold.
    const dbNow = new Date((await pool.query(`select now() as n`)).rows[0].n as Date);
    clock.freeze(new Date(dbNow.getTime() + 25 * 3_600_000));
    expect((await f.get('/backups/status')).json).toMatchObject({ stale: false });
    clock.freeze(new Date(dbNow.getTime() + 27 * 3_600_000));
    const s = await f.get('/backups/status');
    expect(s.json.stale).toBe(true);
    expect(s.json.lastSuccessAgeHours).toBeGreaterThan(26);

    // Next UTC day enqueues again.
    clock.freeze(new Date('2032-05-11T00:05:00Z'));
    await scheduler.enqueueRecurring();
    expect((await pool.query(`select count(*)::int n from job_runs where kind = 'backup_daily'`)).rows[0].n).toBe(2);
    clock.freeze(null);
  });

  it('exports are written to and downloaded from the S3 adapter with the checksum verified', async () => {
    const jobs = h.app.get(JobsService);
    const res = await f.admin.post(`${f.base}/exports`, { type: 'customers', format: 'csv' }, idem());
    expect(res.status, JSON.stringify(res.json)).toBe(202);
    await jobs.drain();
    const done = (await f.get(`/exports/${res.json.id}`)).json;
    expect(done.status).toBe('succeeded');
    const key = [...stub.objects.keys()].find((k) => k.startsWith('exports/') && k.endsWith(`${res.json.id}.csv`))!;
    expect(key).toBeTruthy();
    expect(stub.objects.get(key)!.headers['x-amz-server-side-encryption']).toBe('aws:kms');
    const dl = await f.get(`/exports/${res.json.id}/download`);
    expect(dl.status).toBe(200);
    expect(Buffer.from(dl.json.contentBase64, 'base64').toString('utf8')).toContain('Added after the S3 backup');
    // Altered at rest: the download is refused.
    stub.objects.get(key)!.body = Buffer.from('tampered');
    expect((await f.get(`/exports/${res.json.id}/download`)).status).toBe(500);
  });
});

describe.skipIf(!haveTools)('local-storage backups, retention, disabled schedule and failing job', () => {
  let dir: string;
  let h: TestHarness;
  let pool: Pool;
  let clock: ClockService;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'bmz-bk-local-'));
    h = await startHarness({ BACKUP_DIR: dir, BACKUP_RETENTION_DAYS: '30', BACKUP_JOB_ENABLED: 'false' });
    await createFixture(h, 'bklocal', { stations: 1 });
    pool = new Pool({ connectionString: h.databaseUrl, max: 3 });
    clock = h.app.get(ClockService);
  });
  afterAll(async () => {
    clock?.freeze(null);
    await pool?.end();
    await h?.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('writes to the local adapter, rehearses it, and deletes backups older than the retention window', async () => {
    const svc = h.app.get(BackupService);
    clock.freeze(new Date(Date.now() - 40 * 86_400_000));
    const old = await svc.runBackup();
    expect(readdirSync(dir)).toContain(`${old.name}.manifest.json`);
    clock.freeze(null);
    const fresh = await svc.runBackup();
    expect(fresh.removedExpired).toBe(1);
    expect(readdirSync(dir).some((n) => n.startsWith(old.name))).toBe(false);
    expect(readdirSync(dir).filter((n) => n.startsWith(fresh.name))).toEqual(expect.arrayContaining([`${fresh.name}.dump`, `${fresh.name}.manifest.json`]));
    const report = await svc.rehearse();
    expect(report.ok, JSON.stringify(report)).toBe(true);
    expect(report.storage).toBe('local');
    // Local corruption is caught the same way.
    const dump = join(dir, `${fresh.name}.dump`);
    const buf = readFileSync(dump);
    buf[buf.length >> 1] = buf[buf.length >> 1]! ^ 0xff;
    writeFileSync(dump, buf);
    expect((await svc.rehearse()).ok).toBe(false);
  });

  it('BACKUP_JOB_ENABLED=false keeps the daily job out of the scheduler', async () => {
    const scheduler = h.app.get(JobSchedulerService);
    clock.freeze(new Date('2033-01-01T00:05:00Z'));
    await scheduler.enqueueRecurring();
    clock.freeze(null);
    expect((await pool.query(`select count(*)::int n from job_runs where kind = 'backup_daily'`)).rows[0].n).toBe(0);
  });

  it('[O08][A-27] a failing scheduled backup is retried by the queue, recorded as failed, and shown (redacted) in the status', async () => {
    const failing = await startHarness({ BACKUP_JOB_ENABLED: 'true', PG_BIN_DIR: join(dir, 'no-such-bin'), BACKUP_DIR: join(dir, 'failing') });
    try {
      const ff = await createFixture(failing, 'bkfail', { stations: 1 });
      const scheduler = failing.app.get(JobSchedulerService);
      await scheduler.enqueueRecurring();
      await failing.app.get(JobsService).drain();
      const p = new Pool({ connectionString: failing.databaseUrl, max: 2 });
      const job = (await p.query(`select state, attempts from job_runs where kind = 'backup_daily'`)).rows[0];
      expect(job).toMatchObject({ state: 'retry', attempts: 1 });
      expect((await p.query(`select status from backup_runs`)).rows).toEqual([{ status: 'failed' }]);
      await p.end();
      const s = await ff.get('/backups/status');
      expect(s.json).toMatchObject({ stale: true, lastSuccessAt: null, scheduled: false, failedSinceLastSuccess: 1 });
      expect(JSON.stringify(s.json)).not.toContain('no-such-bin');
    } finally {
      await failing.close();
    }
  });
});

describe.skipIf(!haveTools)('[U-10] configurable backup retention (default 30 days)', () => {
  let dir: string;
  let h: TestHarness;
  let pool: Pool;
  let clock: ClockService;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'bmz-bk-ret-'));
    h = await startHarness({ BACKUP_DIR: dir, BACKUP_RETENTION_DAYS: '7', BACKUP_JOB_ENABLED: 'false' });
    pool = new Pool({ connectionString: h.databaseUrl, max: 3 });
    clock = h.app.get(ClockService);
  });
  afterAll(async () => {
    clock?.freeze(null);
    await pool?.end();
    await h?.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('keeps backups inside the configured window, deletes older ones and records the matching retention_until', async () => {
    expect(h.config.backupRetentionDays).toBe(7);
    const svc = h.app.get(BackupService);
    clock.freeze(new Date(Date.now() - 10 * 86_400_000));
    const tooOld = await svc.runBackup();
    clock.freeze(new Date(Date.now() - 5 * 86_400_000));
    const recent = await svc.runBackup();
    expect(recent.removedExpired).toBe(0); // at that moment the first backup is only 5 days old
    clock.freeze(null);
    const fresh = await svc.runBackup();
    expect(fresh.removedExpired).toBe(1); // now the first is 10 days old (past 7); the 5 day old one stays
    const names = readdirSync(dir);
    expect(names.some((n) => n.startsWith(tooOld.name))).toBe(false);
    expect(names).toContain(`${recent.name}.manifest.json`);
    const run = (await pool.query(`select retention_until, started_at from backup_runs where status = 'succeeded' order by started_at desc limit 1`)).rows[0];
    const days = (new Date(run.retention_until).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.9);
    expect(days).toBeLessThan(7.1);
  });
});
