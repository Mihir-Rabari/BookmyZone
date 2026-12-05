import { Inject, Injectable, type OnApplicationBootstrap } from '@nestjs/common';
import { and, eq, lte, sql } from 'drizzle-orm';
import { TxService } from '../../common/db/tx';
import { ClockService } from '../../common/clock';
import { DB, type Database } from '../../db/db.module';
import { jobRuns } from '../../db/schema';
import { BookingChangesService } from '../bookings/booking-changes.service';
import { BookingsService } from '../bookings/bookings.service';
import { LoyaltyLedgerService } from '../loyalty/loyalty-ledger.service';
import { MembershipReminderService } from '../memberships/membership-reminder.service';
import { PaymentsService } from '../payments/payments.service';
import { JobsService } from './jobs.service';

export const JOB_KINDS = {
  holdExpiry: 'hold_expiry',
  showupSweep: 'showup_sweep',
  paymentReconcile: 'payment_reconcile',
  rewardExpiry: 'reward_expiry',
  jobsGc: 'jobs_gc',
  backupDaily: 'backup_daily',
  autopayRenewal: 'autopay_renewal',
  reportDaily: 'report_daily',
  membershipExpiry: 'membership_expiry_reminders',
} as const;

/** Binds the existing idempotent service methods to the durable queue. Each re-checks state under its own locks. */
@Injectable()
export class JobHandlersService implements OnApplicationBootstrap {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly jobs: JobsService,
    private readonly txs: TxService,
    private readonly clock: ClockService,
    private readonly bookings: BookingsService,
    private readonly changes: BookingChangesService,
    private readonly payments: PaymentsService,
    private readonly ledger: LoyaltyLedgerService,
    private readonly membershipReminders: MembershipReminderService,
  ) {}

  onApplicationBootstrap(): void {
    this.jobs.register(JOB_KINDS.holdExpiry, async () => ({ expired: await this.txs.run((tx) => this.bookings.expireDueHolds(tx, null)) }));
    this.jobs.register(JOB_KINDS.showupSweep, async () => ({ expired: await this.changes.sweepShowups() }));
    this.jobs.register(JOB_KINDS.paymentReconcile, async () => ({ ...(await this.payments.reconcile()) }));
    this.jobs.register(JOB_KINDS.membershipExpiry, async () => ({ ...(await this.membershipReminders.sync(null)) }));
    this.jobs.register(JOB_KINDS.rewardExpiry, () => this.expireRewards());
    this.jobs.register(JOB_KINDS.jobsGc, async () => {
      const cutoff = new Date(this.clock.now().getTime() - 14 * 86_400_000);
      const r = await this.db.delete(jobRuns).where(and(eq(jobRuns.state, 'succeeded'), lte(jobRuns.updatedAt, cutoff))).returning({ id: jobRuns.id });
      return { deleted: r.length };
    });
  }

  /** Expires reward grants whose balance is still positive after their expiry instant, one customer per transaction. */
  async expireRewards(limit = 500): Promise<{ customers: number; minutes: number }> {
    const now = this.clock.now();
    const due = await this.db.execute(sql`
      select g.venue_id, g.customer_id
      from reward_grants g
      where g.expires_at <= ${now}
        and (select coalesce(sum(l.minutes_delta), 0) from benefit_ledger l where l.grant_id = g.id) > 0
      group by g.venue_id, g.customer_id order by g.venue_id, g.customer_id limit ${limit}`);
    let minutes = 0;
    const rows = due.rows as { venue_id: string; customer_id: string }[];
    for (const d of rows) {
      minutes += await this.txs.run(async (tx) => {
        const grants = await this.ledger.lockGrants(tx, d.venue_id, d.customer_id);
        return this.ledger.expireDue(tx, d.venue_id, d.customer_id, grants, now);
      });
    }
    return { customers: rows.length, minutes };
  }
}

