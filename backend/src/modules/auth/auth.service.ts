import { Inject, Injectable } from '@nestjs/common';
import { fromNodeHeaders } from 'better-auth/node';
import { and, eq, isNull, ne } from 'drizzle-orm';
import type { IncomingHttpHeaders } from 'node:http';
import { APP_CONFIG, type AppConfig } from '../../config/configuration';
import { DB, type Database } from '../../db/db.module';
import { adminAccess, organizations, venues } from '../../db/schema';
import type { VenueScope } from '../../common/auth/principal';
import { MAIL_SENDER, type MailSender } from '../../integrations/mail/mail-sender';
import { RedisService } from '../../integrations/redis/redis.module';
import { AuditService } from '../audit/audit.service';
import { createAuth, lastStepUpAt, type BmzAuth } from './auth.factory';
import type { AccessGrant } from './rbac';

@Injectable()
export class AuthService {
  readonly auth: BmzAuth;

  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    audit: AuditService,
    redis: RedisService,
    @Inject(MAIL_SENDER) mail: MailSender,
  ) {
    this.auth = createAuth(db, config, audit, redis.configured ? redis : undefined, mail);
  }

  async getSession(headers: IncomingHttpHeaders) {
    return this.auth.api.getSession({ headers: fromNodeHeaders(headers) });
  }

  /** Active grants whose organization is active. */
  async loadGrants(userId: string): Promise<AccessGrant[]> {
    const rows = await this.db
      .select({ orgId: adminAccess.orgId, venueId: adminAccess.venueId, role: adminAccess.role })
      .from(adminAccess)
      .innerJoin(organizations, eq(organizations.id, adminAccess.orgId))
      .where(and(eq(adminAccess.userId, userId), eq(adminAccess.active, true), ne(adminAccess.role, 'staff'), eq(organizations.active, true)));
    return rows as AccessGrant[];
  }

  async findVenue(venueId: string): Promise<VenueScope | null> {
    const [row] = await this.db
      .select({ id: venues.id, orgId: venues.orgId, timezone: venues.timezone, currency: venues.currency })
      .from(venues)
      .where(and(eq(venues.id, venueId), eq(venues.active, true), isNull(venues.deletedAt)))
      .limit(1);
    return row ?? null;
  }

  async hasRecentStepUp(sessionId: string, now = new Date()): Promise<boolean> {
    const at = await lastStepUpAt(this.db, sessionId);
    return at !== null && now.getTime() - at.getTime() <= this.config.stepUpTtlSeconds * 1000;
  }
}

