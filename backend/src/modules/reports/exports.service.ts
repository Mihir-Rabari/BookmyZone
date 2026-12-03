import { Inject, Injectable, type OnApplicationBootstrap } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { and, eq, lt, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { VenueScope } from '../../common/auth/principal';
import { ClockService } from '../../common/clock';
import type { Tx } from '../../common/db/tx';
import { AppException } from '../../common/errors/app-exception';
import { addDays, localParts } from '../../common/time';
import { parseInput } from '../../common/zod-body';
import { APP_CONFIG, type AppConfig } from '../../config/configuration';
import { DB, type Database } from '../../db/db.module';
import { exportRuns } from '../../db/schema';
import { EXPORT_STORAGE, StorageError, type ObjectStorage } from '../../integrations/storage/object-storage';
import { AuditService } from '../audit/audit.service';
import { JobsService } from '../jobs/jobs.service';
import { EXPORT_TYPES, MAX_EXPORT_ROWS, loadDataset, type ExportType } from './export-datasets';
import { toCsv, toXlsx } from './export-format';
import { dateRange, localDate } from './reports.service';

export const EXPORT_JOB = 'export_generate';
export const EXPORT_CLEANUP_JOB = 'export_cleanup';
const TIME_BASED = new Set<ExportType>(['bookings', 'sessions', 'memberships', 'loyalty', 'payments', 'expenses', 'occupancy', 'closings']);
const CONTENT_TYPE = { csv: 'text/csv; charset=utf-8', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' } as const;

const createBody = z.strictObject({
  type: z.enum(EXPORT_TYPES), format: z.enum(['csv', 'xlsx']),
  filters: z.strictObject({ from: localDate.optional(), to: localDate.optional() }).optional(),
});

type Run = typeof exportRuns.$inferSelect;

@Injectable()
export class ExportsService implements OnApplicationBootstrap {
  constructor(
    @Inject(DB) private readonly db: Database, @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(EXPORT_STORAGE) private readonly storage: ObjectStorage,
    private readonly jobs: JobsService, private readonly audit: AuditService, private readonly clock: ClockService,
  ) {}

  onApplicationBootstrap(): void {
    this.jobs.register(EXPORT_JOB, (p) => this.generate(String(p['exportId'])));
    this.jobs.register(EXPORT_CLEANUP_JOB, () => this.cleanup());
  }

  private out(r: Run) {
    return {
      id: r.id, type: r.exportType, format: r.format, status: r.status, filters: r.filters, rowCount: r.rowCount, checksumSha256: r.checksum,
      expiresAt: r.expiresAt?.toISOString() ?? null, createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString(),
    };
  }

  /** Records the request, enqueues the generation job and audits, all in the caller's transaction. */
  async create(tx: Tx, venue: VenueScope, actor: string, raw: unknown) {
    const b = parseInput(createBody, raw);
    let filters: { from?: string; to?: string } = {};
    if (TIME_BASED.has(b.type)) {
      const today = localParts(this.clock.now(), venue.timezone).date;
      const r = dateRange(venue, b.filters?.from ?? addDays(today, -30), b.filters?.to ?? today);
      filters = { from: r.fromDate, to: r.toDate };
    }
    const [row] = await tx.insert(exportRuns).values({ orgId: venue.orgId, venueId: venue.id, exportType: b.type, format: b.format, filters, actorUserId: actor }).returning();
    await this.jobs.enqueue(EXPORT_JOB, row!.id, { exportId: row!.id }, { tx });
    await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'export.requested', entityType: 'export', entityId: row!.id, after: { type: b.type, format: b.format, filters } }, tx);
    return this.out(row!);
  }

  private async load(venue: VenueScope, id: string): Promise<Run> {
    const [r] = await this.db.select().from(exportRuns).where(and(eq(exportRuns.venueId, venue.id), eq(exportRuns.id, id))).limit(1);
    if (!r) throw new AppException('NOT_FOUND', 'Export not found');
    return r;
  }

  async get(venue: VenueScope, id: string) {
    return this.out(await this.load(venue, id));
  }

  async download(venue: VenueScope, actor: string, id: string) {
    const r = await this.load(venue, id);
    if (r.status !== 'succeeded' || !r.objectKey) throw new AppException('INVALID_TRANSITION', `Export is ${r.status}; it can be downloaded once it has succeeded`);
    if (r.expiresAt && r.expiresAt <= this.clock.now()) throw new AppException('NOT_FOUND', 'Export has expired; create a new one');
    let data: Buffer;
    try {
      data = await this.storage.getBuffer(r.objectKey);
    } catch (err) {
      if (err instanceof StorageError && err.code === 'integrity') throw new AppException('INTERNAL_ERROR', 'Export file failed its integrity check');
      throw new AppException('NOT_FOUND', 'Export file is no longer available; create a new one');
    }
    if (createHash('sha256').update(data).digest('hex') !== r.checksum) throw new AppException('INTERNAL_ERROR', 'Export file failed its integrity check');
    await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'export.downloaded', entityType: 'export', entityId: r.id, after: { type: r.exportType, rowCount: r.rowCount } });
    return {
      id: r.id, filename: `${r.exportType}-${r.id.slice(0, 8)}.${r.format}`, contentType: CONTENT_TYPE[r.format as 'csv' | 'xlsx'], sizeBytes: data.length,
      checksumSha256: r.checksum, expiresAt: r.expiresAt?.toISOString() ?? null, contentBase64: data.toString('base64'),
    };
  }

  /** Idempotent job body: a succeeded export is never regenerated, and the file is written atomically. */
  async generate(id: string): Promise<Record<string, unknown>> {
    const [r] = await this.db.select().from(exportRuns).where(eq(exportRuns.id, id)).limit(1);
    if (!r) return { skipped: 'missing' };
    if (r.status === 'succeeded' || r.status === 'failed') return { skipped: r.status };
    const [venue] = await this.db.execute(sql`select timezone from venues where id = ${r.venueId}`).then((x) => x.rows as { timezone: string }[]);
    const f = r.filters as { from?: string; to?: string };
    const tz = venue!.timezone;
    const vs = { id: r.venueId, orgId: r.orgId, timezone: tz, currency: 'INR' };
    const range = f.from && f.to ? dateRange(vs, f.from, f.to) : null;
    await this.db.update(exportRuns).set({ status: 'running', updatedAt: this.clock.now() }).where(eq(exportRuns.id, id));
    const ds = await loadDataset(this.db, r.exportType as ExportType, {
      venueId: r.venueId, timezone: tz, from: range?.from ?? new Date(0), to: range?.to ?? new Date(8.64e15), fromDate: range?.fromDate ?? '1970-01-01', toDate: range?.toDate ?? '9999-12-31',
    });
    if (ds.rows.length > MAX_EXPORT_ROWS) {
      await this.db.update(exportRuns).set({ status: 'failed', filters: { ...f, error: 'row_limit_exceeded' }, updatedAt: this.clock.now() }).where(eq(exportRuns.id, id));
      return { failed: 'row_limit_exceeded' };
    }
    const file = r.format === 'xlsx' ? toXlsx(ds.columns, ds.rows, r.exportType) : toCsv(ds.columns, ds.rows);
    const key = `${r.venueId}/${r.id}.${r.format}`;
    const data = Buffer.from(file);
    const sha256 = createHash('sha256').update(data).digest('hex');
    await this.storage.put(key, { data }, { sha256, contentType: CONTENT_TYPE[r.format as 'csv' | 'xlsx'] });
    const now = this.clock.now();
    await this.db.update(exportRuns).set({
      status: 'succeeded', objectKey: key, checksum: sha256, rowCount: ds.rows.length,
      expiresAt: new Date(now.getTime() + this.config.exportTtlHours * 3_600_000), updatedAt: now,
    }).where(eq(exportRuns.id, id));
    return { rows: ds.rows.length, bytes: file.length };
  }

  /** Removes expired files; the row stays as the audit trail. */
  async cleanup(): Promise<Record<string, unknown>> {
    const due = await this.db.select().from(exportRuns).where(and(eq(exportRuns.status, 'succeeded'), lt(exportRuns.expiresAt, this.clock.now()), sql`${exportRuns.objectKey} is not null`)).limit(200);
    for (const r of due) {
      await this.storage.delete(r.objectKey!);
      await this.db.update(exportRuns).set({ objectKey: null, updatedAt: this.clock.now() }).where(eq(exportRuns.id, r.id));
    }
    return { removed: due.length };
  }
}
