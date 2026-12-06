import { describe, expect, it } from 'vitest';
import { pickWinner, scopeMatches, scopeOverlap, validateScope, type PoolScope, type ScopeFacts, type ScopeUniverse } from '../../src/modules/loyalty/pool-scope';

const PS = 'ps5';
const VR = 'vr';
const universe: ScopeUniverse = { stationTypeIds: [PS, VR], gameIds: ['gta', 'fifa', 'kart'] };
const scope = (o: Partial<PoolScope> = {}): PoolScope => ({
  includedStationTypeIds: [], excludedStationTypeIds: [], includedGameIds: [], excludedGameIds: [], includedAccessoryIds: [], excludedAccessoryIds: [], minPlayers: 1, maxPlayers: null, ...o,
});
const facts = (o: Partial<ScopeFacts> = {}): ScopeFacts => ({ stationTypeIds: [PS], gameId: null, accessoryIds: [], players: 1, ...o });

describe('loyalty pool scope: what a booking is matched against', () => {
  it('an empty scope covers every booking, including one without a game', () => {
    expect(scopeMatches(scope(), facts())).toBe(true);
    expect(scopeMatches(scope(), facts({ gameId: 'gta', players: 6, accessoryIds: ['wheel'] }))).toBe(true);
  });

  it('single-player, multiplayer and "both" on one station type are separated by the player range', () => {
    const single = scope({ includedStationTypeIds: [PS], minPlayers: 1, maxPlayers: 1 });
    const multi = scope({ includedStationTypeIds: [PS], minPlayers: 2 });
    const both = scope({ includedStationTypeIds: [PS] });
    expect([1, 2, 4].map((n) => scopeMatches(single, facts({ players: n })))).toEqual([true, false, false]);
    expect([1, 2, 4].map((n) => scopeMatches(multi, facts({ players: n })))).toEqual([false, true, true]);
    expect([1, 2, 4].map((n) => scopeMatches(both, facts({ players: n })))).toEqual([true, true, true]);
    expect(scopeMatches(both, facts({ stationTypeIds: [VR] }))).toBe(false);
  });

  it('include lists restrict, exclude lists remove, and both can be used together', () => {
    const s = scope({ includedGameIds: ['gta', 'fifa'], excludedGameIds: ['fifa'] }); // exclusion wins over inclusion at the API; here it still removes
    expect(scopeMatches(s, facts({ gameId: 'gta' }))).toBe(true);
    expect(scopeMatches(s, facts({ gameId: 'fifa' }))).toBe(false);
    expect(scopeMatches(s, facts({ gameId: 'kart' }))).toBe(false);
    expect(scopeMatches(s, facts({ gameId: null }))).toBe(false); // an include list needs a game
    const noKart = scope({ excludedGameIds: ['kart'] });
    expect(scopeMatches(noKart, facts({ gameId: null }))).toBe(true);
    expect(scopeMatches(noKart, facts({ gameId: 'kart' }))).toBe(false);
  });

  it('accessories: an include list needs one of them, an exclude list refuses any of them', () => {
    const needsWheel = scope({ includedAccessoryIds: ['wheel'] });
    expect(scopeMatches(needsWheel, facts())).toBe(false);
    expect(scopeMatches(needsWheel, facts({ accessoryIds: ['wheel', 'pad'] }))).toBe(true);
    const noWheel = scope({ excludedAccessoryIds: ['wheel'] });
    expect(scopeMatches(noWheel, facts({ accessoryIds: ['pad', 'wheel'] }))).toBe(false);
    expect(scopeMatches(noWheel, facts({ accessoryIds: ['pad'] }))).toBe(true);
  });

  it('a bundle booking matches on the station types of every member', () => {
    const noVr = scope({ excludedStationTypeIds: [VR] });
    expect(scopeMatches(noVr, facts({ stationTypeIds: [PS, VR] }))).toBe(false);
    expect(scopeMatches(scope({ includedStationTypeIds: [VR] }), facts({ stationTypeIds: [PS, VR] }))).toBe(true);
  });
});

