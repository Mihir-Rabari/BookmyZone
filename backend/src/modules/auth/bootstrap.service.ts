import { Inject, Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { DB, type Database } from '../../db/db.module';
import { adminAccess, authUser, organizations, policyVersions, venues } from '../../db/schema';
import { NEW_VENUE_GRACE_MINUTES } from '../config/policy-schemas';
import { AuditService } from '../audit/audit.service';
import { AuthService } from './auth.service';
import type { AdminRole } from './rbac';

export interface CreateAdminInput {
  email: string;
  name: string;
  password: string;
  orgId: string;
  venueId: string | null;
  role: AdminRole;
}

/**
 * Controlled admin creation (CLI bootstrap / future invitation flow). Public sign-up stays disabled.
 * No default or seeded credentials exist: the password is always supplied by the operator at runtime.
 */
@Injectable()
export class AdminBootstrapService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly authService: AuthService,
    private readonly audit: AuditService,
  ) {}

  async createOrganizationWithVenue(input: { orgName: string; venueName: string; timezone: string; currency?: string }) {
    return this.db.transaction(async (tx) => {
      const [org] = await tx.insert(organizations).values({ name: input.orgName }).returning();
      const [venue] = await tx
        .insert(venues)
        .values({ orgId: org!.id, name: input.venueName, timezone: input.timezone, currency: input.currency ?? 'INR' })
        .returning();
      await this.seedVenueDefaults(tx, org!.id, venue!.id);
      return { org: org!, venue: venue! };
    });
  }

  async createVenue(input: { orgId: string; name: string; timezone: string; currency?: string }) {
    return this.db.transaction(async (tx) => {
      const [venue] = await tx
        .insert(venues)
        .values({ orgId: input.orgId, name: input.name, timezone: input.timezone, currency: input.currency ?? 'INR' })
        .returning();
      await this.seedVenueDefaults(tx, input.orgId, venue!.id);
      return venue!;
    });
  }

  /**
   * Newly created venues start with the amendment's initial show-up grace (10 minutes) as published show-up version 1.
   * Existing venues without a published show-up policy keep the code default (15), so their behavior does not change.
   */
  private async seedVenueDefaults(tx: Pick<Database, 'insert'>, orgId: string, venueId: string) {
    await tx.insert(policyVersions).values({ orgId, venueId, kind: 'showup', versionNo: 1, effectiveAt: new Date(0), payload: { kind: 'showup', graceMinutes: NEW_VENUE_GRACE_MINUTES } });
  }

  async createAdmin(input: CreateAdminInput): Promise<{ userId: string }> {
    if (input.password.length < 12) throw new Error('password must be at least 12 characters');
    const email = input.email.trim().toLowerCase();
    const ctx = await this.authService.auth.$context;
    const [existing] = await this.db.select({ id: authUser.id }).from(authUser).where(eq(authUser.email, email)).limit(1);
    let userId = existing?.id;
    if (!userId) {
      const user = await ctx.internalAdapter.createUser({ email, name: input.name, emailVerified: true } as never, undefined as never /* source is only used by optional validateUserInfo, which is not configured */);
      await ctx.internalAdapter.linkAccount({
        userId: user.id,
        providerId: 'credential',
        accountId: user.id,
        password: await ctx.password.hash(input.password),
      });
      userId = user.id;
    }
    const venueCondition = input.venueId === null ? sql`${adminAccess.venueId} is null` : eq(adminAccess.venueId, input.venueId);
    const [dup] = await this.db
      .select({ id: adminAccess.id })
      .from(adminAccess)
      .where(and(eq(adminAccess.userId, userId), eq(adminAccess.orgId, input.orgId), venueCondition))
      .limit(1);
    if (!dup) {
      await this.db.insert(adminAccess).values({ userId, orgId: input.orgId, venueId: input.venueId, role: input.role });
    }
    await this.audit.record({
      orgId: input.orgId,
      venueId: input.venueId,
      actorLabel: 'bootstrap',
      action: 'staff.admin_created',
      entityType: 'auth_user',
      entityId: userId,
      after: { role: input.role },
    });
    return { userId };
  }
}
