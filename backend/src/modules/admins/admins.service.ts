import { Inject, Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { and, eq, ne } from 'drizzle-orm';
import { z } from 'zod';
import type { Principal, VenueScope } from '../../common/auth/principal';
import { AppException } from '../../common/errors/app-exception';
import type { Tx } from '../../common/db/tx';
import { parseInput } from '../../common/zod-body';
import { adminAccess, authAccount, authSession, authUser } from '../../db/schema';
import { APP_CONFIG, type AppConfig } from '../../config/configuration';
import { AuditService } from '../audit/audit.service';
import { AuthService } from '../auth/auth.service';

const body = z.strictObject({ reason: z.string().trim().min(1).max(500) });

/**
 * Admin-initiated password reset (U-13). This is the default recovery path: it needs no email provider. A caller with
 * `admin:reset_password` (and a recent TOTP verification where MFA is enforced) sets a one-time temporary password for another
 * admin of the same organization, every session of that account is revoked, and the action is audited with the reason.
 * The password is returned once and never stored in plain text, logged or put into the audit trail.
 */
@Injectable()
export class AdminsService {
  constructor(private readonly authService: AuthService, private readonly audit: AuditService, @Inject(APP_CONFIG) private readonly config: AppConfig) {}

  /** Hash first (slow, outside the transaction); the transaction only writes. */
  async prepare(): Promise<{ password: string; hash: string }> {
    const password = randomBytes(15).toString('base64url');
    const ctx = await this.authService.auth.$context;
    return { password, hash: await ctx.password.hash(password) };
  }

  async resetPassword(tx: Tx, venue: VenueScope, principal: Principal, targetUserId: string, raw: unknown, secret: { password: string; hash: string }) {
    const b = parseInput(body, raw);
    if (targetUserId === principal.userId) throw new AppException('FORBIDDEN', 'You cannot reset your own password here; sign in and change it instead');
    const grants = await tx.select({ orgId: adminAccess.orgId, venueId: adminAccess.venueId }).from(adminAccess)
      .where(and(eq(adminAccess.userId, targetUserId), eq(adminAccess.active, true), ne(adminAccess.role, 'staff')));
    // Accounts outside this organization or venue are indistinguishable from missing ones (no probing across tenants).
    const inOrg = grants.filter((g) => g.orgId === venue.orgId);
    if (inOrg.length === 0 || inOrg.length !== grants.length || !inOrg.some((g) => g.venueId === null || g.venueId === venue.id)) throw new AppException('NOT_FOUND', 'Admin account not found');
    // A reset takes over the whole account, so the caller must cover every scope the target holds.
    const callerOrgWide = principal.grants.some((g) => g.orgId === venue.orgId && g.venueId === null);
    const callerVenues = new Set(principal.grants.filter((g) => g.orgId === venue.orgId && g.venueId !== null).map((g) => g.venueId));
    if (!callerOrgWide && inOrg.some((g) => g.venueId === null || !callerVenues.has(g.venueId))) {
      throw new AppException('FORBIDDEN', 'This account has access beyond your own scope; an organization admin must reset it');
    }
    const [user] = await tx.select({ id: authUser.id, email: authUser.email }).from(authUser).where(eq(authUser.id, targetUserId)).limit(1);
    if (!user) throw new AppException('NOT_FOUND', 'Admin account not found');
    // Written in this transaction (not through Better Auth's own connection) so the password change, the revoked sessions and the audit row commit together.
    const changed = await tx.update(authAccount).set({ password: secret.hash, updatedAt: new Date() }).where(and(eq(authAccount.userId, user.id), eq(authAccount.providerId, 'credential'))).returning({ id: authAccount.id });
    if (changed.length === 0) throw new AppException('INVALID_TRANSITION', 'This account has no password credential to reset');
    const expiresAt = new Date(Date.now() + this.config.tempPasswordTtlHours * 3_600_000);
    await tx.update(authUser).set({ mustChangePassword: true, tempPasswordExpiresAt: expiresAt, updatedAt: new Date() }).where(eq(authUser.id, user.id));
    const revoked = await tx.delete(authSession).where(eq(authSession.userId, user.id)).returning({ id: authSession.id });
    await this.audit.record({
      orgId: venue.orgId, venueId: venue.id, actorUserId: principal.userId, action: 'admin.password_reset', entityType: 'auth_user', entityId: user.id, reason: b.reason,
      after: { initiatedBy: 'admin', sessionsRevoked: revoked.length, email: user.email, expiresAt: expiresAt.toISOString() },
    }, tx);
    return { email: user.email, response: { userId: user.id, temporaryPassword: secret.password, sessionsRevoked: revoked.length, expiresAt: expiresAt.toISOString() } };
  }

  /** After commit: attempts against the previous temporary password must not lock out the new one. Best effort, the window ends on its own. */
  async clearSignInAttempts(email: string): Promise<void> {
    await this.authService.auth.clearTempPasswordAttempts(email).catch(() => undefined);
  }
}
