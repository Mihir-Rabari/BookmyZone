import { evaluatePredicate, validatePredicate, type EvalContext, type Predicate, type RuleProblem } from './predicate';

export const MAX_RULES_PER_VERSION = 50;
export const RULE_KINDS = ['access', 'discount', 'special_tariff', 'included', 'earn'] as const;
export type RuleKind = (typeof RULE_KINDS)[number];

export interface RuleDef {
  /** Stable rule id (membership_rules.id). Used as the final deterministic tie-breaker and in traces. */
  id: string;
  ruleKind: RuleKind;
  priority: number;
  predicate: Predicate;
  effect: Record<string, unknown>;
  enabled: boolean;
}

export interface PlanVersionRules {
  versionId: string;
  planId: string;
  planName: string;
  versionNo: number;
  stackable: boolean;
  priority: number;
  rules: RuleDef[];
}

export interface HeldMembership {
  membershipId: string;
  startsAt: Date;
  endsAt: Date | null;
  version: PlanVersionRules;
}

export interface TraceEntry {
  ruleId: string | null;
  planVersionId: string | null;
  kind: string;
  outcome: 'applied' | 'rejected' | 'info';
  reason: string;
  lineNo?: number;
  amountMinor?: string;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const digits = (v: unknown) => typeof v === 'string' && /^\d{1,15}$/.test(v);
const posInt = (v: unknown) => Number.isInteger(v) && (v as number) > 0;

/** Validates one declarative rule (effect shape per kind plus the predicate AST). */
export function validateRule(raw: unknown, path: string): RuleProblem[] {
  const problems: RuleProblem[] = [];
  const bad = (p: string, message: string, code = 'invalid') => problems.push({ path: p, message, code });
  if (!isObj(raw)) return [{ path, message: 'rule must be an object', code: 'invalid' }];
  for (const k of Object.keys(raw)) if (!['name', 'ruleKind', 'priority', 'predicate', 'effect', 'enabled'].includes(k)) bad(`${path}.${k}`, 'unknown key', 'unknown_key');
  if (raw['name'] !== undefined && (typeof raw['name'] !== 'string' || raw['name'].trim().length < 1 || raw['name'].length > 120)) bad(`${path}.name`, 'must be a non-empty string of at most 120 characters');
  const kind = raw['ruleKind'];
  if (!RULE_KINDS.includes(kind as RuleKind)) { bad(`${path}.ruleKind`, `must be one of ${RULE_KINDS.join(', ')}`); return problems; }
  if (raw['priority'] !== undefined && !Number.isInteger(raw['priority'])) bad(`${path}.priority`, 'must be an integer');
  if (raw['enabled'] !== undefined && typeof raw['enabled'] !== 'boolean') bad(`${path}.enabled`, 'must be a boolean');
  problems.push(...validatePredicate(raw['predicate'] ?? { all: [] }, `${path}.predicate`));
  const e = raw['effect'];
  if (!isObj(e)) { bad(`${path}.effect`, 'must be an object'); return problems; }
  const only = (allowed: string[]) => { for (const k of Object.keys(e)) if (!allowed.includes(k)) bad(`${path}.effect.${k}`, 'unknown key', 'unknown_key'); };
  switch (kind) {
    case 'access':
      if (e['type'] === 'grant') { only(['type', 'exclusive']); if (e['exclusive'] !== undefined && typeof e['exclusive'] !== 'boolean') bad(`${path}.effect.exclusive`, 'must be a boolean'); }
      else if (e['type'] === 'deny') only(['type']);
      else bad(`${path}.effect.type`, 'must be grant or deny');
      break;
    case 'discount':
      if (e['type'] === 'percent') { only(['type', 'basisPoints']); if (!Number.isInteger(e['basisPoints']) || (e['basisPoints'] as number) < 1 || (e['basisPoints'] as number) > 10000) bad(`${path}.effect.basisPoints`, 'must be an integer 1..10000'); }
      else if (e['type'] === 'fixed') { only(['type', 'amountMinor']); if (!digits(e['amountMinor'])) bad(`${path}.effect.amountMinor`, 'must be a non-negative integer string (paise)'); }
      else bad(`${path}.effect.type`, 'must be percent or fixed');
      break;
    case 'special_tariff':
      only(['amountMinor']);
      if (!digits(e['amountMinor'])) bad(`${path}.effect.amountMinor`, 'must be a non-negative integer string (paise)');
      break;
    case 'earn':
      only(['thresholdMinutes', 'rewardMinutes', 'periodDays', 'expiryDays', 'repeatable']);
      for (const k of ['thresholdMinutes', 'rewardMinutes', 'periodDays', 'expiryDays']) if (!posInt(e[k])) bad(`${path}.effect.${k}`, 'must be a positive integer');
      if (e['repeatable'] !== undefined && typeof e['repeatable'] !== 'boolean') bad(`${path}.effect.repeatable`, 'must be a boolean');
      break;
    case 'included':
      only(['minutes', 'sessions', 'windowDays']);
      if ((e['minutes'] === undefined) === (e['sessions'] === undefined)) bad(`${path}.effect`, 'exactly one of minutes or sessions is required', 'invalid');
      for (const k of ['minutes', 'sessions', 'windowDays']) if (e[k] !== undefined && !(posInt(e[k]) && (e[k] as number) <= 1_000_000)) bad(`${path}.effect.${k}`, 'must be a positive integer');
      break;
  }
  return problems;
}

export function validateRules(raw: unknown, path = 'rules'): RuleProblem[] {
  if (!Array.isArray(raw)) return [{ path, message: 'must be an array', code: 'invalid' }];
  if (raw.length > MAX_RULES_PER_VERSION) return [{ path, message: `at most ${MAX_RULES_PER_VERSION} rules per version`, code: 'too_complex' }];
  return raw.flatMap((r, i) => validateRule(r, `${path}.${i}`));
}

// ---------------------------------------------------------------- access gate

export interface AccessResult {
  allowed: boolean;
  reason: 'ok' | 'denied' | 'membership_required' | 'interval_not_covered';
  trace: TraceEntry[];
}

const matches = (r: RuleDef, ctx: EvalContext) => r.enabled && evaluatePredicate(r.predicate, ctx);
const covers = (m: HeldMembership, ctx: EvalContext) => m.startsAt <= ctx.startAt && (m.endsAt === null || m.endsAt >= ctx.endAt);
const overlaps = (m: HeldMembership, ctx: EvalContext) => m.startsAt < ctx.endAt && (m.endsAt === null || m.endsAt > ctx.startAt);

/**
 * Access gate (always first; discounts and rewards never bypass it).
 * 1. An explicit deny in any held membership overlapping the interval wins over every grant.
 * 2. A context is restricted when some current plan version of the venue has an exclusive grant rule matching it;
 *    the allowed plan set is then exactly the plans whose version holds a matching grant.
 * 3. The membership must cover the WHOLE interval.
 */
export function evaluateAccess(ctx: EvalContext, held: HeldMembership[], currentVersions: PlanVersionRules[]): AccessResult {
  const trace: TraceEntry[] = [];
  for (const m of held.filter((h) => overlaps(h, ctx))) {
    for (const r of m.version.rules.filter((x) => x.ruleKind === 'access' && x.effect['type'] === 'deny' && matches(x, ctx))) {
      trace.push({ ruleId: r.id, planVersionId: m.version.versionId, kind: 'access', outcome: 'applied', reason: 'explicit deny overrides any grant' });
      return { allowed: false, reason: 'denied', trace };
    }
  }
  const gating = currentVersions.flatMap((v) => v.rules.filter((r) => r.ruleKind === 'access' && r.effect['type'] === 'grant' && r.effect['exclusive'] === true && matches(r, ctx)).map((r) => ({ v, r })));
  if (gating.length === 0) {
    trace.push({ ruleId: null, planVersionId: null, kind: 'access', outcome: 'info', reason: 'no exclusive access restriction applies' });
    return { allowed: true, reason: 'ok', trace };
  }
  const granting = (m: HeldMembership) => m.version.rules.find((r) => r.ruleKind === 'access' && r.effect['type'] === 'grant' && matches(r, ctx));
  let sawPartial = false;
  for (const m of [...held].sort((a, b) => a.version.priority - b.version.priority || a.version.versionId.localeCompare(b.version.versionId))) {
    const g = granting(m);
    if (!g) continue;
    if (covers(m, ctx)) {
      trace.push({ ruleId: g.id, planVersionId: m.version.versionId, kind: 'access', outcome: 'applied', reason: 'membership grants access and covers the whole interval' });
      return { allowed: true, reason: 'ok', trace };
    }
    if (overlaps(m, ctx)) sawPartial = true;
    trace.push({ ruleId: g.id, planVersionId: m.version.versionId, kind: 'access', outcome: 'rejected', reason: 'membership does not cover the whole interval' });
  }
  trace.push(...gating.map(({ v, r }) => ({ ruleId: r.id, planVersionId: v.versionId, kind: 'access', outcome: 'info' as const, reason: `restricted: allowed plan "${v.planName}"` })));
  return { allowed: false, reason: sawPartial ? 'interval_not_covered' : 'membership_required', trace };
}

// ---------------------------------------------------------------- benefits and stacking

export interface PriceLineIn {
  lineNo: number;
  kind: string;
  amountMinor: number;
}
export interface BenefitLine {
  lineNo: number;
  kind: string;
  originalMinor: number;
  specialTariffMinor: number | null;
  fixedDiscountMinor: number;
  percentDiscountMinor: number;
  payableMinor: number;
  discountMinor: number;
  appliedRuleIds: string[];
}
export interface BenefitResult {
  lines: BenefitLine[];
  totalPayableMinor: number;
  trace: TraceEntry[];
}

export function roundHalfUp(numerator: bigint, denominator: bigint): bigint {
  return (numerator * 2n + denominator) / (denominator * 2n);
}

const ruleOrder = (a: { v: PlanVersionRules; r: RuleDef }, b: { v: PlanVersionRules; r: RuleDef }) =>
  a.v.priority - b.v.priority || a.r.priority - b.r.priority || a.r.id.localeCompare(b.r.id);

/**
 * Applies the benefits of the given participating plan versions to priced lines.
 * Per line: the lowest matching special tariff (only when below the price), then the sum of fixed discounts
 * (capped at the remaining charge), then the summed percentage (capped at 100%) on the remainder, rounded half-up ONCE per line.
 */
export function applyBenefits(lines: PriceLineIn[], participants: PlanVersionRules[], ctx: EvalContext): BenefitResult {
  const trace: TraceEntry[] = [];
  const all = participants.flatMap((v) => v.rules.map((r) => ({ v, r }))).filter(({ r }) => r.ruleKind === 'discount' || r.ruleKind === 'special_tariff').sort(ruleOrder);
  const out: BenefitLine[] = lines.map((l) => {
    const lctx: EvalContext = { ...ctx, lineKind: l.kind };
    const applied: string[] = [];
    const hit = all.filter(({ r }) => {
      const ok = matches(r, lctx);
      if (!ok) trace.push({ ruleId: r.id, planVersionId: null, kind: r.ruleKind, outcome: 'rejected', reason: r.enabled ? 'predicate not matched' : 'rule disabled', lineNo: l.lineNo });
      return ok;
    });
    let base = l.amountMinor;
    let special: number | null = null;
    const specials = hit.filter((h) => h.r.ruleKind === 'special_tariff');
    // The lowest matching special tariff wins (first in stable rule order on equal prices); it only applies when below the charge.
    const winner = specials.reduce<(typeof specials)[number] | null>((best, h) => (best === null || Number(h.r.effect['amountMinor']) < Number(best.r.effect['amountMinor']) ? h : best), null);
    for (const { v, r } of specials) {
      const price = Number(r.effect['amountMinor']);
      if (winner && r.id === winner.r.id && price < base) { base = price; special = price; applied.push(r.id); trace.push({ ruleId: r.id, planVersionId: v.versionId, kind: 'special_tariff', outcome: 'applied', reason: 'lowest matching special tariff', lineNo: l.lineNo, amountMinor: String(price) }); }
      else trace.push({ ruleId: r.id, planVersionId: v.versionId, kind: 'special_tariff', outcome: 'rejected', reason: price >= l.amountMinor ? 'not lower than the charge' : 'a lower special tariff applies', lineNo: l.lineNo });
    }
    const fixedSum = hit.filter((h) => h.r.ruleKind === 'discount' && h.r.effect['type'] === 'fixed').reduce((s, { v, r }) => { applied.push(r.id); trace.push({ ruleId: r.id, planVersionId: v.versionId, kind: 'discount', outcome: 'applied', reason: 'fixed discount (applied before percentages)', lineNo: l.lineNo, amountMinor: String(r.effect['amountMinor']) }); return s + Number(r.effect['amountMinor']); }, 0);
    const fixed = Math.min(fixedSum, base);
    if (fixedSum > base) trace.push({ ruleId: null, planVersionId: null, kind: 'discount', outcome: 'info', reason: 'fixed discounts capped at the charge (no negative total)', lineNo: l.lineNo });
    const bp = Math.min(10000, hit.filter((h) => h.r.ruleKind === 'discount' && h.r.effect['type'] === 'percent').reduce((s, { v, r }) => { applied.push(r.id); trace.push({ ruleId: r.id, planVersionId: v.versionId, kind: 'discount', outcome: 'applied', reason: 'percentage discount on the remainder', lineNo: l.lineNo, amountMinor: String(r.effect['basisPoints']) }); return s + Number(r.effect['basisPoints']); }, 0));
    const remainder = base - fixed;
    const pct = Number(roundHalfUp(BigInt(remainder) * BigInt(bp), 10000n));
    const payable = remainder - pct;
    return { lineNo: l.lineNo, kind: l.kind, originalMinor: l.amountMinor, specialTariffMinor: special, fixedDiscountMinor: fixed, percentDiscountMinor: pct, payableMinor: payable, discountMinor: l.amountMinor - payable, appliedRuleIds: applied };
  });
  return { lines: out, totalPayableMinor: out.reduce((s, l) => s + l.payableMinor, 0), trace };
}

export interface ChosenBenefits {
  selectedVersionIds: string[];
  mode: 'none' | 'single' | 'stacked';
  result: BenefitResult;
  candidates: { versionIds: string[]; mode: 'single' | 'stacked'; totalPayableMinor: number; priority: number }[];
}

/**
 * Deterministic stacking. Candidates: each membership alone, plus ONE combination of all stackable memberships
 * (benefits combine only if every participating plan permits it). The candidate with the lowest payable amount wins;
 * ties go to the better (lower) plan priority, then to the lexicographically smallest version-id key.
 */
export function chooseBenefits(lines: PriceLineIn[], held: PlanVersionRules[], ctx: EvalContext): ChosenBenefits {
  const unique = [...new Map(held.map((v) => [v.versionId, v])).values()].sort((a, b) => a.versionId.localeCompare(b.versionId));
  const candidates: { versionIds: string[]; mode: 'single' | 'stacked'; participants: PlanVersionRules[] }[] = unique.map((v) => ({ versionIds: [v.versionId], mode: 'single', participants: [v] }));
  const stackable = unique.filter((v) => v.stackable);
  if (stackable.length >= 2) candidates.push({ versionIds: stackable.map((v) => v.versionId), mode: 'stacked', participants: stackable });
  const evaluated = candidates.map((c) => ({ ...c, result: applyBenefits(lines, c.participants, ctx), priority: Math.min(...c.participants.map((p) => p.priority)) }));
  const original = lines.reduce((s, l) => s + l.amountMinor, 0);
  evaluated.sort((a, b) => a.result.totalPayableMinor - b.result.totalPayableMinor || a.priority - b.priority || a.versionIds.join(',').localeCompare(b.versionIds.join(',')));
  const summary = evaluated.map((e) => ({ versionIds: e.versionIds, mode: e.mode, totalPayableMinor: e.result.totalPayableMinor, priority: e.priority }));
  const best = evaluated[0];
  if (!best || best.result.totalPayableMinor >= original) {
    const none = applyBenefits(lines, [], ctx);
    none.trace.push({ ruleId: null, planVersionId: null, kind: 'stacking', outcome: 'info', reason: 'no eligible membership benefit lowers the charge' });
    return { selectedVersionIds: [], mode: 'none', result: none, candidates: summary };
  }
  best.result.trace.unshift({ ruleId: null, planVersionId: null, kind: 'stacking', outcome: 'info', reason: `${best.mode === 'stacked' ? 'stackable plans combined' : 'best single plan chosen'} (lowest payable, then priority, then stable id)` });
  return { selectedVersionIds: best.versionIds, mode: best.mode, result: best.result, candidates: summary };
}

// ---------------------------------------------------------------- included minutes and sessions (U-5 default)

export interface IncludedGrant {
  ruleId: string;
  membershipId: string;
  unit: 'minutes' | 'sessions';
  /** Units still available in the window (allowance minus reserved and consumed usage). */
  remaining: number;
  windowStart: Date;
  windowEnd: Date | null;
}
export interface IncludedAllocation {
  ruleId: string;
  membershipId: string;
  unit: 'minutes' | 'sessions';
  amount: number;
  coveredMinutes: number;
  windowStart: Date;
  windowEnd: Date | null;
}

/**
 * Usage window of a membership term. Without `windowDays` the window is the whole term. With it the term is cut into consecutive
 * windows of that many days anchored at the term start, the last one capped at the term end. `at` is the booking start.
 */
export function includedWindow(termStart: Date, termEnd: Date | null, windowDays: number | undefined, at: Date): { start: Date; end: Date | null } {
  if (!windowDays) return { start: termStart, end: termEnd };
  const span = windowDays * 86_400_000;
  const idx = Math.max(0, Math.floor((at.getTime() - termStart.getTime()) / span));
  const start = new Date(termStart.getTime() + idx * span);
  const end = new Date(start.getTime() + span);
  return { start, end: termEnd && termEnd < end ? termEnd : end };
}

/**
 * Chooses what covers a booking. A session covers the whole booking and costs 1 session; it is used first when one is left.
 * Otherwise included minutes are taken (grants in stable rule-id order) until the duration is covered or the minutes run out.
 */
export function planIncluded(durationMinutes: number, grants: IncludedGrant[]): { allocations: IncludedAllocation[]; coveredMinutes: number } {
  const order = [...grants].filter((g) => g.remaining > 0).sort((a, b) => a.ruleId.localeCompare(b.ruleId) || a.membershipId.localeCompare(b.membershipId));
  const base = (g: IncludedGrant) => ({ ruleId: g.ruleId, membershipId: g.membershipId, unit: g.unit, windowStart: g.windowStart, windowEnd: g.windowEnd });
  const session = order.find((g) => g.unit === 'sessions');
  if (session) return { allocations: [{ ...base(session), amount: 1, coveredMinutes: durationMinutes }], coveredMinutes: durationMinutes };
  const allocations: IncludedAllocation[] = [];
  let left = durationMinutes;
  for (const g of order) {
    if (left <= 0) break;
    const take = Math.min(left, g.remaining);
    allocations.push({ ...base(g), amount: take, coveredMinutes: take });
    left -= take;
  }
  return { allocations, coveredMinutes: durationMinutes - left };
}
