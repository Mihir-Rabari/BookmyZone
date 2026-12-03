import { describe, expect, it } from 'vitest';
import { applyReward, coverageAllows, creditProgress, earnableMinutes, selectReservation } from '../../src/modules/benefits/loyalty-engine';
import { evaluatePredicate, validatePredicate, type EvalContext, type Predicate } from '../../src/modules/benefits/predicate';
import { applyBenefits, chooseBenefits, evaluateAccess, includedWindow, planIncluded, validateRule, validateRules, type HeldMembership, type PlanVersionRules, type RuleDef } from '../../src/modules/benefits/rule-engine';
import { computeCancellation } from '../../src/modules/bookings/cancellation';
import { DEFAULT_RULES } from '../../src/modules/config/policy-schemas';
import { loadConfig } from '../../src/config/validation';
import { assertGatewayUsable, MockPaymentProvider, RazorpayTestModeProvider } from '../../src/modules/payments/provider';

const PS5 = '11111111-1111-4111-8111-111111111111';
const XBOX = '22222222-2222-4222-8222-222222222222';
const S1 = '33333333-3333-4333-8333-333333333333';
const GTA6 = '44444444-4444-4444-8444-444444444444';
const FIFA = '55555555-5555-4555-8555-555555555555';
const d = (s: string) => new Date(s);
const TZ = 'Asia/Kolkata';

/** 2030-01-07 is a Monday. 10:00 IST = 04:30Z. */
function ctx(o: Partial<EvalContext> & { start?: string; minutes?: number } = {}): EvalContext {
  const startAt = d(o.start ?? '2030-01-07T04:30:00Z');
  const durationMinutes = o.minutes ?? 60;
  return { stationId: S1, stationTypeId: PS5, gameId: null, accessoryId: null, players: 1, durationMinutes, startAt, endAt: new Date(startAt.getTime() + durationMinutes * 60_000), timezone: TZ, ...o };
}

let n = 0;
const rule = (ruleKind: RuleDef['ruleKind'], effect: Record<string, unknown>, predicate: Predicate = { all: [] }, priority = 100): RuleDef => ({ id: `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`, ruleKind, priority, predicate, effect, enabled: true });
const plan = (name: string, rules: RuleDef[], o: { stackable?: boolean; priority?: number } = {}): PlanVersionRules => ({ versionId: `aaaaaaaa-0000-4000-8000-${String(++n).padStart(12, '0')}`, planId: `bbbbbbbb-0000-4000-8000-${String(n).padStart(12, '0')}`, planName: name, versionNo: 1, stackable: o.stackable ?? false, priority: o.priority ?? 100, rules });
const held = (v: PlanVersionRules, startsAt = '2030-01-01T00:00:00Z', endsAt: string | null = null): HeldMembership => ({ membershipId: `m-${v.versionId}`, startsAt: d(startsAt), endsAt: endsAt ? d(endsAt) : null, version: v });
const lines = (...amounts: number[]) => amounts.map((amountMinor, i) => ({ lineNo: i + 1, kind: i === 0 ? 'station_type' : 'game', amountMinor }));
const pct = (bp: number, p?: Predicate) => rule('discount', { type: 'percent', basisPoints: bp }, p);
const fixed = (amountMinor: number, p?: Predicate) => rule('discount', { type: 'fixed', amountMinor: String(amountMinor) }, p);

