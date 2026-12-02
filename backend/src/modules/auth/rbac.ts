/**
 * Role -> permission matrix. Business endpoints declare exactly one permission via
 * @RequirePermission(); a route without a declaration is denied (fail closed).
 * The role set is deliberately small (no staff hierarchy/payroll, per admin-v1-amendment.md);
 * it is data-shaped so future customer-side or finer roles can be added without guard changes.
 */
export const PERMISSIONS = [
  'venue:read',
  'config:read',
  'config:write',
  'catalog:read',
  'catalog:write',
  'customer:read',
  'customer:write',
  'booking:read',
  'booking:write',
  'session:write',
  'attention:read',
  'attention:write',
  'membership:read',
  'membership:write',
  'loyalty:read',
  'loyalty:write',
  'payment:read',
  'payment:record',
  'refund:create',
  'finance:read',
  'finance:close',
  'expense:write',
  'report:read',
  'export:create',
  'audit:read',
  'staff:manage',
  'jobs:read',
] as const;

export type Permission = (typeof PERMISSIONS)[number];
export type AdminRole = 'org_admin' | 'venue_admin' | 'staff';

const STAFF: Permission[] = [
  'venue:read', 'config:read', 'catalog:read', 'customer:read', 'customer:write', 'booking:read', 'booking:write',
  'session:write', 'attention:read', 'attention:write', 'membership:read', 'loyalty:read', 'payment:read',
  'payment:record', 'report:read',
];

export const ROLE_PERMISSIONS: Record<AdminRole, ReadonlySet<Permission>> = {
  org_admin: new Set(PERMISSIONS),
  venue_admin: new Set(PERMISSIONS),
  staff: new Set(STAFF),
};

/** Sensitive actions that additionally require a recent TOTP verification (step-up). */
export const STEP_UP_PERMISSIONS: ReadonlySet<Permission> = new Set<Permission>([
  'refund:create',
  'config:write',
  'export:create',
  'staff:manage',
]);

export interface AccessGrant {
  orgId: string;
  venueId: string | null;
  role: AdminRole;
}

/** True when a grant covers the venue (org-wide grants cover every venue of that org). */
export function grantCoversVenue(grant: AccessGrant, venue: { id: string; orgId: string }): boolean {
  return grant.orgId === venue.orgId && (grant.venueId === null || grant.venueId === venue.id);
}

export function permissionsForVenue(grants: AccessGrant[], venue: { id: string; orgId: string }): Set<Permission> {
  const out = new Set<Permission>();
  for (const g of grants) {
    if (!grantCoversVenue(g, venue)) continue;
    for (const p of ROLE_PERMISSIONS[g.role]) out.add(p);
  }
  return out;
}
