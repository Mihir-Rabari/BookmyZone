import { hhmmToMinutes, localParts } from '../../common/time';

/**
 * Declarative predicate AST (membership-rule-engine.md): all/any/not over typed equality, inclusion, range,
 * resource ids and local day/time windows. There is no executable code anywhere in a rule.
 */
export const PREDICATE_FIELDS = ['stationId', 'stationTypeId', 'gameId', 'accessoryId', 'players', 'durationMinutes', 'lineKind'] as const;
export type PredicateField = (typeof PREDICATE_FIELDS)[number];
const NUMERIC_FIELDS: readonly PredicateField[] = ['players', 'durationMinutes'];

export type Predicate =
  | { all: Predicate[] }
  | { any: Predicate[] }
  | { not: Predicate }
  | { eq: { field: PredicateField; value: string | number } }
  | { in: { field: PredicateField; values: (string | number)[] } }
  | { range: { field: 'players' | 'durationMinutes'; min?: number; max?: number } }
  | { window: { weekdays?: number[]; from: string; to: string } };

export const MAX_PREDICATE_DEPTH = 6;
export const MAX_PREDICATE_NODES = 50;

export interface RuleProblem {
  path: string;
  message: string;
  code: string;
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Structural validation with depth and node limits. Returns every problem found (empty when valid). */
export function validatePredicate(raw: unknown, path = 'predicate'): RuleProblem[] {
  const problems: RuleProblem[] = [];
  let nodes = 0;
  const bad = (p: string, message: string, code = 'invalid') => problems.push({ path: p, message, code });
  const value = (field: PredicateField, v: unknown, p: string) => {
    if (NUMERIC_FIELDS.includes(field)) {
      if (!Number.isInteger(v)) bad(p, `${field} expects an integer`);
    } else if (typeof v !== 'string' || (field !== 'lineKind' && !UUID.test(v))) bad(p, `${field} expects ${field === 'lineKind' ? 'a string' : 'a UUID'}`);
  };
  const walk = (n: unknown, p: string, depth: number): void => {
    if (++nodes > MAX_PREDICATE_NODES) {
      if (nodes === MAX_PREDICATE_NODES + 1) bad(p, `predicate has more than ${MAX_PREDICATE_NODES} nodes`, 'too_complex');
      return;
    }
    if (depth > MAX_PREDICATE_DEPTH) return void bad(p, `predicate is nested deeper than ${MAX_PREDICATE_DEPTH}`, 'too_deep');
    if (!isObj(n)) return void bad(p, 'must be an object');
    const keys = Object.keys(n);
    if (keys.length !== 1) return void bad(p, 'must have exactly one operator key');
    const op = keys[0]!;
    const arg = n[op];
    switch (op) {
      case 'all':
      case 'any':
        if (!Array.isArray(arg)) return void bad(`${p}.${op}`, 'must be an array');
        arg.forEach((c, i) => walk(c, `${p}.${op}.${i}`, depth + 1));
        return;
      case 'not':
        return walk(arg, `${p}.not`, depth + 1);
      case 'eq':
      case 'in':
      case 'range': {
        if (!isObj(arg)) return void bad(`${p}.${op}`, 'must be an object');
        const field = arg['field'];
        if (!PREDICATE_FIELDS.includes(field as PredicateField)) return void bad(`${p}.${op}.field`, `unknown field; allowed: ${PREDICATE_FIELDS.join(', ')}`);
        const f = field as PredicateField;
        const allowed = op === 'eq' ? ['field', 'value'] : op === 'in' ? ['field', 'values'] : ['field', 'min', 'max'];
        for (const k of Object.keys(arg)) if (!allowed.includes(k)) bad(`${p}.${op}.${k}`, 'unknown key', 'unknown_key');
        if (op === 'eq') value(f, arg['value'], `${p}.eq.value`);
        else if (op === 'in') {
          if (!Array.isArray(arg['values']) || arg['values'].length === 0 || arg['values'].length > 100) bad(`${p}.in.values`, 'must be a non-empty array of at most 100 values');
          else arg['values'].forEach((v, i) => value(f, v, `${p}.in.values.${i}`));
        } else {
          if (!NUMERIC_FIELDS.includes(f)) bad(`${p}.range.field`, 'range supports players and durationMinutes only');
          const { min, max } = arg as { min?: unknown; max?: unknown };
          if (min === undefined && max === undefined) bad(`${p}.range`, 'needs min or max');
          if ((min !== undefined && !Number.isInteger(min)) || (max !== undefined && !Number.isInteger(max))) bad(`${p}.range`, 'min and max must be integers');
          if (typeof min === 'number' && typeof max === 'number' && min > max) bad(`${p}.range`, 'min must not exceed max');
        }
        return;
      }
      case 'window': {
        if (!isObj(arg)) return void bad(`${p}.window`, 'must be an object');
        for (const k of Object.keys(arg)) if (!['weekdays', 'from', 'to'].includes(k)) bad(`${p}.window.${k}`, 'unknown key', 'unknown_key');
        if (typeof arg['from'] !== 'string' || !HHMM.test(arg['from']) || typeof arg['to'] !== 'string' || !HHMM.test(arg['to'])) bad(`${p}.window`, 'from and to must be HH:MM');
        else if (arg['from'] === arg['to']) bad(`${p}.window`, 'from and to must differ (use two windows for a full day)');
        const wd = arg['weekdays'];
        if (wd !== undefined && (!Array.isArray(wd) || wd.length === 0 || wd.some((d) => !Number.isInteger(d) || (d as number) < 0 || (d as number) > 6))) bad(`${p}.window.weekdays`, 'must be integers 0 (Sunday) to 6');
        return;
      }
      default:
        return void bad(p, `unknown operator "${op}"`, 'unknown_operator');
    }
  };
  walk(raw, path, 1);
  return problems;
}

export interface EvalContext {
  stationId: string;
  stationTypeId: string;
  gameId: string | null;
  accessoryId: string | null;
  players: number;
  durationMinutes: number;
  startAt: Date;
  endAt: Date;
  timezone: string;
  lineKind?: string;
}

/** The whole [startAt,endAt) must lie in ONE occurrence of the window (full interval coverage). */
function windowCovers(w: { weekdays?: number[]; from: string; to: string }, ctx: EvalContext): boolean {
  const from = hhmmToMinutes(w.from);
  const to = hhmmToMinutes(w.to);
  const length = ((to - from) + 1440) % 1440; // overnight windows wrap
  const lp = localParts(ctx.startAt, ctx.timezone);
  const offset = ((lp.minutes - from) + 1440) % 1440;
  const duration = (ctx.endAt.getTime() - ctx.startAt.getTime()) / 60_000;
  if (offset >= length || offset + duration > length) return false;
  // The weekday that owns the window occurrence (a post-midnight start belongs to the previous day's window).
  const ownerWeekday = lp.minutes >= from ? lp.weekday : (lp.weekday + 6) % 7;
  return !w.weekdays || w.weekdays.includes(ownerWeekday);
}

function fieldValue(ctx: EvalContext, field: PredicateField): string | number | null {
  switch (field) {
    case 'stationId': return ctx.stationId;
    case 'stationTypeId': return ctx.stationTypeId;
    case 'gameId': return ctx.gameId;
    case 'accessoryId': return ctx.accessoryId;
    case 'players': return ctx.players;
    case 'durationMinutes': return ctx.durationMinutes;
    case 'lineKind': return ctx.lineKind ?? null;
  }
}

/** Pure evaluation. The predicate must have passed validatePredicate. An empty `all` is true. */
export function evaluatePredicate(p: Predicate, ctx: EvalContext): boolean {
  if ('all' in p) return p.all.every((c) => evaluatePredicate(c, ctx));
  if ('any' in p) return p.any.some((c) => evaluatePredicate(c, ctx));
  if ('not' in p) return !evaluatePredicate(p.not, ctx);
  if ('eq' in p) return fieldValue(ctx, p.eq.field) === p.eq.value;
  if ('in' in p) { const v = fieldValue(ctx, p.in.field); return v !== null && p.in.values.includes(v); }
  if ('range' in p) {
    const v = fieldValue(ctx, p.range.field) as number;
    return (p.range.min === undefined || v >= p.range.min) && (p.range.max === undefined || v <= p.range.max);
  }
  return windowCovers(p.window, ctx);
}