describe('predicate AST validation (no executable code, bounded)', () => {
  it('accepts the supported operators and rejects unknown ones, fields and keys', () => {
    expect(validatePredicate({ all: [{ eq: { field: 'stationTypeId', value: PS5 } }, { range: { field: 'players', min: 1, max: 1 } }, { window: { from: '10:00', to: '14:00', weekdays: [1] } }] })).toEqual([]);
    expect(validatePredicate({ exec: 'process.exit()' }).map((p) => p.code)).toContain('unknown_operator');
    expect(validatePredicate({ eq: { field: 'password', value: 'x' } })[0]?.message).toMatch(/unknown field/);
    expect(validatePredicate({ eq: { field: 'players', value: 1, extra: 1 } }).map((p) => p.code)).toContain('unknown_key');
    expect(validatePredicate({ eq: { field: 'players', value: 'one' } })).not.toEqual([]);
    expect(validatePredicate({ eq: { field: 'gameId', value: 'not-a-uuid' } })).not.toEqual([]);
    expect(validatePredicate({ window: { from: '10:00', to: '10:00' } })).not.toEqual([]);
    expect(validatePredicate({ range: { field: 'players', min: 3, max: 1 } })).not.toEqual([]);
  });
  it('bounds depth and node count', () => {
    let deep: Predicate = { all: [] };
    for (let i = 0; i < 8; i++) deep = { not: deep };
    expect(validatePredicate(deep).map((p) => p.code)).toContain('too_deep');
    const wide = { all: Array.from({ length: 60 }, () => ({ range: { field: 'players', min: 1 } })) };
    expect(validatePredicate(wide).map((p) => p.code)).toContain('too_complex');
  });
  it('validates rule effects per kind and validates "included" rules', () => {
    expect(validateRule({ ruleKind: 'discount', effect: { type: 'percent', basisPoints: 1000 } }, 'r')).toEqual([]);
    expect(validateRule({ ruleKind: 'discount', effect: { type: 'percent', basisPoints: 20000 } }, 'r')).not.toEqual([]);
    expect(validateRule({ ruleKind: 'special_tariff', effect: { amountMinor: '-5' } }, 'r')).not.toEqual([]);
    expect(validateRule({ ruleKind: 'earn', effect: { thresholdMinutes: 60, rewardMinutes: 15, periodDays: 30, expiryDays: 90 } }, 'r')).toEqual([]);
    expect(validateRule({ ruleKind: 'included', effect: { minutes: 60 } }, 'r')).toEqual([]);
    expect(validateRule({ ruleKind: 'included', effect: { sessions: 4, windowDays: 30 } }, 'r')).toEqual([]);
    for (const effect of [{}, { minutes: 60, sessions: 2 }, { minutes: 0 }, { minutes: 1.5 }, { sessions: 2, windowDays: -1 }, { minutes: 60, extra: 1 }]) {
      expect(validateRule({ ruleKind: 'included', effect }, 'r'), JSON.stringify(effect)).not.toEqual([]);
    }
    expect(validateRules(Array.from({ length: 51 }, () => ({ ruleKind: 'access', effect: { type: 'deny' } })))[0]?.code).toBe('too_complex');
  });
});

describe('predicate evaluation: resources and full-interval time windows', () => {
  it('compound PS5 + single player + GTA6 matches only that exact combination', () => {
    const p: Predicate = { all: [{ eq: { field: 'stationTypeId', value: PS5 } }, { eq: { field: 'players', value: 1 } }, { eq: { field: 'gameId', value: GTA6 } }] };
    expect(evaluatePredicate(p, ctx({ gameId: GTA6 }))).toBe(true);
    expect(evaluatePredicate(p, ctx({ gameId: GTA6, players: 2 }))).toBe(false);
    expect(evaluatePredicate(p, ctx({ gameId: FIFA }))).toBe(false);
    expect(evaluatePredicate(p, ctx({ gameId: GTA6, stationTypeId: XBOX }))).toBe(false);
    expect(evaluatePredicate({ not: p }, ctx({ gameId: FIFA }))).toBe(true);
    expect(evaluatePredicate({ any: [p, { range: { field: 'durationMinutes', min: 120 } }] }, ctx({ minutes: 120 }))).toBe(true);
  });
  it('a time window must cover the WHOLE interval, not just the start', () => {
    const w: Predicate = { window: { from: '10:00', to: '12:00' } };
    expect(evaluatePredicate(w, ctx())).toBe(true); // 10:00-11:00 IST
    expect(evaluatePredicate(w, ctx({ minutes: 120 }))).toBe(true); // ends exactly at the window end
    expect(evaluatePredicate(w, ctx({ minutes: 150 }))).toBe(false); // runs 30 min past the window
    expect(evaluatePredicate(w, ctx({ start: '2030-01-07T05:30:00Z' }))).toBe(true); // 11:00-12:00
    expect(evaluatePredicate(w, ctx({ start: '2030-01-07T06:00:00Z' }))).toBe(false); // 11:30-12:30
  });
  it('weekday filters and overnight windows use the local day that owns the window', () => {
    const monOnly: Predicate = { window: { weekdays: [1], from: '10:00', to: '12:00' } };
    expect(evaluatePredicate(monOnly, ctx())).toBe(true);
    expect(evaluatePredicate(monOnly, ctx({ start: '2030-01-08T04:30:00Z' }))).toBe(false); // Tuesday
    const night: Predicate = { window: { weekdays: [1], from: '22:00', to: '02:00' } };
    expect(evaluatePredicate(night, ctx({ start: '2030-01-07T17:30:00Z', minutes: 120 }))).toBe(true); // Mon 23:00-01:00 IST
    expect(evaluatePredicate(night, ctx({ start: '2030-01-07T20:00:00Z', minutes: 30 }))).toBe(true); // Tue 01:30-02:00 IST belongs to Monday's window
    expect(evaluatePredicate(night, ctx({ start: '2030-01-07T20:00:00Z', minutes: 60 }))).toBe(false); // runs past 02:00
    expect(evaluatePredicate(night, ctx({ start: '2030-01-07T20:30:00Z', minutes: 30 }))).toBe(false); // 02:00-02:30 Tue is outside
    expect(evaluatePredicate(night, ctx({ start: '2030-01-08T17:30:00Z', minutes: 60 }))).toBe(false); // Tuesday night is not in weekdays [1]
  });
});

