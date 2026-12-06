import { AppException } from '../../common/errors/app-exception';

export type TariffTarget = 'station' | 'station_type' | 'game' | 'accessory';
export type TariffMode = 'base' | 'addon' | 'own';

export interface TariffLine {
  targetKind: TariffTarget;
  targetId: string;
  playerCount: number | null;
  durationMinutes: number;
  /** Integer minor units (paise). */
  amountMinor: number;
  mode: TariffMode;
}

export interface PriceInput {
  stationId: string;
  stationTypeId: string;
  /** Bundle booking: the bundle's own prices replace the station price (member stations are not priced separately). */
  bundle?: { id: string; ratePerHourMinor: number; halfHourPriceMinor: number | null } | null;
  gameId?: string | null;
  gameMode?: 'free' | 'addon' | 'own' | null;
  accessoryId?: string | null;
  accessoryMode?: 'free' | 'addon' | 'own' | null;
  /** Several accessories (max per booking is a venue setting). When present it replaces accessoryId/accessoryMode. */
  accessories?: { id: string; mode: 'free' | 'addon' | 'own' }[];
  players: number;
  durationMinutes: number;
  tariff: TariffLine[];
}

export interface PricedLine {
  kind: 'station' | 'station_type' | 'game' | 'accessory' | 'bundle';
  targetId: string;
  mode: TariffMode;
  amountMinor: number;
  provenance: { rule: string; matchedPlayerCount: number | null; composition?: string };
}

export interface PriceResult {
  lines: PricedLine[];
  totalMinor: number;
}

function match(tariff: TariffLine[], kind: TariffTarget, id: string, mode: TariffMode, players: number): TariffLine[] {
  const all = tariff.filter((l) => l.targetKind === kind && l.targetId === id && l.mode === mode);
  const exact = all.filter((l) => l.playerCount === players);
  return [...exact, ...all.filter((l) => l.playerCount === null && !exact.some((e) => e.durationMinutes === l.durationMinutes))];
}

const at = (lines: TariffLine[], minutes: number) => lines.find((l) => l.durationMinutes === minutes);

export interface Component {
  amountMinor: number;
  playerCount: number | null;
  composition: string;
}

/**
 * Price of one item for a duration. An exact configured duration line wins. Otherwise whole hours x the hourly line (60) plus,
 * for a trailing half hour, the custom 30 minute line. A missing 30 minute line means the half hour is not bookable
 * ('half_hour_blocked'); any other missing line gives null (PRICE_MISSING).
 */
export function composeDuration(lines: TariffLine[], duration: number): Component | null | 'half_hour_blocked' {
  const exact = at(lines, duration);
  if (exact) return { amountMinor: exact.amountMinor, playerCount: exact.playerCount, composition: `${duration}min` };
  const hours = Math.floor(duration / 60);
  const rem = duration % 60;
  if (rem !== 0 && rem !== 30) return null;
  const hourly = at(lines, 60);
  const half = at(lines, 30);
  if (rem === 30) {
    if (!half) return hourly || lines.length ? 'half_hour_blocked' : null;
    if (hours > 0 && !hourly) return null;
    return { amountMinor: hours * (hourly?.amountMinor ?? 0) + half.amountMinor, playerCount: (hourly ?? half).playerCount, composition: hours ? `${hours}x60min+30min` : '30min' };
  }
  if (!hourly) return null;
  return { amountMinor: hours * hourly.amountMinor, playerCount: hourly.playerCount, composition: `${hours}x60min` };
}

function missing(kind: string, id: string, mode: TariffMode, input: PriceInput, blocked: boolean): never {
  const details = { targetKind: kind, targetId: id, mode, durationMinutes: input.durationMinutes, players: input.players };
  if (blocked) throw new AppException('HALF_HOUR_NOT_BOOKABLE', `A half hour is not bookable: no 30 minute price is configured for this ${kind.replace('_', ' ')}`, { details });
  throw new AppException('PRICE_MISSING', `No ${mode} price is configured for this ${kind.replace('_', ' ')}, duration and player count`, { details });
}

