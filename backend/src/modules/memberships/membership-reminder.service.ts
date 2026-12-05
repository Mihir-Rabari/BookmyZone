import { Inject, Injectable } from '@nestjs/common';
import { and, eq, gt, inArray, isNotNull, lte, sql } from 'drizzle-orm';
import { ClockService } from '../../common/clock';
import { DB, type Database } from '../../db/db.module';
import { APP_CONFIG, type AppConfig } from '../../config/configuration';
import { attentionCases, customerMemberships, customers, membershipVersions, venues } from '../../db/schema';
import { localDayEnd } from './expiry-window';

/**
 * Renewals are not automatic: a membership ending inside the reminder window (default: today) gets one open
 * `membership_expiring` Attention case. The case is resolved when the term is renewed, cancelled or has ended.
 * Idempotent; runs from the daily job and on every Attention list read.
 */
@Injectable()
export class MembershipReminderService {
  constructor(@Inject(DB) private readonly db: Database, private readonly clock: ClockService, @Inject(APP_CONFIG) private readonly config: AppConfig) {}

  async sync(venueId: string | null): Promise<{ opened: number; resolved: number }> {
    const now = this.clock.now();
    const vs = await this.db.select({ id: venues.id, timezone: venues.timezone }).from(venues).where(venueId ? eq(venues.id, venueId) : undefined);
    let opened = 0;
    let resolved = 0;
    for (const v of vs) {
      const windowEnd = localDayEnd(now, v.timezone, this.config.membershipExpiryReminderDays);
      const due = await this.db.select({ id: customerMemberships.id, customerName: customers.displayName, endsAt: customerMemberships.endsAt }).from(customerMemberships)
        .innerJoin(customers, and(eq(customers.venueId, customerMemberships.venueId), eq(customers.id, customerMemberships.customerId)))
        .where(and(eq(customerMemberships.venueId, v.id), eq(customerMemberships.isDefaultPlan, false), inArray(customerMemberships.state, ['upcoming', 'active']), isNotNull(customerMemberships.endsAt), gt(customerMemberships.endsAt, now), lte(customerMemberships.endsAt, windowEnd)));
      for (const m of due) {
        if (await this.renewed(m.id)) continue;
        const r = await this.db.insert(attentionCases).values({ venueId: v.id, membershipId: m.id, kind: 'membership_expiring', dedupeKey: `membership_expiring:${m.id}`, reason: `${m.customerName}'s membership ends ${m.endsAt!.toISOString()}; ask them to renew` }).onConflictDoNothing().returning({ id: attentionCases.id });
        opened += r.length;
      }
      const open = await this.db.select({ id: attentionCases.id, membershipId: attentionCases.membershipId }).from(attentionCases)
        .where(and(eq(attentionCases.venueId, v.id), eq(attentionCases.kind, 'membership_expiring'), eq(attentionCases.state, 'open')));
      for (const c of open) {
        const [m] = await this.db.select().from(customerMemberships).where(eq(customerMemberships.id, c.membershipId!)).limit(1);
        const reason = !m || m.state === 'cancelled' ? 'cancelled' : m.endsAt && m.endsAt <= now ? 'expired' : (await this.renewed(m.id)) ? 'renewed' : null;
        if (!reason) continue;
        const u = await this.db.update(attentionCases).set({ state: 'resolved', resolution: reason, resolvedAt: now, version: sql`${attentionCases.version} + 1`, updatedAt: now }).where(and(eq(attentionCases.id, c.id), eq(attentionCases.state, 'open'))).returning({ id: attentionCases.id });
        resolved += u.length;
      }
    }
    return { opened, resolved };
  }

  /** A later (or concurrent) paid term of the same plan for the same customer starts at or after this term's end. */
  private async renewed(membershipId: string): Promise<boolean> {
    const [m] = await this.db.select({ customerId: customerMemberships.customerId, endsAt: customerMemberships.endsAt, versionId: customerMemberships.versionId, venueId: customerMemberships.venueId }).from(customerMemberships).where(eq(customerMemberships.id, membershipId)).limit(1);
    if (!m?.endsAt) return false;
    const [cur] = await this.db.select({ planId: membershipVersions.planId }).from(membershipVersions).where(eq(membershipVersions.id, m.versionId)).limit(1);
    const next = await this.db.select({ id: customerMemberships.id }).from(customerMemberships).innerJoin(membershipVersions, eq(membershipVersions.id, customerMemberships.versionId))
      .where(and(eq(customerMemberships.venueId, m.venueId), eq(customerMemberships.customerId, m.customerId), eq(membershipVersions.planId, cur!.planId), inArray(customerMemberships.state, ['upcoming', 'active', 'pending_payment']), gt(customerMemberships.endsAt, m.endsAt), sql`${customerMemberships.id} <> ${membershipId}`, isNotNull(customerMemberships.endsAt))).limit(1);
    return next.length > 0;
  }
}