describe('policy 1 and 6: access gate (exclusive resources, explicit deny, premium access)', () => {
  const gta: Predicate = { all: [{ eq: { field: 'stationTypeId', value: PS5 } }, { eq: { field: 'gameId', value: GTA6 } }] };
  const premium = plan('Premium', [rule('access', { type: 'grant', exclusive: true }, gta)]);
  const free = plan('Free', []);
  const current = [premium, free];

  it('is open when no plan marks the resource exclusive', () => {
    expect(evaluateAccess(ctx({ gameId: FIFA }), [held(free)], current).allowed).toBe(true);
  });
  it('requires a membership from the allowed plan set and reports membership_required otherwise', () => {
    const r = evaluateAccess(ctx({ gameId: GTA6 }), [held(free)], current);
    expect(r).toMatchObject({ allowed: false, reason: 'membership_required' });
    expect(evaluateAccess(ctx({ gameId: GTA6 }), [held(free), held(premium)], current)).toMatchObject({ allowed: true });
  });
  it('policy 9: the membership must cover the entire reserved interval, including a shifted one', () => {
    const endsNoon = held(premium, '2030-01-01T00:00:00Z', '2030-01-07T06:30:00Z'); // ends 12:00 IST
    expect(evaluateAccess(ctx({ gameId: GTA6, minutes: 90 }), [endsNoon], current).allowed).toBe(true); // 10:00-11:30
    const shifted = evaluateAccess(ctx({ gameId: GTA6, start: '2030-01-07T05:30:00Z', minutes: 90 }), [endsNoon], current); // 11:00-12:30
    expect(shifted).toMatchObject({ allowed: false, reason: 'interval_not_covered' });
    expect(evaluateAccess(ctx({ gameId: GTA6, start: '2030-01-07T07:30:00Z' }), [endsNoon], current).reason).toBe('membership_required'); // after expiry
  });
  it('an explicit deny wins over any grant and over discounts', () => {
    const denyGta = plan('Restricted', [rule('access', { type: 'deny' }, { eq: { field: 'gameId', value: GTA6 } }), rule('discount', { type: 'percent', basisPoints: 5000 })]);
    const r = evaluateAccess(ctx({ gameId: GTA6 }), [held(premium), held(denyGta)], current);
    expect(r).toMatchObject({ allowed: false, reason: 'denied' });
    expect(r.trace[0]?.reason).toMatch(/deny overrides/);
  });
});

