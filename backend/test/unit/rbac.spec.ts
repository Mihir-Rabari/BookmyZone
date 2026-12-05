import { describe, expect, it } from 'vitest';
import { grantCoversVenue, permissionsForVenue, PERMISSIONS, ROLE_PERMISSIONS, STEP_UP_PERMISSIONS } from '../../src/modules/auth/rbac';

const venue = { id: 'v1', orgId: 'o1' };

describe('rbac', () => {
  it('org-wide grants cover every venue of the org and nothing outside it', () => {
    expect(grantCoversVenue({ orgId: 'o1', venueId: null, role: 'org_admin' }, venue)).toBe(true);
    expect(grantCoversVenue({ orgId: 'o2', venueId: null, role: 'org_admin' }, venue)).toBe(false);
  });

  it('venue grants cover only their venue', () => {
    expect(grantCoversVenue({ orgId: 'o1', venueId: 'v1', role: 'venue_admin' }, venue)).toBe(true);
    expect(grantCoversVenue({ orgId: 'o1', venueId: 'v2', role: 'venue_admin' }, venue)).toBe(false);
  });

  it('a venue-id match in the wrong organization never grants access', () => {
    expect(grantCoversVenue({ orgId: 'o2', venueId: 'v1', role: 'venue_admin' }, venue)).toBe(false);
  });

  it('[U-12] the role set is admin-only: org_admin and venue_admin, no staff role or staff:manage permission', () => {
    expect(Object.keys(ROLE_PERMISSIONS).sort()).toEqual(['org_admin', 'venue_admin']);
    expect((PERMISSIONS as readonly string[]).includes('staff:manage')).toBe(false);
    expect(Object.keys(ROLE_PERMISSIONS).includes('staff')).toBe(false);
  });

  it('[U-13][U-11] admin password reset and refunds need step-up and are held by admins only', () => {
    for (const p of ['admin:reset_password', 'refund:create'] as const) {
      expect(STEP_UP_PERMISSIONS.has(p)).toBe(true);
      expect(ROLE_PERMISSIONS.org_admin.has(p)).toBe(true);
      expect(ROLE_PERMISSIONS.venue_admin.has(p)).toBe(true);
    }
  });

  it('unions permissions across grants and returns empty for uncovered venues', () => {
    const grants = [
      { orgId: 'o1', venueId: 'v1', role: 'venue_admin' as const },
      { orgId: 'o1', venueId: 'v9', role: 'venue_admin' as const },
    ];
    expect(permissionsForVenue(grants, venue).has('audit:read')).toBe(true);
    expect(permissionsForVenue(grants, { id: 'v2', orgId: 'o1' }).size).toBe(0);
    expect(permissionsForVenue(grants, { id: 'v9', orgId: 'o1' }).has('audit:read')).toBe(true);
    expect(permissionsForVenue(grants, { id: 'v3', orgId: 'o1' }).size).toBe(0);
  });

  it('every step-up permission is a known permission held by admins', () => {
    for (const p of STEP_UP_PERMISSIONS) {
      expect(PERMISSIONS).toContain(p);
      expect(ROLE_PERMISSIONS.venue_admin.has(p)).toBe(true);
    }
  });
});
