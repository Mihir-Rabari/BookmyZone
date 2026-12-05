import { roundHalfUp } from './rule-engine';

export interface GrantBalance {
  id: string;
  expiresAt: Date;
  /** Sum of benefit_ledger deltas for the grant (never negative under the grant lock). */
  available: number;
}

export interface Allocation {
  grantId: string;
  minutes: number;
}

/**
 * Reserve earliest-expiry-first. Only grants that stay valid through the END of the gameplay interval
 * (expiresAt >= endAt) and still have balance are considered; expired grants never revive.
 * Returns null when the eligible balance cannot cover the request.
 */
export function selectReservation(grants: GrantBalance[], minutes: number, intervalEnd: Date): Allocation[] | null {
  if (!Number.isInteger(minutes) || minutes <= 0) return null;
  const eligible = grants.filter((g) => g.available > 0 && g.expiresAt >= intervalEnd).sort((a, b) => a.expiresAt.getTime() - b.expiresAt.getTime() || a.id.localeCompare(b.id));
  const out: Allocation[] = [];
  let left = minutes;
  for (const g of eligible) {
    if (left === 0) break;
    const take = Math.min(g.available, left);
    out.push({ grantId: g.id, minutes: take });
    left -= take;
  }
  return left === 0 ? out : null;
}

export interface RewardLineIn {
  lineNo: number;
  payableMinor: number;
}
export interface RewardLineOut {
  lineNo: number;
  rewardValueMinor: number;
  payableMinor: number;
}

/**
 * Reward coverage per line: the reward covers `rewardMinutes` of `durationMinutes`, so each line's charge
 * (after membership benefits) is reduced proportionally, rounded half-up once per line. Mixed paid/reward
 * allocation is therefore explicit: paidMinutes = duration - rewardMinutes on every line.
 */
export function applyReward(lines: RewardLineIn[], durationMinutes: number, rewardMinutes: number): RewardLineOut[] {
  if (rewardMinutes < 0 || rewardMinutes > durationMinutes) throw new RangeError('reward minutes must be within the booked duration');
  return lines.map((l) => {
    const paid = BigInt(l.payableMinor) * BigInt(durationMinutes - rewardMinutes);
    const payable = Number(roundHalfUp(paid, BigInt(durationMinutes)));
    return { lineNo: l.lineNo, rewardValueMinor: l.payableMinor - payable, payableMinor: payable };
  });
}

export interface ProgramConfig {
  thresholdMinutes: number;
  rewardMinutes: number;
  periodDays: number;
  repeatable: boolean;
}
export interface ProgressState {
  windowStart: Date;
  windowEnd: Date;
  paidMinutes: number;
}
export interface CreditResult {
  windowStart: Date;
  windowEnd: Date;
  paidMinutes: number;
  newGrants: number;
  rewardMinutes: number;
  newWindow: boolean;
}

const DAY_MS = 86_400_000;
const issued = (paid: number, cfg: ProgramConfig) => (cfg.repeatable ? Math.floor(paid / cfg.thresholdMinutes) : paid >= cfg.thresholdMinutes ? 1 : 0);

/**
 * Credits paid reserved minutes to a program. Windows are anchored at the first eligible credit and never overlap:
 * a credit at or after windowEnd opens a new window anchored at that credit. The number of rewards already issued in
 * a window is derived from its prior total (repeatable: floor(total/threshold); otherwise one per window), so the
 * calculation is deterministic and needs no extra state.
 */
export function creditProgress(state: ProgressState | null, at: Date, minutes: number, cfg: ProgramConfig): CreditResult {
  const newWindow = !state || at >= state.windowEnd || at < state.windowStart;
  const windowStart = newWindow ? at : state!.windowStart;
  const windowEnd = newWindow ? new Date(at.getTime() + cfg.periodDays * DAY_MS) : state!.windowEnd;
  const before = newWindow ? 0 : state!.paidMinutes;
  const paidMinutes = before + minutes;
  const newGrants = issued(paidMinutes, cfg) - issued(before, cfg);
  return { windowStart, windowEnd, paidMinutes, newGrants, rewardMinutes: newGrants * cfg.rewardMinutes, newWindow };
}

/** Paid minutes exclude redeemed (reward) minutes; unpaid overrun never counts. */
export function earnableMinutes(reservedMinutes: number, rewardMinutes: number): number {
  return Math.max(0, reservedMinutes - rewardMinutes);
}

export interface Coverage {
  games?: 'all' | string[];
  accessories?: 'all' | string[];
  stations?: 'all' | string[];
}

/** A reward applies to a booking only when every resource used is covered (default: everything). */
export function coverageAllows(cov: Coverage | null | undefined, b: { stationId: string; gameId: string | null; accessoryId: string | null }): boolean {
  const c = cov ?? {};
  const ok = (rule: 'all' | string[] | undefined, id: string | null) => id === null || rule === undefined || rule === 'all' || rule.includes(id);
  return ok(c.stations, b.stationId) && ok(c.games, b.gameId) && ok(c.accessories, b.accessoryId);
}

export function validateCoverage(raw: unknown): { path: string; message: string; code: string }[] {
  if (raw === null || raw === undefined) return [];
  if (typeof raw !== 'object' || Array.isArray(raw)) return [{ path: 'coverage', message: 'must be an object', code: 'invalid' }];
  const out: { path: string; message: string; code: string }[] = [];
  for (const [k, v] of Object.entries(raw)) {
    if (!['games', 'accessories', 'stations'].includes(k)) out.push({ path: `coverage.${k}`, message: 'unknown key', code: 'unknown_key' });
    else if (!(v === 'all' || (Array.isArray(v) && v.length <= 500 && v.every((x) => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x))))) out.push({ path: `coverage.${k}`, message: 'must be "all" or an array of ids', code: 'invalid' });
  }
  return out;
}
