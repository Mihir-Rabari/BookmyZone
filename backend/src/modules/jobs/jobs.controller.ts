import { Controller, Get, Req } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { Inject } from '@nestjs/common';
import type { AdminRequest } from '../../common/auth/principal';
import { ClockService } from '../../common/clock';
import { Doc } from '../../common/http/doc';
import { DB, type Database } from '../../db/db.module';
import { JobsService } from './jobs.service';

const STALE_AFTER_HOURS = 26;

@Controller('venues/:venueId')
export class JobsController {
  constructor(private readonly jobs: JobsService, @Inject(DB) private readonly db: Database, private readonly clock: ClockService) {}

  @Get('jobs/status') @Doc('getJobStatus')
  jobStatus() { return this.jobs.status(); }

  /** Redacted: no object keys, no error text, only a short checksum prefix. */
  @Get('backups/status') @Doc('getBackupStatus')
  async backupStatus(@Req() _req: AdminRequest) {
    const rows = await this.db.execute(sql`
      select status::text as status, started_at, finished_at, size_bytes::text as size_bytes, retention_until, left(checksum_sha256, 12) as checksum_prefix, (last_error is not null) as has_error
      from backup_runs order by started_at desc limit 5`);
    const runs = (rows.rows as { status: string; started_at: Date; finished_at: Date | null; size_bytes: string | null; retention_until: Date | null; checksum_prefix: string | null; has_error: boolean }[]).map((r) => ({
      status: r.status, startedAt: new Date(r.started_at).toISOString(), finishedAt: r.finished_at ? new Date(r.finished_at).toISOString() : null,
      sizeBytes: r.size_bytes, retentionUntil: r.retention_until ? new Date(r.retention_until).toISOString() : null, checksumPrefix: r.checksum_prefix, failed: r.has_error,
    }));
    const last = runs.find((r) => r.status === 'succeeded');
    const ageHours = last?.finishedAt ? (this.clock.now().getTime() - Date.parse(last.finishedAt)) / 3_600_000 : null;
    return { lastSuccessAt: last?.finishedAt ?? null, lastSuccessAgeHours: ageHours === null ? null : Math.round(ageHours * 10) / 10, stale: ageHours === null || ageHours > STALE_AFTER_HOURS, recent: runs };
  }
}