describe('policy 1, 8: benefit application, rounding and deterministic stacking', () => {
  it('applies fixed discounts before percentages, rounds once per line half-up, never goes negative', () => {
    const v = plan('A', [fixed(1000), pct(1000)]);
    const r = applyBenefits(lines(15000), [v], ctx());
    // (15000 - 1000) = 14000, 10% = 1400 -> 12600
    expect(r.lines[0]).toMatchObject({ fixedDiscountMinor: 1000, percentDiscountMinor: 1400, payableMinor: 12600, discountMinor: 2400 });
    const half = applyBenefits(lines(15), [plan('B', [pct(1000)])], ctx()); // 1.5 -> 2 (half-up)
    expect(half.lines[0]?.percentDiscountMinor).toBe(2);
    const cap = applyBenefits(lines(500), [plan('C', [fixed(900), pct(5000)])], ctx());
    expect(cap.lines[0]).toMatchObject({ fixedDiscountMinor: 500, percentDiscountMinor: 0, payableMinor: 0 });
    expect(cap.trace.some((t) => /capped/.test(t.reason))).toBe(true);
    const over = applyBenefits(lines(1000), [plan('D', [pct(8000), pct(8000)])], ctx()); // summed percentage caps at 100%
    expect(over.lines[0]?.payableMinor).toBe(0);
  });
  it('special tariffs only apply when lower than the charge and the lowest one wins', () => {
    const v = plan('T', [rule('special_tariff', { amountMinor: '9000' }), rule('special_tariff', { amountMinor: '8000' }), rule('special_tariff', { amountMinor: '99999' })]);
    const r = applyBenefits(lines(10000), [v], ctx());
    expect(r.lines[0]).toMatchObject({ specialTariffMinor: 8000, payableMinor: 8000 });
    expect(r.trace.filter((t) => t.outcome === 'rejected')).toHaveLength(2);
    expect(r.trace.filter((t) => t.outcome === 'applied')).toHaveLength(1);
  });
  it('line-scoped predicates target a line kind and traces list applied and rejected rules', () => {
    const v = plan('G', [pct(5000, { eq: { field: 'lineKind', value: 'game' } })]);
    const r = applyBenefits(lines(10000, 4000), [v], ctx());
    expect(r.lines.map((l) => l.payableMinor)).toEqual([10000, 2000]);
    expect(r.trace.some((t) => t.outcome === 'rejected' && t.lineNo === 1)).toBe(true);
    expect(r.trace.some((t) => t.outcome === 'applied' && t.lineNo === 2)).toBe(true);
  });
  it('policy 1: stackable plans combine only when every participant permits it', () => {
    const a = plan('A', [pct(1000)], { stackable: true });
    const b = plan('B', [fixed(500)], { stackable: true });
    const c = plan('C', [pct(1500)], { stackable: false });
    const all = chooseBenefits(lines(10000), [a, b, c], ctx());
    // stacked A+B: 10000-500=9500, 10% -> 8550 ; C alone: 8500 ; best non-stacking alternative wins by lowest payable
    expect(all.result.totalPayableMinor).toBe(8500);
    expect(all.selectedVersionIds).toEqual([c.versionId]);
    expect(all.mode).toBe('single');
    const stackedWins = chooseBenefits(lines(10000), [a, b], ctx());
    expect(stackedWins).toMatchObject({ mode: 'stacked', selectedVersionIds: [a.versionId, b.versionId].sort() });
    expect(stackedWins.result.totalPayableMinor).toBe(8550);
    const notPermitted = chooseBenefits(lines(10000), [a, plan('N', [fixed(500)], { stackable: false })], ctx());
    expect(notPermitted.mode).toBe('single'); // a non-stackable plan never joins a stack
  });
  it('ties resolve by plan priority, then by stable version id; evaluation order does not matter', () => {
    const hi = plan('Hi', [pct(1000)], { priority: 10 });
    const lo = plan('Lo', [pct(1000)], { priority: 50 });
    expect(chooseBenefits(lines(10000), [lo, hi], ctx()).selectedVersionIds).toEqual([hi.versionId]);
    expect(chooseBenefits(lines(10000), [hi, lo], ctx()).selectedVersionIds).toEqual([hi.versionId]);
    const x = plan('X', [pct(1000)], { priority: 20 });
    const y = plan('Y', [pct(1000)], { priority: 20 });
    const first = chooseBenefits(lines(10000), [x, y], ctx()).selectedVersionIds;
    expect(chooseBenefits(lines(10000), [y, x], ctx()).selectedVersionIds).toEqual(first);
    expect(first).toEqual([[x.versionId, y.versionId].sort()[0]]);
  });
  it('reports no benefit when nothing lowers the charge (default free plan)', () => {
    const r = chooseBenefits(lines(10000), [plan('Free', [])], ctx());
    expect(r).toMatchObject({ mode: 'none', selectedVersionIds: [] });
    expect(r.result.totalPayableMinor).toBe(10000);
  });
});