function resolve(lines: TariffLine[], kind: string, id: string, mode: TariffMode, input: PriceInput): Component {
  const c = composeDuration(lines, input.durationMinutes);
  if (c === 'half_hour_blocked') return missing(kind, id, mode, input, true);
  if (!c) return missing(kind, id, mode, input, false);
  return c;
}

const need = (tariff: TariffLine[], kind: TariffTarget, id: string, mode: TariffMode, input: PriceInput) => resolve(match(tariff, kind, id, mode, input.players), kind, id, mode, input);

/**
 * Pure pricing. Precedence for the BASE charge: a game priced `own` replaces the base, else an accessory priced `own` does,
 * else the bundle's price (bundle booking) or the station's tariff (falling back to its station type only when the station has no
 * base line at all). Games/accessories priced `addon` add a line on top (add-ons stack on whichever base wins). `free` adds nothing.
 * Every item is priced on its own by composeDuration, so a blank 30 minute price on ANY involved item blocks half-hour durations.
 * All amounts are integer paise.
 */
export function priceBooking(input: PriceInput): PriceResult {
  const lines: PricedLine[] = [];
  const push = (kind: PricedLine['kind'], targetId: string, mode: TariffMode, c: Component, rule: string) =>
    lines.push({ kind, targetId, mode, amountMinor: c.amountMinor, provenance: { rule, matchedPlayerCount: c.playerCount, composition: c.composition } });
  const accessories = input.accessories ?? (input.accessoryId ? [{ id: input.accessoryId, mode: input.accessoryMode ?? 'free' }] : []);
  const ownAcc = accessories.find((a) => a.mode === 'own');

  if (input.gameId && input.gameMode === 'own') {
    push('game', input.gameId, 'own', need(input.tariff, 'game', input.gameId, 'own', input), 'game_own_overrides_base');
  } else if (ownAcc) {
    push('accessory', ownAcc.id, 'own', need(input.tariff, 'accessory', ownAcc.id, 'own', input), 'accessory_own_overrides_base');
  } else if (input.bundle) {
    const b = input.bundle;
    const bl: TariffLine[] = [{ targetKind: 'station', targetId: b.id, playerCount: null, durationMinutes: 60, amountMinor: b.ratePerHourMinor, mode: 'base' }];
    if (b.halfHourPriceMinor !== null) bl.push({ targetKind: 'station', targetId: b.id, playerCount: null, durationMinutes: 30, amountMinor: b.halfHourPriceMinor, mode: 'base' });
    push('bundle', b.id, 'base', resolve(bl, 'bundle', b.id, 'base', input), 'bundle_base');
  } else if (match(input.tariff, 'station', input.stationId, 'base', input.players).length) {
    push('station', input.stationId, 'base', need(input.tariff, 'station', input.stationId, 'base', input), 'station_base');
  } else {
    push('station_type', input.stationTypeId, 'base', need(input.tariff, 'station_type', input.stationTypeId, 'base', input), 'station_type_base');
  }
  if (input.gameId && input.gameMode === 'addon') push('game', input.gameId, 'addon', need(input.tariff, 'game', input.gameId, 'addon', input), 'game_addon');
  for (const a of accessories) {
    if (a.mode === 'addon') push('accessory', a.id, 'addon', need(input.tariff, 'accessory', a.id, 'addon', input), 'accessory_addon');
    // Extra own-priced accessories beyond the one that won the base stack as additional charges.
    else if (a.mode === 'own' && a.id !== ownAcc?.id) push('accessory', a.id, 'own', need(input.tariff, 'accessory', a.id, 'own', input), 'accessory_own_extra');
  }

  const totalMinor = lines.reduce((s, l) => s + l.amountMinor, 0);
  if (!Number.isSafeInteger(totalMinor)) throw new AppException('INVALID_CONFIG', 'Price total exceeds the supported range');
  return { lines, totalMinor };
}

