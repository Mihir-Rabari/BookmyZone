import { majorToMinor, minorToMajor } from "@/features/config-kit/minor";

/** Durations shown as the two columns of the price grid: per hour and 30 minutes. */
export const GRID_MINUTES = ["60", "30"] as const;

export interface PricingDraft {
  currency: string;
  /** Base hourly rate in major units, for example "200.00". */
  rate: string;
  durations: { minutes: string; price: string }[];
  /** Total price for exactly this party size and duration. Overrides the duration tariff for that party size. */
  players: { players: string; minutes: string; price: string }[];
  /** Prices of one station, accessory or game. players "0" means any party size. */
  targets: TargetRow[];
}

export type TargetKind = "station" | "accessory" | "game";
export interface TargetRow {
  kind: TargetKind;
  targetId: string;
  /** base for stations, addon or own for accessories and games. */
  mode: "base" | "addon" | "own";
  players: string;
  minutes: string;
  price: string;
}
export interface TargetLine { targetKind: TargetKind; targetId: string; mode: TargetRow["mode"]; players: number; minutes: number; priceMinor: number }

export interface PricingValues {
  /** Optional: a venue prices per station, accessory and game. Kept when an old tariff has one. */
  ratePerHourMinor?: number;
  currency: string;
  durationTariffs: { minutes: number; priceMinor: number }[];
  playerPrices: { players: number; minutes: number; priceMinor: number }[];
  targetLines?: TargetLine[];
  [extra: string]: unknown;
}

export function draftFromValues(values: Record<string, unknown>): PricingDraft {
  const num = (v: unknown) => (typeof v === "number" ? v : null);
  const rows = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
  const rate = num(values.ratePerHourMinor);
  return {
    currency: typeof values.currency === "string" ? values.currency : "INR",
    rate: rate === null ? "" : minorToMajor(rate),
    durations: rows<{ minutes: number; priceMinor: number }>(values.durationTariffs).map((t) => ({ minutes: String(t.minutes), price: minorToMajor(t.priceMinor) })),
    players: rows<{ players: number; minutes: number; priceMinor: number }>(values.playerPrices).map((t) => ({ players: String(t.players), minutes: String(t.minutes), price: minorToMajor(t.priceMinor) })),
    targets: rows<TargetLine>(values.targetLines).map((t) => ({ kind: t.targetKind, targetId: t.targetId, mode: t.mode, players: String(t.players), minutes: String(t.minutes), price: minorToMajor(t.priceMinor) })),
  };
}

export type PricingErrors = Record<string, string>;

/**
 * Validates a draft. Tariffs must be monotonic: a longer duration never costs less in total,
 * and for the same duration more players never cost less. Keys are like "durations.1.price".
 */
export function validatePricing(d: PricingDraft): { errors: PricingErrors; values: PricingValues | null } {
  const errors: PricingErrors = {};
  const rate = majorToMinor(d.rate);
  if (d.rate.trim() !== "" && rate === null) errors.rate = "Enter an amount such as 200.00";
  if (!/^[A-Z]{3}$/.test(d.currency)) errors.currency = "Use a 3 letter currency code";

  const dur = d.durations.map((r, i) => {
    const minutes = /^\d+$/.test(r.minutes.trim()) ? Number(r.minutes) : NaN;
    const priceMinor = majorToMinor(r.price);
    if (!(minutes >= 1)) errors[`durations.${i}.minutes`] = "Enter whole minutes, at least 1";
    if (priceMinor === null) errors[`durations.${i}.price`] = "Enter an amount such as 150.00";
    return { i, minutes, priceMinor };
  });
  const seenMinutes = new Map<number, number>();
  for (const r of dur) {
    if (!(r.minutes >= 1)) continue;
    if (seenMinutes.has(r.minutes)) errors[`durations.${r.i}.minutes`] = "Each duration can appear once";
    seenMinutes.set(r.minutes, r.i);
  }
  const sortedDur = dur.filter((r) => r.minutes >= 1 && r.priceMinor !== null && !errors[`durations.${r.i}.minutes`]).sort((a, b) => a.minutes - b.minutes);
  for (let k = 1; k < sortedDur.length; k++) {
    if (sortedDur[k].priceMinor! < sortedDur[k - 1].priceMinor!) {
      errors[`durations.${sortedDur[k].i}.price`] = `A ${sortedDur[k].minutes} minute booking cannot cost less than ${sortedDur[k - 1].minutes} minutes`;
    }
  }

  const pl = d.players.map((r, i) => {
    const players = /^\d+$/.test(r.players.trim()) ? Number(r.players) : NaN;
    const minutes = /^\d+$/.test(r.minutes.trim()) ? Number(r.minutes) : NaN;
    const priceMinor = majorToMinor(r.price);
    if (!(players >= 1)) errors[`players.${i}.players`] = "Enter a whole number of players, at least 1";
    if (!(minutes >= 1)) errors[`players.${i}.minutes`] = "Enter whole minutes, at least 1";
    if (priceMinor === null) errors[`players.${i}.price`] = "Enter an amount such as 250.00";
    return { i, players, minutes, priceMinor };
  });
  const seenPlayers = new Set<string>();
  for (const r of pl) {
    if (!(r.players >= 1) || !(r.minutes >= 1)) continue;
    const key = `${r.players}|${r.minutes}`;
    if (seenPlayers.has(key)) errors[`players.${r.i}.players`] = "Each player count and duration can appear once";
    seenPlayers.add(key);
  }
  const okPl = pl.filter((r) => r.players >= 1 && r.minutes >= 1 && r.priceMinor !== null && !errors[`players.${r.i}.players`]);
  for (const r of okPl) {
    const fewer = okPl.filter((o) => o.minutes === r.minutes && o.players < r.players).sort((a, b) => b.players - a.players)[0];
    if (fewer && r.priceMinor! < fewer.priceMinor!) errors[`players.${r.i}.price`] = `${r.players} players cannot cost less for ${r.minutes} minutes than ${fewer.players} players`;
  }
  const sortedPl = okPl.sort((a, b) => a.players - b.players || a.minutes - b.minutes);

  const seenTargets = new Set<string>();
  const targetLines: TargetLine[] = [];
  d.targets.forEach((r, i) => {
    const players = /^\d+$/.test(r.players.trim()) ? Number(r.players) : NaN;
    const minutes = /^\d+$/.test(r.minutes.trim()) ? Number(r.minutes) : NaN;
    const priceMinor = majorToMinor(r.price);
    if (!(players >= 0)) errors[`targets.${i}.price`] = "Enter a whole number of players";
    else if (!(minutes >= 1)) errors[`targets.${i}.price`] = "Enter whole minutes, at least 1";
    else if (priceMinor === null) errors[`targets.${i}.price`] = "Enter an amount such as 150.00";
    else {
      const key = `${r.kind}|${r.targetId}|${r.mode}|${players}|${minutes}`;
      if (seenTargets.has(key)) errors[`targets.${i}.price`] = "This price is entered twice";
      seenTargets.add(key);
      targetLines.push({ targetKind: r.kind, targetId: r.targetId, mode: r.mode, players, minutes, priceMinor });
    }
  });

  if (Object.keys(errors).length > 0) return { errors, values: null };
  return {
    errors,
    values: {
      ...(rate !== null ? { ratePerHourMinor: rate } : {}),
      currency: d.currency,
      durationTariffs: sortedDur.map((r) => ({ minutes: r.minutes, priceMinor: r.priceMinor! })),
      playerPrices: sortedPl.map((r) => ({ players: r.players, minutes: r.minutes, priceMinor: r.priceMinor! })),
      targetLines,
    },
  };
}