describe('loyalty pool scope: overlap between two pools', () => {
  const single = scope({ includedStationTypeIds: [PS], minPlayers: 1, maxPlayers: 1 });
  const multi = scope({ includedStationTypeIds: [PS], minPlayers: 2 });
  const both = scope({ includedStationTypeIds: [PS] });

  it('single-player and multiplayer on the same type never overlap; "both" overlaps each of them', () => {
    expect(scopeOverlap(single, multi, universe).overlaps).toBe(false);
    const x = scopeOverlap(both, single, universe);
    expect(x.overlaps).toBe(true);
    expect(x.sharedPlayers).toEqual({ min: 1, max: 1 });
    expect(x.sharedStationTypeIds).toEqual([PS]);
    expect(scopeOverlap(both, multi, universe).sharedPlayers).toEqual({ min: 2, max: null });
  });

  it('different station types never overlap', () => {
    expect(scopeOverlap(scope({ includedStationTypeIds: [PS] }), scope({ includedStationTypeIds: [VR] }), universe).overlaps).toBe(false);
    expect(scopeOverlap(scope({ excludedStationTypeIds: [VR] }), scope({ includedStationTypeIds: [VR] }), universe).overlaps).toBe(false);
  });

  it('two "everything" pools overlap, and so does "everything" against a specific game', () => {
    expect(scopeOverlap(scope(), scope(), universe)).toMatchObject({ overlaps: true, sharedGames: 'any' });
    expect(scopeOverlap(scope(), scope({ includedGameIds: ['gta'] }), universe)).toMatchObject({ overlaps: true, sharedGames: ['gta'] });
    expect(scopeOverlap(scope({ includedGameIds: ['gta'] }), scope({ includedGameIds: ['fifa'] }), universe).overlaps).toBe(false);
    expect(scopeOverlap(scope({ excludedGameIds: ['gta'] }), scope({ includedGameIds: ['gta'] }), universe).overlaps).toBe(false);
  });

  it('a pool that needs an accessory the other excludes cannot meet it, but two include lists can', () => {
    expect(scopeOverlap(scope({ includedAccessoryIds: ['wheel'] }), scope({ excludedAccessoryIds: ['wheel'] }), universe).overlaps).toBe(false);
    expect(scopeOverlap(scope({ includedAccessoryIds: ['wheel'] }), scope({ includedAccessoryIds: ['pad'] }), universe).overlaps).toBe(true); // one booking can carry both
    expect(scopeOverlap(scope({ includedAccessoryIds: ['wheel'] }), scope(), universe).overlaps).toBe(true);
  });

  it('player ranges that only touch at a number overlap there', () => {
    const x = scopeOverlap(scope({ minPlayers: 1, maxPlayers: 3 }), scope({ minPlayers: 3, maxPlayers: 5 }), universe);
    expect(x.sharedPlayers).toEqual({ min: 3, max: 3 });
    expect(scopeOverlap(scope({ minPlayers: 1, maxPlayers: 2 }), scope({ minPlayers: 3 }), universe).overlaps).toBe(false);
  });

  it('overlap is symmetric', () => {
    const pairs: [PoolScope, PoolScope][] = [[single, both], [single, multi], [scope(), multi], [scope({ includedGameIds: ['gta'] }), scope({ excludedGameIds: ['gta'] })]];
    for (const [a, b] of pairs) expect(scopeOverlap(a, b, universe).overlaps).toBe(scopeOverlap(b, a, universe).overlaps);
  });
});

describe('loyalty pool scope: priority and validation', () => {
  const p = (id: string, priority: number, day: number) => ({ id, priority, createdAt: new Date(2026, 0, day) });

  it('the highest priority earns; equal priority falls back to the oldest, then the id', () => {
    expect(pickWinner([p('a', 10, 1), p('b', 50, 5), p('c', 30, 2)])?.id).toBe('b');
    expect(pickWinner([p('b', 10, 3), p('a', 10, 1)])?.id).toBe('a');
    expect(pickWinner([p('b', 10, 1), p('a', 10, 1)])?.id).toBe('a');
    expect(pickWinner([])).toBeNull();
  });

  it('refuses something both included and excluded, and a maximum below the minimum', () => {
    expect(validateScope(scope({ includedGameIds: ['gta'], excludedGameIds: ['gta'] })).map((x) => x.path)).toEqual(['includedGameIds']);
    expect(validateScope(scope({ minPlayers: 3, maxPlayers: 2 })).map((x) => x.path)).toEqual(['maxPlayers']);
    expect(validateScope(scope({ includedStationTypeIds: [PS], excludedStationTypeIds: [VR], minPlayers: 2, maxPlayers: 2 }))).toEqual([]);
  });
});
