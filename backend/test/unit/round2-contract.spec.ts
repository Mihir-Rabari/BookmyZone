import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ALL_ROUTES } from '../../src/contracts/planned-routes';
import { permittedActions } from '../../src/modules/bookings/bookings.service';
import { bookingRules, DEFAULT_RULES, isDurationAllowed, NEW_VENUE_GRACE_MINUTES, policyPayload, schedulePayload } from '../../src/modules/config/policy-schemas';

describe('round 2 policy fields', () => {
  it('shift allowance defaults to 1 and is bounded by the database limit', () => {
    expect(DEFAULT_RULES.shift.maxSuccessfulShifts).toBe(1);
    expect(policyPayload.safeParse({ kind: 'shift', maxSuccessfulShifts: 0 }).success).toBe(true);
    expect(policyPayload.safeParse({ kind: 'shift', maxSuccessfulShifts: 2 }).success).toBe(false);
    expect(permittedActions({ state: 'confirmed', shiftCount: 0 }, 0)).not.toContain('shift');
    expect(permittedActions({ state: 'released_attention', shiftCount: 0 }, 1)).toContain('shift');
    expect(permittedActions({ state: 'confirmed', shiftCount: 1 }, 1)).not.toContain('shift');
  });

  it('allowed durations: omitted keeps the slot-multiple rule; a list, min and max restrict it', () => {
    const base = DEFAULT_RULES.booking_rules;
    expect(base.allowedDurationsMinutes).toBeUndefined();
    expect(isDurationAllowed(base, 45)).toBe(true);
    expect(isDurationAllowed(base, 50)).toBe(false);
    expect(isDurationAllowed(base, 0)).toBe(false);
    const listed = bookingRules.parse({ kind: 'booking_rules', allowedDurationsMinutes: [60, 120] });
    expect(isDurationAllowed(listed, 60)).toBe(true);
    expect(isDurationAllowed(listed, 90)).toBe(false);
    const bounded = bookingRules.parse({ kind: 'booking_rules', minDurationMinutes: 30, maxDurationMinutes: 90 });
    expect(isDurationAllowed(bounded, 15)).toBe(false);
    expect(isDurationAllowed(bounded, 90)).toBe(true);
    expect(isDurationAllowed(bounded, 105)).toBe(false);
    expect(bookingRules.safeParse({ kind: 'booking_rules', allowedDurationsMinutes: [60, 60] }).success).toBe(false);
    expect(bookingRules.safeParse({ kind: 'booking_rules', allowedDurationsMinutes: [50] }).success).toBe(false);
    expect(bookingRules.safeParse({ kind: 'booking_rules', allowedDurationsMinutes: [30], minDurationMinutes: 60 }).success).toBe(false);
    expect(bookingRules.safeParse({ kind: 'booking_rules', minDurationMinutes: 90, maxDurationMinutes: 60 }).success).toBe(false);
  });

  it('grace: the code default and the new-venue seed are both 10 (Round 3), 0 stays configurable', () => {
    expect(DEFAULT_RULES.showup.graceMinutes).toBe(10);
    expect(policyPayload.safeParse({ kind: 'showup', graceMinutes: 0 }).success).toBe(true);
    expect(NEW_VENUE_GRACE_MINUTES).toBe(10);
  });

  it('schedule: several windows per weekday are accepted; overlapping windows, also across midnight and the week wrap, are rejected', () => {
    const ok = schedulePayload.safeParse({ weekly: [
      { weekday: 1, opensLocal: '06:00', closesLocal: '12:00' },
      { weekday: 1, opensLocal: '13:00', closesLocal: '02:00', overnight: true },
      { weekday: 2, opensLocal: '02:00', closesLocal: '05:00' },
    ] });
    expect(ok.success).toBe(true);
    expect(schedulePayload.safeParse({ weekly: [{ weekday: 1, opensLocal: '10:00', closesLocal: '14:00' }, { weekday: 1, opensLocal: '13:59', closesLocal: '15:00' }] }).success).toBe(false);
    expect(schedulePayload.safeParse({ weekly: [{ weekday: 1, opensLocal: '20:00', closesLocal: '03:00', overnight: true }, { weekday: 2, opensLocal: '02:59', closesLocal: '05:00' }] }).success).toBe(false);
    expect(schedulePayload.safeParse({ weekly: [{ weekday: 6, opensLocal: '20:00', closesLocal: '03:00', overnight: true }, { weekday: 0, opensLocal: '01:00', closesLocal: '05:00' }] }).success).toBe(false);
    expect(schedulePayload.safeParse({ weekly: [{ weekday: 3, opensLocal: '10:00', closesLocal: '10:00' }] }).success).toBe(false);
    expect(schedulePayload.safeParse({ weekly: [{ weekday: 3, opensLocal: '10:00', closesLocal: '10:00', overnight: true }] }).success).toBe(true); // 24 hours
    expect(schedulePayload.safeParse({ weekly: [{ weekday: 3, opensLocal: '10:00', closesLocal: '12:00', overnight: true }] }).success).toBe(false);
  });
});

describe('published contract (contracts/openapi.json)', () => {
  const doc = JSON.parse(readFileSync(resolve(__dirname, '../../../contracts/openapi.json'), 'utf8')) as {
    paths: Record<string, Record<string, { operationId: string; 'x-implementation-status'?: string; responses: Record<string, { content?: Record<string, { schema?: Record<string, unknown> }> }> }>>;
    components: { schemas: Record<string, { properties?: Record<string, unknown>; additionalProperties?: unknown }> };
  };
  const ops = Object.values(doc.paths).flatMap((p) => Object.values(p));
  const byId = new Map(ops.map((o) => [o.operationId, o]));

  it('every manifest route is published and none is still marked planned', () => {
    for (const r of ALL_ROUTES) expect(byId.has(r.operationId), r.operationId).toBe(true);
    expect(ops.filter((o) => o['x-implementation-status'] === 'planned').map((o) => o.operationId)).toEqual([]);
  });

  it.each([
    ['listBookings', 'BookingPageDto'], ['getBooking', 'BookingDto'], ['getLiveFloor', 'LiveFloorDto'], ['listAttentionCases', 'AttentionCasePageDto'],
    ['listSessions', 'SessionPageDto'], ['listMemberships', 'MembershipListPageDto'], ['getMembership', 'MembershipDetailDto'],
    ['listCustomerMemberships', 'CustomerMembershipPageDto'], ['listAuditEvents', 'AuditPageDto'],
  ])('%s responds with the typed %s schema', (op, model) => {
    const schema = byId.get(op)!.responses['200']!.content!['application/json']!.schema!;
    expect(schema['$ref']).toBe(`#/components/schemas/${model}`);
    const comp = doc.components.schemas[model]!;
    expect(comp.additionalProperties).not.toBe(true);
    expect(Object.keys(comp.properties ?? {}).length).toBeGreaterThan(1);
  });

  it('audit list documents actor, action, entity type and time range filters', () => {
    const params = (byId.get('listAuditEvents') as unknown as { parameters: { name: string }[] }).parameters.map((p) => p.name);
    expect(params).toEqual(expect.arrayContaining(['actor', 'action', 'entityType', 'from', 'to', 'cursor', 'limit']));
  });
});