describe('policies 3, 5, 6, 7: reserve earliest-expiry-first, reward coverage, earning', () => {
  const g = (id: string, expires: string, available: number) => ({ id, expiresAt: d(expires), available });
  it('reserves earliest expiry first and only grants that stay valid through the interval end', () => {
    const grants = [g('b', '2030-03-01T00:00:00Z', 30), g('a', '2030-02-01T00:00:00Z', 20), g('c', '2030-01-10T00:00:00Z', 60)];
    expect(selectReservation(grants, 40, d('2030-01-07T05:30:00Z'))).toEqual([{ grantId: 'c', minutes: 40 }]);
    expect(selectReservation(grants, 70, d('2030-01-07T05:30:00Z'))).toEqual([{ grantId: 'c', minutes: 60 }, { grantId: 'a', minutes: 10 }]);
    // c expires before this interval ends: it is skipped entirely
    expect(selectReservation(grants, 40, d('2030-01-11T00:00:00Z'))).toEqual([{ grantId: 'a', minutes: 20 }, { grantId: 'b', minutes: 20 }]);
    expect(selectReservation(grants, 111, d('2030-01-07T05:30:00Z'))).toBeNull();
  });
  it('expiry boundary: a grant expiring exactly at the interval end is valid, one second earlier is not', () => {
    expect(selectReservation([g('x', '2030-01-07T05:30:00Z', 60)], 60, d('2030-01-07T05:30:00Z'))).toHaveLength(1);
    expect(selectReservation([g('x', '2030-01-07T05:29:59Z', 60)], 60, d('2030-01-07T05:30:00Z'))).toBeNull();
    expect(selectReservation([g('x', '2030-01-10T00:00:00Z', 0)], 1, d('2030-01-07T05:30:00Z'))).toBeNull();
  });
  it('splits reward value proportionally per line after membership benefits, rounding half-up once per line', () => {
    const out = applyReward([{ lineNo: 1, payableMinor: 15000 }, { lineNo: 2, payableMinor: 1001 }], 60, 15);
    expect(out).toEqual([{ lineNo: 1, rewardValueMinor: 3750, payableMinor: 11250 }, { lineNo: 2, rewardValueMinor: 250, payableMinor: 751 }]); // 1001*45/60 = 750.75 -> 751
    expect(applyReward([{ lineNo: 1, payableMinor: 777 }], 60, 60)[0]).toMatchObject({ payableMinor: 0, rewardValueMinor: 777 });
    expect(() => applyReward([{ lineNo: 1, payableMinor: 1 }], 60, 61)).toThrow(RangeError);
  });
  it('coverage is configurable per game and accessory; default covers everything', () => {
    const b = { stationId: S1, gameId: GTA6, accessoryId: null };
    expect(coverageAllows({}, b)).toBe(true);
    expect(coverageAllows({ games: [GTA6] }, b)).toBe(true);
    expect(coverageAllows({ games: [FIFA] }, b)).toBe(false);
    expect(coverageAllows({ games: [FIFA] }, { ...b, gameId: null })).toBe(true); // no game used
    expect(coverageAllows({ accessories: [] }, { ...b, accessoryId: 'acc' })).toBe(false);
    expect(coverageAllows(null, b)).toBe(true);
  });
  it('earning credits PAID reserved minutes only: redeemed minutes are excluded and there is no overrun credit', () => {
    expect(earnableMinutes(60, 0)).toBe(60);
    expect(earnableMinutes(60, 15)).toBe(45);
    expect(earnableMinutes(60, 60)).toBe(0);
  });
  it('progress windows anchor at the first credit, never overlap, and issue repeatable or once-per-window rewards exactly', () => {
    const cfg = { thresholdMinutes: 120, rewardMinutes: 30, periodDays: 30, repeatable: false };
    const t0 = d('2030-01-01T10:00:00Z');
    const a = creditProgress(null, t0, 60, cfg);
    expect(a).toMatchObject({ newWindow: true, paidMinutes: 60, newGrants: 0 });
    expect(a.windowEnd).toEqual(d('2030-01-31T10:00:00Z'));
    const b = creditProgress(a, d('2030-01-10T10:00:00Z'), 60, cfg);
    expect(b).toMatchObject({ newWindow: false, paidMinutes: 120, newGrants: 1, rewardMinutes: 30 });
    const c = creditProgress(b, d('2030-01-11T10:00:00Z'), 240, cfg); // once per window: no second reward
    expect(c.newGrants).toBe(0);
    const edge = creditProgress(c, d('2030-01-31T10:00:00Z'), 60, cfg); // exactly at windowEnd opens a NEW window
    expect(edge).toMatchObject({ newWindow: true, paidMinutes: 60, windowStart: d('2030-01-31T10:00:00Z') });
    const rep = { ...cfg, repeatable: true };
    const r1 = creditProgress(null, t0, 300, rep);
    expect(r1).toMatchObject({ newGrants: 2, rewardMinutes: 60, paidMinutes: 300 }); // floor(300/120)
    expect(creditProgress(r1, d('2030-01-02T10:00:00Z'), 60, rep)).toMatchObject({ newGrants: 1, paidMinutes: 360 }); // crosses 360
  });
});

