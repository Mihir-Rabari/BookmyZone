import { SetMetadata } from '@nestjs/common';
import type { Permission } from './rbac';

export const PUBLIC_KEY = 'bmz:public';
export const PERMISSION_KEY = 'bmz:permission';
export const AUTHENTICATED_ONLY_KEY = 'bmz:authenticated-only';
export const ALLOW_PASSWORD_CHANGE_KEY = 'bmz:allow-password-change-pending';

/** Route needs no session (health, Better Auth handler, signed webhooks). Use sparingly. */
export const Public = () => SetMetadata(PUBLIC_KEY, true);
/** Route needs a valid admin session but no venue permission (e.g. /me, venue list that filters by grant). */
export const AuthenticatedOnly = () => SetMetadata(AUTHENTICATED_ONLY_KEY, true);
/** Route stays reachable while the account must still replace its temporary password (every other admin route answers 403 PASSWORD_CHANGE_REQUIRED). */
export const AllowPasswordChangePending = () => SetMetadata(ALLOW_PASSWORD_CHANGE_KEY, true);
/** Route requires `permission` on the venue in the :venueId path parameter. */
export const RequirePermission = (permission: Permission) => SetMetadata(PERMISSION_KEY, permission);
