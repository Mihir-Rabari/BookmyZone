import type { LoyaltyPool } from "@/lib/api/schemas";

/**
 * What a loyalty covers: station types, games and accessories (each with an include list, where empty means no restriction, and an
 * exclude list) plus a player range. Mirrors backend/src/modules/loyalty/pool-scope.ts, which stays the source of truth; the UI uses
 * this for the readable summary and the mock API uses it to answer the overlap preview.
 */
export type PoolScope = Pick<
  LoyaltyPool,
  "includedStationTypeIds" | "excludedStationTypeIds" | "includedGameIds" | "excludedGameIds" | "includedAccessoryIds" | "excludedAccessoryIds" | "minPlayers" | "maxPlayers"
>;

export interface ScopeUniverse {
  stationTypeIds: string[];
  gameIds: string[];
}

export interface ScopeOverlap {
  overlaps: boolean;
  sharedStationTypeIds: string[];
  sharedPlayers: { min: number; max: number | null } | null;
  sharedGames: "any" | string[];
}

export function scopeOverlap(a: PoolScope, b: PoolScope, u: ScopeUniverse): ScopeOverlap {
  const accept = (all: string[], inc: string[], exc: string[]) => (inc.length ? inc : all).filter((x) => !exc.includes(x));
  const typesB = new Set(accept(u.stationTypeIds, b.includedStationTypeIds, b.excludedStationTypeIds));
  const sharedStationTypeIds = accept(u.stationTypeIds, a.includedStationTypeIds, a.excludedStationTypeIds).filter((t) => typesB.has(t));

  const min = Math.max(a.minPlayers, b.minPlayers);
  const max = a.maxPlayers === null ? b.maxPlayers : b.maxPlayers === null ? a.maxPlayers : Math.min(a.maxPlayers, b.maxPlayers);
  const sharedPlayers = max === null || min <= max ? { min, max } : null;

  const openA = a.includedGameIds.length === 0;
  const openB = b.includedGameIds.length === 0;
  const gamesOf = (s: PoolScope) => accept(u.gameIds, s.includedGameIds, s.excludedGameIds);
  const gamesB = new Set(gamesOf(b));
  const sharedGameIds = gamesOf(a).filter((g) => gamesB.has(g));
  const gamesOverlap = (openA && openB) || sharedGameIds.length > 0;

  const exc = new Set([...a.excludedAccessoryIds, ...b.excludedAccessoryIds]);
  const reachable = (s: PoolScope) => s.includedAccessoryIds.length === 0 || s.includedAccessoryIds.some((x) => !exc.has(x));

  return {
    overlaps: sharedStationTypeIds.length > 0 && sharedPlayers !== null && gamesOverlap && reachable(a) && reachable(b),
    sharedStationTypeIds,
    sharedPlayers,
    sharedGames: openA && openB ? "any" : sharedGameIds,
  };
}

/** "1 player", "2 or more players", "2 to 4 players", "Any number of players". */
export function describePlayers(min: number, max: number | null): string {
  if (min <= 1 && max === null) return "Any number of players";
  if (max === null) return `${min} or more players`;
  if (min === max) return min === 1 ? "1 player" : `${min} players`;
  return `${min} to ${max} players`;
}

type Names = (ids: string[]) => string[];

/** One line per dimension that restricts something, for the list and the review step. */
export function describeScope(s: PoolScope, names: { types: Names; games: Names; accessories: Names }): { label: string; value: string }[] {
  const out: { label: string; value: string }[] = [];
  const list = (label: string, inc: string[], exc: string[], n: Names, any: string) => {
    if (inc.length) out.push({ label, value: n(inc).join(", ") });
    else out.push({ label, value: any });
    if (exc.length) out.push({ label: `${label} except`, value: n(exc).join(", ") });
  };
  list("Station types", s.includedStationTypeIds, s.excludedStationTypeIds, names.types, "Any station type");
  out.push({ label: "Players", value: describePlayers(s.minPlayers, s.maxPlayers) });
  list("Games", s.includedGameIds, s.excludedGameIds, names.games, "Any game, or none");
  list("Accessories", s.includedAccessoryIds, s.excludedAccessoryIds, names.accessories, "With or without accessories");
  return out;
}

export const emptyScope = (): PoolScope => ({
  includedStationTypeIds: [], excludedStationTypeIds: [], includedGameIds: [], excludedGameIds: [], includedAccessoryIds: [], excludedAccessoryIds: [], minPlayers: 1, maxPlayers: null,
});