describe('policy 2: cancellation fee is fixed OR percentage, capped, half-up, minus prior refunds; no-show gets no refund', () => {
  const now = d('2030-01-07T00:00:00Z');
  const start = d('2030-01-07T01:00:00Z');
  const base = DEFAULT_RULES.cancellation;
  it('percentage fee on the captured amount with half-up rounding', () => {
    expect(computeCancellation({ policy: { ...base, mode: 'percent', percent: 12.5 }, capturedMinor: 1001, previousRefundsMinor: 0, startAt: start, now })).toEqual({ feeMinor: 125, refundMinor: 876 });
    expect(computeCancellation({ policy: { ...base, mode: 'percent', percent: 10 }, capturedMinor: 15, previousRefundsMinor: 0, startAt: start, now })).toEqual({ feeMinor: 2, refundMinor: 13 });
  });
  it('fixed fee is capped at the captured amount and earlier refunds are subtracted', () => {
    expect(computeCancellation({ policy: { ...base, mode: 'fixed', fixedMinor: '5000' }, capturedMinor: 3000, previousRefundsMinor: 0, startAt: start, now })).toEqual({ feeMinor: 3000, refundMinor: 0 });
    expect(computeCancellation({ policy: { ...base, mode: 'fixed', fixedMinor: '1000' }, capturedMinor: 10000, previousRefundsMinor: 4000, startAt: start, now })).toEqual({ feeMinor: 1000, refundMinor: 5000 });
  });
  it('a free-cancellation window waives the fee and mode none never charges', () => {
    expect(computeCancellation({ policy: { ...base, mode: 'fixed', fixedMinor: '1000', freeUntilMinutesBefore: 30 }, capturedMinor: 5000, previousRefundsMinor: 0, startAt: start, now }).feeMinor).toBe(0);
    expect(computeCancellation({ policy: { ...base, mode: 'fixed', fixedMinor: '1000', freeUntilMinutesBefore: 90 }, capturedMinor: 5000, previousRefundsMinor: 0, startAt: start, now }).feeMinor).toBe(1000);
    expect(computeCancellation({ policy: base, capturedMinor: 5000, previousRefundsMinor: 0, startAt: start, now })).toEqual({ feeMinor: 0, refundMinor: 5000 });
  });
});

