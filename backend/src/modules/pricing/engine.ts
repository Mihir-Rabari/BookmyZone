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
  gameId?: string | null;
  gameMode?: 'free' | 'addon' | 'own' | null;
  accessoryId?: string | null;
  accessoryMode?: 'free' | 'addon' | 'own' | null;
  players: number;
  durationMinutes: number;
  tariff: TariffLine[];
}

export interface PricedLine {
  kind: 'station' | 'station_type' | 'game' | 'accessory';
  targetId: string;
  mode: TariffMode;
  amountMinor: number;
  provenance: { rule: string; matchedPlayerCount: number | null };
}

export interface PriceResult {
  lines: PricedLine[];
  totalMinor: number;
}

function find(tariff: TariffLine[], kind: TariffTarget, id: string, mode: TariffMode, players: number, duration: number): TariffLine | undefined {
  const matches = tariff.filter((l) => l.targetKind === kind && l.targetId === id && l.mode === mode && l.durationMinutes === duration);
  return matches.find((l) => l.playerCount === players) ?? matches.find((l) => l.playerCount === null);
}

function need(tariff: TariffLine[], kind: TariffTarget, id: string, mode: TariffMode, input: PriceInput): TariffLine {
  const l = find(tariff, kind, id, mode, input.players, input.durationMinutes);
  if (!l) {
    throw new AppException('PRICE_MISSING', `No ${mode} price is configured for this ${kind.replace('_', ' ')}, duration and player count`, {
      details: { targetKind: kind, targetId: id, mode, durationMinutes: input.durationMinutes, players: input.players },
    });
  }
  return l;
}

/**
 * Pure pricing. Precedence for the BASE charge: a game priced `own` replaces the station charge, else an accessory priced
 * `own` does, else the station's own tariff (falling back to its station type). Games/accessories priced `addon`
 * add a line on top (add-ons stack). `free` resources add nothing. All amounts are integer paise.
 */
export function priceBooking(input: PriceInput): PriceResult {
  const lines: PricedLine[] = [];
  const push = (kind: PricedLine['kind'], l: TariffLine, rule: string) =>
    lines.push({ kind, targetId: l.targetId, mode: l.mode, amountMinor: l.amountMinor, provenance: { rule, matchedPlayerCount: l.playerCount } });

  if (input.gameId && input.gameMode === 'own') {
    push('game', need(input.tariff, 'game', input.gameId, 'own', input), 'game_own_overrides_base');
  } else if (input.accessoryId && input.accessoryMode === 'own') {
    push('accessory', need(input.tariff, 'accessory', input.accessoryId, 'own', input), 'accessory_own_overrides_base');
  } else {
    const st = find(input.tariff, 'station', input.stationId, 'base', input.players, input.durationMinutes);
    if (st) push('station', st, 'station_base');
    else push('station_type', need(input.tariff, 'station_type', input.stationTypeId, 'base', input), 'station_type_base');
  }
  if (input.gameId && input.gameMode === 'addon') push('game', need(input.tariff, 'game', input.gameId, 'addon', input), 'game_addon');
  if (input.accessoryId && input.accessoryMode === 'addon') push('accessory', need(input.tariff, 'accessory', input.accessoryId, 'addon', input), 'accessory_addon');

  const totalMinor = lines.reduce((s, l) => s + l.amountMinor, 0);
  if (!Number.isSafeInteger(totalMinor)) throw new AppException('INVALID_CONFIG', 'Price total exceeds the supported range');
  return { lines, totalMinor };
}

export interface TariffProblem {
  path: string;
  message: string;
  code: string;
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
