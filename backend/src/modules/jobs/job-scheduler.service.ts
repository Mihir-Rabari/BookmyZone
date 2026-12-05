import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { ClockService } from '../../common/clock';
import { APP_CONFIG, type AppConfig } from '../../config/configuration';
import { JOB_KINDS } from './job-handlers.service';
import { JobsService } from './jobs.service';

/** Cadence per background-jobs.md (seconds). Dedupe key = kind + time bucket, so replicas and restarts enqueue one job per bucket. */
export const CADENCE: { kind: string; everySeconds: number; needsGateway?: boolean; needsBackupEnabled?: boolean }[] = [
  { kind: JOB_KINDS.holdExpiry, everySeconds: 30 },
  { kind: JOB_KINDS.showupSweep, everySeconds: 30 },
  { kind: JOB_KINDS.paymentReconcile, everySeconds: 300, needsGateway: true },
  { kind: JOB_KINDS.rewardExpiry, everySeconds: 3600 },
  { kind: JOB_KINDS.jobsGc, everySeconds: 86_400 },
  { kind: 'export_cleanup', everySeconds: 3600 },
  /** One bucket per UTC day: the first tick after 00:00 UTC enqueues it; restarts and replicas dedupe on the bucket. */
  { kind: JOB_KINDS.backupDaily, everySeconds: 86_400, needsBackupEnabled: true },
  /** Autopay renewals (U-3 default): charges consented, due memberships; one charge per source term and period, so repeats are harmless. */
  { kind: JOB_KINDS.autopayRenewal, everySeconds: 900, needsGateway: true },
  /** Daily reports: the handler works out which venue business dates are closed and idempotently persists a run or a revision for each. */
  { kind: JOB_KINDS.reportDaily, everySeconds: 3600 },
  /** Membership expiry reminders (Attention cases); hourly so the case exists early on the expiry day, idempotent per membership. */
  { kind: JOB_KINDS.membershipExpiry, everySeconds: 3600 },
];

@Injectable()
export class JobSchedulerService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('JobScheduler');
  private timer: NodeJS.Timeout | null = null;
  private current: Promise<void> | null = null;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig, private readonly jobs: JobsService, private readonly clock: ClockService) {}

  onApplicationBootstrap(): void {
    if (!this.config.jobsEnabled) return;
    this.timer = setInterval(() => void this.tick(), this.config.jobTickSeconds * 1000);
    this.timer.unref();
    void this.tick();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.current;
  }

  /** Gateway reconciliation is skipped where the mock gateway is refused (production without a real provider). */
  private gatewayUsable(): boolean {
    return !(this.config.nodeEnv === 'production' && this.config.paymentProvider === 'mock');
  }

  /** Enqueues the due recurring jobs and drains the queue. Safe to call concurrently; overlapping calls are skipped. */
  async tick(): Promise<void> {
    if (this.current) return this.current;
    this.current = (async () => {
      try {
        await this.enqueueRecurring();
        await this.jobs.drain();
      } catch (err) {
        this.logger.error(`tick failed: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        this.current = null;
      }
    })();
    return this.current;
  }

  async enqueueRecurring(): Promise<number> {
    const now = this.clock.now().getTime();
    let n = 0;
    for (const c of CADENCE) {
      if (c.needsGateway && !this.gatewayUsable()) continue;
      if (c.needsBackupEnabled && !this.config.backupJobEnabled) continue;
      const bucket = Math.floor(now / (c.everySeconds * 1000));
      if (await this.jobs.enqueue(c.kind, `${c.kind}:${bucket}`)) n++;
    }
    return n;
  }
}
