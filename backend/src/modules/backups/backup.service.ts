import { Inject, Injectable, Optional } from '@nestjs/common';
import { DB_CREDENTIALS, type DatabaseCredentials } from '../../db/db-credentials';
import { spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { Client } from 'pg';
import { ClockService } from '../../common/clock';
import { APP_CONFIG, type AppConfig } from '../../config/configuration';
import { BACKUP_STORAGE, type ObjectStorage } from '../../integrations/storage/object-storage';

export interface Fingerprint {
  counts: Record<string, number>;
  objects: { tables: number; indexes: number; triggers: number; constraints: number; extensions: string[] };
}

export interface BackupManifest extends Fingerprint {
  name: string;
  createdAt: string;
  serverVersion: string;
  dumpTool: string;
  sha256: string;
  sizeBytes: number;
  durationMs: number;
}

export interface BackupResult { runId: string; name: string; objectKey: string; sha256: string; sizeBytes: number; storage: 'local' | 's3'; removedExpired: number }

export interface RehearsalReport {
  backup: string;
  storage: 'local' | 's3';
  scratchDatabase: string;
  checks: Record<string, { ok: boolean } & Record<string, unknown>>;
  restoreDurationMs?: number;
  error?: string;
  cleanupError?: string;
  ok: boolean;
}

const MANIFEST_SUFFIX = '.manifest.json';
const DUMP_SUFFIX = '.dump';

/**
 * Logical backup of the whole database (pg_dump custom format from one exported snapshot) written through the
 * ObjectStorage port, plus a manifest with exact row counts and a SHA-256 of the dump. The checksum is stored in
 * three places (manifest object, object metadata, `backup_runs`) and all of them are compared on restore rehearsal.
 * Plain class on purpose: the CLI (`dist/cli/backup.js`) builds it without the Nest container.
 */
@Injectable()
export class BackupService {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(BACKUP_STORAGE) private readonly storage: ObjectStorage,
    private readonly clock: ClockService,
    @Optional() @Inject(DB_CREDENTIALS) private readonly credentials?: DatabaseCredentials,
  ) {}

  /** DATABASE_URL with the password as it is right now (it can be rotated while the process runs). */
  private currentUrl(): Promise<string> { return this.credentials ? this.credentials.url() : Promise.resolve(this.config.databaseUrl); }

  private tool(name: string): string {
    return this.config.pgBinDir ? join(this.config.pgBinDir, name) : name;
  }

  private pgEnv(url: string, database?: string): NodeJS.ProcessEnv {
    const u = new URL(url);
    const env: NodeJS.ProcessEnv = { ...process.env };
    if (this.config.pgBinDir) env['LD_LIBRARY_PATH'] = [this.config.pgBinDir, process.env['LD_LIBRARY_PATH']].filter(Boolean).join(delimiter);
    env['PGHOST'] = u.hostname;
    env['PGPORT'] = u.port || '5432';
    env['PGUSER'] = decodeURIComponent(u.username);
    env['PGPASSWORD'] = decodeURIComponent(u.password);
    env['PGDATABASE'] = database ?? decodeURIComponent(u.pathname.slice(1));
    const mode = u.searchParams.get('sslmode');
    if (mode) env['PGSSLMODE'] = mode;
    return env;
  }

  async runBackup(): Promise<BackupResult> {
    const url = await this.currentUrl();
    const started = Date.now();
    const runId = randomUUID();
    const stamp = this.clock.now().toISOString().replace(/[:.]/g, '-');
    const name = `bmz-${stamp}-${randomUUID().slice(0, 8)}`;
    const control = new Client({ connectionString: url });
    const snap = new Client({ connectionString: url });
    await control.connect();
    const work = await mkdtemp(join(tmpdir(), 'bmz-backup-'));
    let snapOpen = false;
    try {
      await control.query(`insert into backup_runs (id, status) values ($1, 'running')`, [runId]);
      try {
        await snap.connect();
        await snap.query('begin isolation level repeatable read read only');
        snapOpen = true;
        const snapshot = ((await snap.query('select pg_export_snapshot() as s')).rows[0] as { s: string }).s;
        const fp = await fingerprint(snap);
        const serverVersion = ((await snap.query('show server_version')).rows[0] as { server_version: string }).server_version;
        const file = join(work, `${name}${DUMP_SUFFIX}`);
        await exec(this.tool('pg_dump'), ['--format=custom', '--no-owner', '--no-privileges', `--snapshot=${snapshot}`, '--file', file], this.pgEnv(url));
        await snap.query('commit');
        snapOpen = false;
        const sha256 = await sha256File(file);
        const sizeBytes = (await stat(file)).size;
        const dumpTool = (await exec(this.tool('pg_dump'), ['--version'], this.pgEnv(url))).trim();
        const manifest: BackupManifest = { name, createdAt: this.clock.now().toISOString(), serverVersion, dumpTool, sha256, sizeBytes, durationMs: Date.now() - started, ...fp };
        const dumpKey = `${name}${DUMP_SUFFIX}`;
        await this.storage.put(dumpKey, { path: file }, { sha256, contentType: 'application/octet-stream' });
        const head = await this.storage.head(dumpKey);
        if (!head || head.size !== sizeBytes || (head.sha256 !== null && head.sha256 !== sha256)) throw new Error('stored backup failed post-upload verification');
        const manifestBytes = Buffer.from(JSON.stringify(manifest, null, 2));
        await this.storage.put(`${name}${MANIFEST_SUFFIX}`, { data: manifestBytes }, { sha256: createHash('sha256').update(manifestBytes).digest('hex'), contentType: 'application/json' });
        await control.query(
          `update backup_runs set status = 'succeeded', finished_at = now(), object_key = $2, checksum_sha256 = $3, size_bytes = $4, retention_until = now() + ($5 || ' days')::interval, updated_at = now() where id = $1`,
          [runId, dumpKey, sha256, sizeBytes, String(this.config.backupRetentionDays)],
        );
        const removedExpired = await this.applyRetention(name);
        return { runId, name, objectKey: dumpKey, sha256, sizeBytes, storage: this.storage.kind, removedExpired };
      } catch (err) {
        if (snapOpen) await snap.query('rollback').catch(() => undefined);
        await control.query(`update backup_runs set status = 'failed', finished_at = now(), last_error = $2, updated_at = now() where id = $1`, [runId, String((err as Error).message).slice(0, 500)]).catch(() => undefined);
        throw err;
      }
    } finally {
      await snap.end().catch(() => undefined);
      await control.end().catch(() => undefined);
      await rm(work, { recursive: true, force: true });
    }
  }

  /** Deletes backups whose manifest is older than the retention window. The backup just written is never touched. */
  private async applyRetention(keep: string): Promise<number> {
    let removed = 0;
    const cutoff = this.clock.now().getTime() - this.config.backupRetentionDays * 86_400_000;
    for (const key of await this.storage.list('bmz-')) {
      if (!key.endsWith(MANIFEST_SUFFIX) || key.startsWith(keep)) continue;
      const m = JSON.parse((await this.storage.getBuffer(key)).toString('utf8')) as BackupManifest;
      if (Date.parse(m.createdAt) < cutoff) {
        await this.storage.delete(`${m.name}${DUMP_SUFFIX}`);
        await this.storage.delete(key);
        removed++;
      }
    }
    return removed;
  }

  /** Newest backup name in storage, or null. Names embed an ISO timestamp, so lexical order is chronological. */
  async latestBackupName(): Promise<string | null> {
    const names = (await this.storage.list('bmz-')).filter((k) => k.endsWith(MANIFEST_SUFFIX)).map((k) => k.slice(0, -MANIFEST_SUFFIX.length)).sort();
    return names.at(-1) ?? null;
  }

  /**
   * Restores a backup into a scratch database on the same server, verifies the checksum chain and compares exact
   * row counts and schema object counts with the manifest, then drops the scratch database.
   */
  async rehearse(name?: string): Promise<RehearsalReport> {
    const target = name ?? (await this.latestBackupName());
    if (!target) throw new Error('no backups found in storage');
    const url = await this.currentUrl();
    const scratch = `bmz_rehearsal_${randomBytes(4).toString('hex')}`;
    const report: RehearsalReport = { backup: target, storage: this.storage.kind, scratchDatabase: scratch, checks: {}, ok: false };
    const work = await mkdtemp(join(tmpdir(), 'bmz-rehearsal-'));
    const admin = new Client({ connectionString: url });
    await admin.connect();
    let restored: Client | null = null;
    try {
      const manifest = JSON.parse((await this.storage.getBuffer(`${target}${MANIFEST_SUFFIX}`)).toString('utf8')) as BackupManifest;
      const dumpKey = `${target}${DUMP_SUFFIX}`;
      const file = join(work, dumpKey);
      await this.storage.getToFile(dumpKey, file);
      const actual = await sha256File(file);
      const head = await this.storage.head(dumpKey);
      const recorded = (await admin.query(`select checksum_sha256 from backup_runs where object_key = $1 and status = 'succeeded' order by started_at desc limit 1`, [dumpKey])).rows[0] as { checksum_sha256: string } | undefined;
      report.checks['checksum'] = {
        expected: manifest.sha256, actual,
        storedWithObject: head?.sha256 ?? null, recordedInBackupRuns: recorded?.checksum_sha256 ?? null,
        ok: actual === manifest.sha256 && (head?.sha256 == null || head.sha256 === actual) && (recorded === undefined || recorded.checksum_sha256 === actual),
      };
      if (!report.checks['checksum']!.ok) throw new Error('checksum verification failed; backup not restored');
      await admin.query(`create database ${scratch}`);
      const t0 = Date.now();
      await exec(this.tool('pg_restore'), ['--no-owner', '--no-privileges', '--exit-on-error', '--dbname', scratch, file], this.pgEnv(url, scratch));
      report.restoreDurationMs = Date.now() - t0;
      const u = new URL(url);
      u.pathname = `/${scratch}`;
      restored = new Client({ connectionString: u.toString() });
      await restored.connect();
      const fp = await fingerprint(restored);
      const mismatched: { table: string; backup: number | null; restored: number | null }[] = [];
      for (const k of new Set([...Object.keys(manifest.counts), ...Object.keys(fp.counts)])) {
        if (manifest.counts[k] !== fp.counts[k]) mismatched.push({ table: k, backup: manifest.counts[k] ?? null, restored: fp.counts[k] ?? null });
      }
      report.checks['rowCounts'] = { tables: Object.keys(manifest.counts).length, totalRows: Object.values(fp.counts).reduce((a, b) => a + b, 0), mismatched, ok: mismatched.length === 0 };
      report.checks['schemaObjects'] = { backup: manifest.objects, restored: fp.objects, ok: JSON.stringify(manifest.objects) === JSON.stringify(fp.objects) };
      report.ok = Object.values(report.checks).every((c) => c.ok);
    } catch (err) {
      report.error = String((err as Error).message).slice(0, 800);
    } finally {
      await restored?.end().catch(() => undefined);
      await admin.query(`drop database if exists ${scratch} with (force)`).catch((e: Error) => { report.cleanupError = e.message; });
      await admin.end().catch(() => undefined);
      await rm(work, { recursive: true, force: true });
    }
    return report;
  }
}

