import { majorToMinor, minorToMajor } from "@/features/config-kit/minor";

export interface PricingDraft {
  currency: string;
  /** Base hourly rate in major units, for example "200.00". */
  rate: string;
  durations: { minutes: string; price: string }[];
  players: { players: string; extra: string }[];
}

export interface PricingValues {
  ratePerHourMinor: number;
  currency: string;
  durationTariffs: { minutes: number; priceMinor: number }[];
  playerSurcharges: { players: number; extraPerHourMinor: number }[];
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
    players: rows<{ players: number; extraPerHourMinor: number }>(values.playerSurcharges).map((t) => ({ players: String(t.players), extra: minorToMajor(t.extraPerHourMinor) })),
  };
}

export type PricingErrors = Record<string, string>;

/**
 * Validates a draft. Tariffs must be monotonic: a longer duration never costs less in total,
 * and more players never reduce the per-hour surcharge. Keys are like "durations.1.price".
 */
export function validatePricing(d: PricingDraft): { errors: PricingErrors; values: PricingValues | null } {
  const errors: PricingErrors = {};
  const rate = majorToMinor(d.rate);
  if (rate === null) errors.rate = "Enter an amount such as 200.00";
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
    const extra = majorToMinor(r.extra);
    if (!(players >= 1)) errors[`players.${i}.players`] = "Enter a whole number of players, at least 1";
    if (extra === null) errors[`players.${i}.extra`] = "Enter an amount such as 50.00";
    return { i, players, extra };
  });
  const seenPlayers = new Set<number>();
  for (const r of pl) {
    if (!(r.players >= 1)) continue;
    if (seenPlayers.has(r.players)) errors[`players.${r.i}.players`] = "Each player count can appear once";
    seenPlayers.add(r.players);
  }
  const sortedPl = pl.filter((r) => r.players >= 1 && r.extra !== null && !errors[`players.${r.i}.players`]).sort((a, b) => a.players - b.players);
  for (let k = 1; k < sortedPl.length; k++) {
    if (sortedPl[k].extra! < sortedPl[k - 1].extra!) {
      errors[`players.${sortedPl[k].i}.extra`] = `${sortedPl[k].players} players cannot cost less per hour than ${sortedPl[k - 1].players} players`;
    }
  }

  if (Object.keys(errors).length > 0) return { errors, values: null };
  return {
    errors,
    values: {
      ratePerHourMinor: rate!,
      currency: d.currency,
      durationTariffs: sortedDur.map((r) => ({ minutes: r.minutes, priceMinor: r.priceMinor! })),
      playerSurcharges: sortedPl.map((r) => ({ players: r.players, extraPerHourMinor: r.extra! })),
    },
  };
}

export interface QuoteEstimate {
  lines: { label: string; amountMinor: number }[];
  totalMinor: number;
}

const roundDiv = (n: number, d: number) => Math.floor((n * 2 + d) / (d * 2));

/**
 * Estimate from DRAFT tariffs: an exact duration tariff wins, otherwise the hourly rate is prorated.
 * The surcharge applies for the highest configured player count not above the party size.
 * The server quote is authoritative (memberships and rewards are not modeled here).
 */
export function estimateQuote(v: PricingValues, players: number, minutes: number): QuoteEstimate {
  const lines: QuoteEstimate["lines"] = [];
  const exact = v.durationTariffs.find((t) => t.minutes === minutes);
  const base = exact ? exact.priceMinor : roundDiv(v.ratePerHourMinor * minutes, 60);
  lines.push({ label: exact ? `${minutes} minute tariff` : `${minutes} minutes at the hourly rate`, amountMinor: base });
  const tier = [...v.playerSurcharges].filter((t) => t.players <= players).sort((a, b) => b.players - a.players)[0];
  if (tier && tier.extraPerHourMinor > 0) {
    lines.push({ label: `Player surcharge (${tier.players}+ players)`, amountMinor: roundDiv(tier.extraPerHourMinor * minutes, 60) });
  }
  return { lines, totalMinor: lines.reduce((s, l) => s + l.amountMinor, 0) };
}

/**
 * Estimate for a backend that prices only configured durations (no prorating, no surcharge):
 * the hourly rate is the 60 minute price. Null when the duration has no price.
 */
export function estimateConfigured(v: PricingValues, minutes: number): QuoteEstimate | null {
  const exact = minutes === 60 ? v.ratePerHourMinor : v.durationTariffs.find((t) => t.minutes === minutes)?.priceMinor;
  if (exact === undefined) return null;
  return { lines: [{ label: `${minutes} minute tariff`, amountMinor: exact }], totalMinor: exact };
}
