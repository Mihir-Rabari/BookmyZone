import { Injectable, type OnApplicationBootstrap } from '@nestjs/common';
import { JOB_KINDS } from '../jobs/job-handlers.service';
import { JobsService } from '../jobs/jobs.service';
import { AutopayService } from './autopay.service';

/** Binds the autopay renewal to the durable job queue. Scheduling lives in JobSchedulerService (CADENCE). */
@Injectable()
export class AutopayJobService implements OnApplicationBootstrap {
  constructor(private readonly jobs: JobsService, private readonly autopay: AutopayService) {}

  onApplicationBootstrap(): void {
    this.jobs.register(JOB_KINDS.autopayRenewal, async () => ({ ...(await this.autopay.runDue()) }));
  }
}