export interface TariffProblem {
  path: string;
  message: string;
  code: string;
}

/** How many people each target can seat; a price for more players than that can never apply. */
export interface SeatCapacity {
  /** maxPlayers per active station id. */
  station: Map<string, number>;
  /** Largest maxPlayers among the active stations of a station type. A type with no stations is absent (nothing to compare). */
  stationType: Map<string, number>;
  /** Largest maxPlayers anywhere in the venue, for game and accessory lines. 0 when the venue has no stations. */
  venue: number;
}

/**
 * A line with a player count must be usable: the count cannot exceed what the target seats, because a booking is refused
 * above the station maxPlayers (INVALID_PLAYER_COUNT), so that price could never be charged.
 */
export function validateTariffCapacity(lines: TariffLine[], cap: SeatCapacity): TariffProblem[] {
  const problems: TariffProblem[] = [];
  lines.forEach((l, i) => {
    if (l.playerCount === null) return;
    const max = l.targetKind === 'station' ? cap.station.get(l.targetId) : l.targetKind === 'station_type' ? cap.stationType.get(l.targetId) : cap.venue > 0 ? cap.venue : undefined;
    if (max !== undefined && l.playerCount > max) {
      problems.push({ path: `lines.${i}.playerCount`, message: `a price for ${l.playerCount} players cannot apply: the most this ${l.targetKind.replace('_', ' ')} seats is ${max}`, code: 'players_exceed_capacity' });
    }
  });
  return problems;
}

/** Validates a candidate tariff: integer non-negative paise, unique keys, and price never decreasing as duration grows. */
export function validateTariff(lines: TariffLine[]): TariffProblem[] {
  const problems: TariffProblem[] = [];
  const seen = new Set<string>();
  lines.forEach((l, i) => {
    if (!Number.isSafeInteger(l.amountMinor) || l.amountMinor < 0) problems.push({ path: `lines.${i}.amountMinor`, message: 'must be a non-negative integer (paise)', code: 'invalid' });
    if (!Number.isInteger(l.durationMinutes) || l.durationMinutes <= 0) problems.push({ path: `lines.${i}.durationMinutes`, message: 'must be a positive integer', code: 'invalid' });
    if ((l.mode === 'own' && l.targetKind !== 'game' && l.targetKind !== 'accessory') || (l.mode === 'addon' && l.targetKind !== 'game' && l.targetKind !== 'accessory') || (l.mode === 'base' && (l.targetKind === 'game' || l.targetKind === 'accessory'))) {
      problems.push({ path: `lines.${i}.mode`, message: `mode ${l.mode} is not valid for target ${l.targetKind}`, code: 'invalid' });
    }
    const k = `${l.targetKind}|${l.targetId}|${l.mode}|${l.playerCount ?? 0}|${l.durationMinutes}`;
    if (seen.has(k)) problems.push({ path: `lines.${i}`, message: 'duplicate price for the same target, mode, players and duration', code: 'duplicate' });
    seen.add(k);
  });
  const groups = new Map<string, TariffLine[]>();
  for (const l of lines) {
    const k = `${l.targetKind}|${l.targetId}|${l.mode}|${l.playerCount ?? 0}`;
    (groups.get(k) ?? groups.set(k, []).get(k)!).push(l);
  }
  for (const [k, g] of groups) {
    const sorted = [...g].sort((a, b) => a.durationMinutes - b.durationMinutes);
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i]!.amountMinor < sorted[i - 1]!.amountMinor) {
        problems.push({
          path: `tariff.${k}`,
          message: `price for ${sorted[i]!.durationMinutes} min (${sorted[i]!.amountMinor}) is lower than for ${sorted[i - 1]!.durationMinutes} min (${sorted[i - 1]!.amountMinor})`,
          code: 'non_monotonic',
        });
      }
    }
  }
  return problems;
}