/** Exact row counts for every user table plus index/trigger/constraint totals (the restore oracle). */
export async function fingerprint(client: Client): Promise<Fingerprint> {
  const tables = (await client.query(
    `select n.nspname as schema, c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where c.relkind in ('r','p') and n.nspname not in ('pg_catalog','information_schema') and n.nspname not like 'pg_toast%' order by 1, 2`,
  )).rows as { schema: string; name: string }[];
  const counts: Record<string, number> = {};
  for (const t of tables) {
    const q = `"${t.schema.replace(/"/g, '""')}"."${t.name.replace(/"/g, '""')}"`;
    counts[`${t.schema}.${t.name}`] = Number(((await client.query(`select count(*) as n from ${q}`)).rows[0] as { n: string }).n);
  }
  const one = async (sql: string): Promise<number> => Number(((await client.query(sql)).rows[0] as { n: string }).n);
  return {
    counts,
    objects: {
      tables: tables.length,
      indexes: await one(`select count(*) as n from pg_indexes where schemaname = 'public'`),
      triggers: await one(`select count(*) as n from pg_trigger where not tgisinternal`),
      constraints: await one(`select count(*) as n from pg_constraint c join pg_namespace n on n.oid = c.connamespace where n.nspname = 'public'`),
      extensions: ((await client.query(`select extname from pg_extension order by 1`)).rows as { extname: string }[]).map((r) => r.extname),
    },
  };
}

function exec(cmd: string, args: string[], env: NodeJS.ProcessEnv): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    p.stdout.on('data', (d: Buffer) => (out += d));
    p.stderr.on('data', (d: Buffer) => (err += d));
    p.on('error', (e) => reject(new Error(`cannot run ${cmd.split('/').pop()}: ${e.message}`)));
    p.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(`${cmd.split('/').pop()} exited ${code}: ${err.trim().slice(0, 500)}`))));
  });
}

function sha256File(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash('sha256');
    createReadStream(path).on('data', (d) => h.update(d)).on('error', reject).on('end', () => resolve(h.digest('hex')));
  });
}

