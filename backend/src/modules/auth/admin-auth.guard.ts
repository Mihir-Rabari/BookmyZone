import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { APP_CONFIG, type AppConfig } from '../../config/configuration';
import type { AdminRequest } from '../../common/auth/principal';
import { AppException } from '../../common/errors/app-exception';
import { ALLOW_PASSWORD_CHANGE_KEY, AUTHENTICATED_ONLY_KEY, PERMISSION_KEY, PUBLIC_KEY } from './decorators';
import { AuthService } from './auth.service';
import { permissionsForVenue, STEP_UP_PERMISSIONS, type Permission } from './rbac';

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Global deny-by-default guard. Order: CSRF/origin check -> session -> mandatory MFA ->
 * admin grants -> venue scope (404 for out-of-scope venues) -> permission -> step-up.
 */
@Injectable()
export class AdminAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly authService: AuthService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return false;
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, targets)) return true;

    const req = context.switchToHttp().getRequest<AdminRequest>();
    this.assertTrustedOrigin(req);

    const session = await this.authService.getSession(req.headers);
    if (!session) {
      const hadCookie = (req.headers.cookie ?? '').includes('bmz.session_token');
      throw new AppException(hadCookie ? 'SESSION_EXPIRED' : 'AUTH_REQUIRED', hadCookie ? 'Session expired or revoked' : 'Authentication required');
    }

    const user = session.user as { id: string; email: string; twoFactorEnabled?: boolean | null; mustChangePassword?: boolean | null; tempPasswordExpiresAt?: Date | string | null };
    const mfaVerified = user.twoFactorEnabled === true;
    const mustChangePassword = user.mustChangePassword === true;
    if (mustChangePassword) {
      const exp = user.tempPasswordExpiresAt ? new Date(user.tempPasswordExpiresAt) : null;
      if (exp && exp.getTime() <= Date.now()) {
        throw new AppException('TEMP_PASSWORD_EXPIRED', 'The temporary password has expired; ask an administrator for a new one');
      }
      if (!this.reflector.getAllAndOverride<boolean>(ALLOW_PASSWORD_CHANGE_KEY, targets)) {
        throw new AppException('PASSWORD_CHANGE_REQUIRED', 'Change the temporary password before using the admin API', { details: { changeEndpoint: '/api/auth/change-password' } });
      }
      // Only identity (/me) is reachable from here, so the client can learn it must show the change-password screen even before MFA enrolment.
      req.principal = { userId: user.id, sessionId: session.session.id, email: user.email, grants: await this.authService.loadGrants(user.id), mfaVerified, mustChangePassword };
      return true;
    }
    if (this.config.mfaRequired && !mfaVerified) {
      throw new AppException('MFA_REQUIRED', 'Multi-factor authentication enrollment is required before accessing admin data', {
        details: { reason: 'enrollment_required' },
      });
    }

    const grants = await this.authService.loadGrants(user.id);
    if (grants.length === 0) throw new AppException('FORBIDDEN', 'No admin access is granted to this account');
    req.principal = { userId: user.id, sessionId: session.session.id, email: user.email, grants, mfaVerified, mustChangePassword };

    if (this.reflector.getAllAndOverride<boolean>(AUTHENTICATED_ONLY_KEY, targets)) return true;

    const permission = this.reflector.getAllAndOverride<Permission | undefined>(PERMISSION_KEY, targets);
    const venueId = req.params['venueId'];
    if (!permission || typeof venueId !== 'string') {
      throw new AppException('FORBIDDEN', 'Route has no declared authorization policy'); // fail closed
    }
    if (!UUID_RE.test(venueId)) throw new AppException('NOT_FOUND', 'Resource not found');
    const venue = await this.authService.findVenue(venueId);
    const perms = venue ? permissionsForVenue(grants, venue) : null;
    // Unknown venue and out-of-scope venue are indistinguishable (no tenant disclosure).
    if (!venue || !perms || perms.size === 0) throw new AppException('NOT_FOUND', 'Resource not found');
    if (!perms.has(permission)) throw new AppException('FORBIDDEN', 'Insufficient permission');

    if (STEP_UP_PERMISSIONS.has(permission) && this.config.mfaRequired && !(await this.authService.hasRecentStepUp(session.session.id))) {
      throw new AppException('MFA_REQUIRED', 'Recent two-factor verification is required for this action', {
        details: { reason: 'step_up_required', verifyEndpoint: '/api/auth/two-factor/verify-totp' },
      });
    }
    req.venue = venue;
    req.permissions = perms;
    return true;
  }

  /** CSRF defence in depth on top of SameSite=Lax: cookie-bearing mutations must come from a trusted origin. */
  private assertTrustedOrigin(req: AdminRequest): void {
    if (!UNSAFE.has(req.method)) return;
    const origin = req.headers.origin ?? this.originOf(req.headers.referer);
    if (origin) {
      if (!this.config.trustedOrigins.includes(origin.replace(/\/$/, ''))) {
        throw new AppException('FORBIDDEN', 'Untrusted request origin');
      }
      return;
    }
    if (req.headers.cookie) throw new AppException('FORBIDDEN', 'Missing request origin');
  }

  private originOf(referer: string | undefined): string | undefined {
    if (!referer) return undefined;
    try {
      return new URL(referer).origin;
    } catch {
      return undefined;
    }
  }
}
