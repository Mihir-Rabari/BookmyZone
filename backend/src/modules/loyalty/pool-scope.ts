/**
 * What a loyalty pool covers. Every dimension has an include list (empty = no restriction) and an exclude list:
 * station types, games, accessories, plus the number of players (a range). A booking counts towards a pool only when all
 * dimensions accept it. Pure functions, no database access, so the overlap check and the earning rule share one definition.
 */
export interface PoolScope {
  includedStationTypeIds: string[];
  excludedStationTypeIds: string[];
  includedGameIds: string[];
  excludedGameIds: string[];
  includedAccessoryIds: string[];
  excludedAccessoryIds: string[];
  minPlayers: number;
  /** null = no upper limit. */
  maxPlayers: number | null;
}

/** The facts of one booking a scope is tested against. A bundle booking lists the station type of every member station. */
export interface ScopeFacts {
  stationTypeIds: string[];
  gameId: string | null;
  accessoryIds: string[];
  players: number;
}

/** The venue's catalogue, needed to compare "everything" scopes (an empty include list) against each other. */
export interface ScopeUniverse {
  stationTypeIds: string[];
  gameIds: string[];
}

/** The scope columns of a pool row. */
export const scopeOf = (p: { [K in keyof PoolScope]: PoolScope[K] extends number | null ? PoolScope[K] : unknown }): PoolScope => ({
  includedStationTypeIds: p.includedStationTypeIds as string[], excludedStationTypeIds: p.excludedStationTypeIds as string[],
  includedGameIds: p.includedGameIds as string[], excludedGameIds: p.excludedGameIds as string[],
  includedAccessoryIds: p.includedAccessoryIds as string[], excludedAccessoryIds: p.excludedAccessoryIds as string[],
  minPlayers: p.minPlayers, maxPlayers: p.maxPlayers,
});

const any = (list: string[], wanted: string[]) => wanted.some((x) => list.includes(x));

export function scopeMatches(s: PoolScope, f: ScopeFacts): boolean {
  if (f.players < s.minPlayers || (s.maxPlayers !== null && f.players > s.maxPlayers)) return false;
  if (s.includedStationTypeIds.length && !any(s.includedStationTypeIds, f.stationTypeIds)) return false;
  if (any(s.excludedStationTypeIds, f.stationTypeIds)) return false;
  if (s.includedGameIds.length && (f.gameId === null || !s.includedGameIds.includes(f.gameId))) return false;
  if (f.gameId !== null && s.excludedGameIds.includes(f.gameId)) return false;
  if (s.includedAccessoryIds.length && !any(s.includedAccessoryIds, f.accessoryIds)) return false;
  if (any(s.excludedAccessoryIds, f.accessoryIds)) return false;
  return true;
}

export interface ScopeOverlap {
  overlaps: boolean;
  /** Station types both pools accept. */
  sharedStationTypeIds: string[];
  /** Player counts both pools accept. */
  sharedPlayers: { min: number; max: number | null } | null;
  /** true when a booking with no game (or any game) can count in both. */
  sharedGames: 'any' | string[];
}

/** Whether one booking can match both scopes at once, and where. */
export function scopeOverlap(a: PoolScope, b: PoolScope, u: ScopeUniverse): ScopeOverlap {
  const accept = (all: string[], inc: string[], exc: string[]) => (inc.length ? inc : all).filter((x) => !exc.includes(x));
  const typesOf = (s: PoolScope) => accept(u.stationTypeIds, s.includedStationTypeIds, s.excludedStationTypeIds);
  const typesB = new Set(typesOf(b));
  const sharedStationTypeIds = typesOf(a).filter((t) => typesB.has(t));

  const min = Math.max(a.minPlayers, b.minPlayers);
  const max = a.maxPlayers === null ? b.maxPlayers : b.maxPlayers === null ? a.maxPlayers : Math.min(a.maxPlayers, b.maxPlayers);
  const sharedPlayers = max === null || min <= max ? { min, max } : null;

  // Games: an empty include list also accepts a booking without a game.
  const gamesOf = (s: PoolScope) => (s.includedGameIds.length ? s.includedGameIds : u.gameIds).filter((g) => !s.excludedGameIds.includes(g));
  const openA = a.includedGameIds.length === 0;
  const openB = b.includedGameIds.length === 0;
  const gamesB = new Set(gamesOf(b));
  const sharedGameIds = gamesOf(a).filter((g) => gamesB.has(g));
  const sharedGames: 'any' | string[] = openA && openB ? 'any' : sharedGameIds;
  const gamesOverlap = (openA && openB) || sharedGameIds.length > 0;

  // Accessories: one booking may carry several, so two include lists never exclude each other; each side only needs an
  // accessory that neither pool excludes.
  const exc = new Set([...a.excludedAccessoryIds, ...b.excludedAccessoryIds]);
  const reachable = (s: PoolScope) => s.includedAccessoryIds.length === 0 || s.includedAccessoryIds.some((x) => !exc.has(x));
  const accessoriesOverlap = reachable(a) && reachable(b);

  return {
    overlaps: sharedStationTypeIds.length > 0 && sharedPlayers !== null && gamesOverlap && accessoriesOverlap,
    sharedStationTypeIds, sharedPlayers, sharedGames,
  };
}

/** The pool that earns when several match: highest priority first, then oldest, then id, so the choice is always the same. */
export function pickWinner<T extends { id: string; priority: number; createdAt: Date }>(matching: T[]): T | null {
  return [...matching].sort((x, y) => y.priority - x.priority || x.createdAt.getTime() - y.createdAt.getTime() || x.id.localeCompare(y.id))[0] ?? null;
}

export function validateScope(s: PoolScope): { path: string; message: string }[] {
  const out: { path: string; message: string }[] = [];
  const clash = (path: string, inc: string[], exc: string[]) => {
    if (inc.some((x) => exc.includes(x))) out.push({ path, message: 'cannot be both included and excluded' });
  };
  clash('includedStationTypeIds', s.includedStationTypeIds, s.excludedStationTypeIds);
  clash('includedGameIds', s.includedGameIds, s.excludedGameIds);
  clash('includedAccessoryIds', s.includedAccessoryIds, s.excludedAccessoryIds);
  if (s.maxPlayers !== null && s.maxPlayers < s.minPlayers) out.push({ path: 'maxPlayers', message: 'must be at least the minimum players' });
  return out;
}
