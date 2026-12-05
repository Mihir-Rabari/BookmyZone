import type { Request } from 'express';
import type { AccessGrant, Permission } from '../../modules/auth/rbac';

export interface Principal {
  userId: string;
  sessionId: string;
  email: string;
  grants: AccessGrant[];
  mfaVerified: boolean;
  mustChangePassword: boolean;
}

export interface VenueScope {
  id: string;
  orgId: string;
  timezone: string;
  currency: string;
}

export interface AdminRequest extends Request {
  principal?: Principal;
  venue?: VenueScope;
  permissions?: Set<Permission>;
}
