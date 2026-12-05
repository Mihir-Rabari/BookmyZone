import { Injectable, type OnApplicationBootstrap } from '@nestjs/common';
import { JOB_KINDS } from '../jobs/job-handlers.service';
import { JobsService } from '../jobs/jobs.service';
import { BackupService } from './backup.service';

/** Binds the daily backup to the in-app durable job queue. Scheduling lives in JobSchedulerService (CADENCE). */
@Injectable()
export class BackupJobService implements OnApplicationBootstrap {
  constructor(private readonly jobs: JobsService, private readonly backups: BackupService) {}

  onApplicationBootstrap(): void {
    // Failure throws, so the queue retries with backoff; backup_runs keeps one row per attempt.
    this.jobs.register(JOB_KINDS.backupDaily, async () => {
      const r = await this.backups.runBackup();
      return { name: r.name, sizeBytes: r.sizeBytes, storage: r.storage, removedExpired: r.removedExpired };
    });
  }
}