describe('payment provider signatures', () => {
  it('mock gateway verifies payment and webhook signatures in constant time and rejects tampering', () => {
    const p = new MockPaymentProvider('key-secret', 'hook-secret');
    const sig = p.signWebhook('{"a":1}');
    expect(p.verifyWebhookSignature(Buffer.from('{"a":1}'), sig)).toBe(true);
    expect(p.verifyWebhookSignature(Buffer.from('{"a":2}'), sig)).toBe(false);
    expect(p.verifyWebhookSignature(Buffer.from('{"a":1}'), undefined)).toBe(false);
    expect(p.verifyWebhookSignature(Buffer.from('{"a":1}'), 'short')).toBe(false);
    expect(p.verifyPaymentSignature('order_1', 'pay_1', 'deadbeef')).toBe(false);
  });
  it('the Razorpay adapter refuses live keys (never moves real money)', () => {
    expect(() => new RazorpayTestModeProvider('rzp_live_abc', 's', 'w')).toThrow(/test-mode/);
    expect(new RazorpayTestModeProvider('rzp_test_abc', 's', 'w').verifyWebhookSignature(Buffer.from('x'), 'nope')).toBe(false);
  });
  it('the mock gateway is refused in production, and live Razorpay keys are rejected by configuration', () => {
    expect(() => assertGatewayUsable({ name: 'mock' }, 'production')).toThrow(/No payment gateway/);
    expect(() => assertGatewayUsable({ name: 'mock' }, 'test')).not.toThrow();
    expect(() => assertGatewayUsable({ name: 'razorpay' }, 'production')).not.toThrow();
    const env = { NODE_ENV: 'test', APP_ORIGIN: 'http://localhost:3000', API_BASE_URL: 'http://localhost:3001', BETTER_AUTH_URL: 'http://localhost:3001', BETTER_AUTH_SECRET: 'x'.repeat(32), DATABASE_URL: 'postgres://u:p@localhost:5432/d', PAYMENT_PROVIDER: 'razorpay', RAZORPAY_KEY_SECRET: 's', RAZORPAY_WEBHOOK_SECRET: 'w' };
    expect(() => loadConfig({ ...env, RAZORPAY_KEY_ID: 'rzp_live_abc' } as NodeJS.ProcessEnv)).toThrow(/test-mode/);
    expect(loadConfig({ ...env, RAZORPAY_KEY_ID: 'rzp_test_abc' } as NodeJS.ProcessEnv).razorpayKeyId).toBe('rzp_test_abc');
  });
});

describe('included minutes and sessions (U-5 default): windows and allocation', () => {
  const start = new Date('2026-01-01T00:00:00Z');
  const day = 86_400_000;
  const g = (ruleId: string, unit: 'minutes' | 'sessions', remaining: number) => ({ ruleId, membershipId: 'm1', unit, remaining, windowStart: start, windowEnd: null });

  it('uses the whole term as the window unless windowDays is set, and cuts consecutive windows from the term start', () => {
    const end = new Date(start.getTime() + 90 * day);
    expect(includedWindow(start, end, undefined, new Date(start.getTime() + 40 * day))).toEqual({ start, end });
    const w2 = includedWindow(start, end, 30, new Date(start.getTime() + 40 * day));
    expect(w2.start.getTime()).toBe(start.getTime() + 30 * day);
    expect(w2.end!.getTime()).toBe(start.getTime() + 60 * day);
    expect(includedWindow(start, new Date(start.getTime() + 45 * day), 30, new Date(start.getTime() + 44 * day)).end!.getTime()).toBe(start.getTime() + 45 * day);
    expect(includedWindow(start, null, 30, new Date(start.getTime() + 29 * day)).start).toEqual(start);
  });

  it('covers a booking with minutes up to the remaining allowance, never beyond the duration', () => {
    expect(planIncluded(60, [g('a', 'minutes', 45)])).toMatchObject({ coveredMinutes: 45, allocations: [{ ruleId: 'a', unit: 'minutes', amount: 45 }] });
    expect(planIncluded(60, [g('a', 'minutes', 500)])).toMatchObject({ coveredMinutes: 60, allocations: [{ amount: 60 }] });
    expect(planIncluded(60, [g('b', 'minutes', 20), g('a', 'minutes', 30)]).allocations.map((a) => [a.ruleId, a.amount])).toEqual([['a', 30], ['b', 20]]);
    expect(planIncluded(60, [g('a', 'minutes', 0)])).toEqual({ allocations: [], coveredMinutes: 0 });
  });

  it('a session covers the whole booking for one unit and wins over minutes while a session is left', () => {
    const p = planIncluded(90, [g('m', 'minutes', 30), g('s', 'sessions', 2)]);
    expect(p.coveredMinutes).toBe(90);
    expect(p.allocations).toEqual([expect.objectContaining({ ruleId: 's', unit: 'sessions', amount: 1, coveredMinutes: 90 })]);
    expect(planIncluded(90, [g('m', 'minutes', 30), g('s', 'sessions', 0)]).coveredMinutes).toBe(30);
  });
});