export interface QuoteEstimate {
  lines: { label: string; amountMinor: number }[];
  totalMinor: number;
}

/**
 * Estimate from DRAFT tariffs, the way the backend prices a configured duration: a price for exactly the party size
 * wins, otherwise the price without a party size. The hourly rate is the 60 minute price and nothing is prorated:
 * null when the duration has no price. The server quote is authoritative (memberships and rewards are not modeled here).
 */
export function estimateQuote(v: PricingValues, players: number, minutes: number): QuoteEstimate | null {
  const forParty = v.playerPrices.find((t) => t.players === players && t.minutes === minutes);
  if (forParty) return { lines: [{ label: `${minutes} minute tariff for ${players} players`, amountMinor: forParty.priceMinor }], totalMinor: forParty.priceMinor };
  const base = minutes === 60 ? v.ratePerHourMinor : v.durationTariffs.find((t) => t.minutes === minutes)?.priceMinor;
  if (base === undefined) return null;
  return { lines: [{ label: `${minutes} minute tariff`, amountMinor: base }], totalMinor: base };
}

/** Row index in `draft.targets` for one price cell, or -1. */
export function targetIndex(rows: TargetRow[], kind: TargetKind, targetId: string, players: number, minutes: number, mode: TargetRow["mode"] = "base"): number {
  return rows.findIndex((r) => r.kind === kind && r.targetId === targetId && r.mode === mode && r.players === String(players) && r.minutes === String(minutes));
}

/** Sets one price cell. A blank price removes the line, which makes that option not bookable (for a 30 minute cell) or unpriced. */
export function setTargetPrice(rows: TargetRow[], key: Omit<TargetRow, "price" | "players" | "minutes"> & { players: number; minutes: number }, price: string): TargetRow[] {
  const i = targetIndex(rows, key.kind, key.targetId, key.players, key.minutes, key.mode);
  if (price.trim() === "") return i < 0 ? rows : rows.filter((_, k) => k !== i);
  if (i < 0) return [...rows, { kind: key.kind, targetId: key.targetId, mode: key.mode, players: String(key.players), minutes: String(key.minutes), price }];
  return rows.map((r, k) => (k === i ? { ...r, price } : r));
}

/** Party sizes that already have a price for any station, ascending. 0 is "any party size". */
export function targetPlayerCounts(rows: TargetRow[]): number[] {
  return [...new Set(rows.filter((r) => r.kind === "station").map((r) => Number(r.players)))].filter((n) => n >= 0).sort((a, b) => a - b);
}

/** Drops the station lines of a party size. */
export function removeTargetPlayerCount(rows: TargetRow[], n: number): TargetRow[] {
  return rows.filter((r) => !(r.kind === "station" && r.players === String(n)));
}
