import { describe, expect, it } from 'vitest';
import { ERROR_CATALOG } from '../../src/common/errors/catalog';
import { redact } from '../../src/modules/audit/redact';
import { ALL_ROUTES, PLANNED_ROUTES } from '../../src/contracts/planned-routes';
import { PERMISSIONS } from '../../src/modules/auth/rbac';

describe('audit redaction', () => {
  it('masks secrets and tokens at any depth, keeps other data', () => {
    const out = redact({ name: 'x', password: 'p', nested: { sessionToken: 't', list: [{ apiKey: 'k', ok: 1 }] }, signature: 's' }) as Record<string, any>;
    expect(out.name).toBe('x');
    expect(out.password).toBe('[redacted]');
    expect(out.nested.sessionToken).toBe('[redacted]');
    expect(out.nested.list[0].apiKey).toBe('[redacted]');
    expect(out.nested.list[0].ok).toBe(1);
    expect(out.signature).toBe('[redacted]');
  });
});

describe('error catalog', () => {
  it('maps codes to the frozen statuses from docs/backend/error-catalog.md', () => {
    const expected: Record<number, string[]> = {
      400: ['INVALID_INPUT', 'INVALID_INTERVAL', 'INVALID_DURATION', 'INVALID_PLAYER_COUNT', 'INVALID_CONFIG'],
      401: ['AUTH_REQUIRED', 'SESSION_EXPIRED', 'MFA_REQUIRED'],
      403: ['FORBIDDEN', 'PREMIUM_ACCESS_REQUIRED'],
      404: ['NOT_FOUND'],
      409: ['STATION_CONFLICT', 'ACCESSORY_STOCK_EXHAUSTED', 'VERSION_CONFLICT', 'IDEMPOTENCY_MISMATCH', 'SHIFT_LIMIT', 'HOLD_EXPIRED', 'REWARD_BALANCE_CONFLICT', 'INCLUDED_BALANCE_CONFLICT', 'PAYMENT_STATE_CONFLICT', 'CONFIG_BOOKING_CONFLICT'],
      422: ['INCOMPATIBLE_GAME', 'INCOMPATIBLE_ACCESSORY', 'RESOURCE_INACTIVE', 'PRICE_MISSING', 'OUTSIDE_WORKING_HOURS', 'SHOWUP_EXPIRED', 'MEMBERSHIP_INTERVAL_INVALID', 'REWARD_EXPIRED', 'SHIFT_PARTIAL_ONLY', 'INVALID_TRANSITION', 'REFUND_LIMIT'],
      429: ['RATE_LIMITED'],
      503: ['DEPENDENCY_UNAVAILABLE'],
    };
    for (const [status, codes] of Object.entries(expected)) {
      for (const code of codes) expect(ERROR_CATALOG[code as keyof typeof ERROR_CATALOG], code).toBe(Number(status));
    }
  });
});

describe('planned route manifest', () => {
  it('has unique operation ids and unique method+path pairs', () => {
    const ops = new Set<string>();
    const keys = new Set<string>();
    for (const r of ALL_ROUTES) {
      expect(ops.has(r.operationId), r.operationId).toBe(false);
      ops.add(r.operationId);
      const k = `${r.method} ${r.path}`;
      expect(keys.has(k), k).toBe(false);
      keys.add(k);
    }
  });

  it('routes delivered by FEAT-002 are no longer answered by the 501 placeholder controller', () => {
    expect(PLANNED_ROUTES.every((r) => r.plannedIn !== 'FEAT-002')).toBe(true);
    expect(ALL_ROUTES.length - PLANNED_ROUTES.length).toBeGreaterThan(60);
  });

  it('every route declares a known permission and venue scope', () => {
    for (const r of ALL_ROUTES) {
      expect(PERMISSIONS).toContain(r.permission);
      expect(r.path.startsWith('venues/:venueId/'), r.path).toBe(true);
    }
  });

  it('financial and booking mutations require an idempotency key', () => {
    const mustBeIdempotent = ['createBooking', 'shiftBooking', 'cancelBooking', 'createRefund', 'createPaymentOrder', 'verifyPayment', 'completeSession', 'checkInBooking'];
    for (const op of mustBeIdempotent) expect(ALL_ROUTES.find((r) => r.operationId === op)?.idempotent, op).toBe(true);
  });

  it('sensitive actions are flagged for step-up through their permission', () => {
    expect(ALL_ROUTES.find((r) => r.operationId === 'createRefund')?.permission).toBe('refund:create');
    expect(ALL_ROUTES.find((r) => r.operationId === 'createExport')?.permission).toBe('export:create');
    expect(ALL_ROUTES.find((r) => r.operationId === 'publishPoliciesVersion')?.permission).toBe('config:write');
  });
});
