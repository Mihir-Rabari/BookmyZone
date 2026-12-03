import { Module } from '@nestjs/common';
import { JobsModule } from '../jobs/jobs.module';
import { BackupJobService } from './backup-job.service';
import { BackupService } from './backup.service';

@Module({ imports: [JobsModule], providers: [BackupService, BackupJobService], exports: [BackupService] })
export class BackupsModule {}
