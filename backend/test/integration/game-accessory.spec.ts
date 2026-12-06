import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createFixture, slot, type Fixture } from '../helpers/fixture';
import { startHarness, type TestHarness } from '../helpers/test-app';

describe('games and the accessories they work with (real PostgreSQL)', () => {
  let h: TestHarness;
  let f: Fixture;
  let wheel: string;
  let controller: string;
  beforeAll(async () => {
    h = await startHarness();
    f = await createFixture(h, 'ga', { stations: 2 });
    wheel = (await f.post('/accessories', { name: 'Racing wheel', totalQty: 2, compatibleStationIds: f.stationIds })).json.id as string;
    controller = (await f.post('/accessories', { name: 'Extra controller', totalQty: 4, compatibleStationIds: f.stationIds })).json.id as string;
  });
  afterAll(async () => {
    await h?.close();
  });

  const mkGame = async (name: string, compatibleAccessoryIds?: string[]) => {
    const r = await f.post('/games', { name, pricingMode: 'free', compatibleStationIds: f.stationIds, ...(compatibleAccessoryIds ? { compatibleAccessoryIds } : {}) });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    return r.json as { id: string; version: number; compatibleAccessoryIds: string[] };
  };
  const quoteWith = (gameId: string, accessoryId: string, hours: number) => f.quote({ stationId: f.stationIds[0]!, startAt: slot(hours), gameId, accessoryId });

  it('stores the accessories a game works with and returns them on create, get, list and update', async () => {
    const g = await mkGame('Kart Racers', [wheel]);
    expect(g.compatibleAccessoryIds).toEqual([wheel]);
    expect((await f.get(`/games/${g.id}`)).json.compatibleAccessoryIds).toEqual([wheel]);
    const listed = (await f.get('/games')).json.items.find((x: { id: string }) => x.id === g.id);
    expect(listed.compatibleAccessoryIds).toEqual([wheel]);

    const updated = await f.patch(`/games/${g.id}`, { expectedVersion: g.version, compatibleAccessoryIds: [wheel, controller] });
    expect(updated.status, JSON.stringify(updated.json)).toBe(200);
    expect([...updated.json.compatibleAccessoryIds].sort()).toEqual([wheel, controller].sort());

    const cleared = await f.patch(`/games/${g.id}`, { expectedVersion: updated.json.version, compatibleAccessoryIds: [] });
    expect(cleared.status).toBe(200);
    expect(cleared.json.compatibleAccessoryIds).toEqual([]);
  });

  it('a game that lists accessories refuses the others (INCOMPATIBLE_ACCESSORY) and accepts the listed ones', async () => {
    const g = await mkGame('Drift Kings', [wheel]);
    const refused = await quoteWith(g.id, controller, 30);
    expect(refused.status).toBe(422);
    expect(refused.json.code).toBe('INCOMPATIBLE_ACCESSORY');
    const ok = await quoteWith(g.id, wheel, 31);
    expect(ok.status, JSON.stringify(ok.json)).toBe(201);
  });

  it('a game that lists no accessories accepts any accessory that fits the station', async () => {
    const g = await mkGame('Open Play');
    expect(g.compatibleAccessoryIds).toEqual([]);
    expect((await quoteWith(g.id, wheel, 32)).status).toBe(201);
    expect((await quoteWith(g.id, controller, 33)).status).toBe(201);
  });

  it('rejects an accessory id that does not exist in the venue', async () => {
    const r = await f.post('/games', { name: 'Ghost', pricingMode: 'free', compatibleStationIds: f.stationIds, compatibleAccessoryIds: ['11111111-1111-4111-8111-111111111111'] });
    expect(r.status).toBe(400);
    expect(r.json.code).toBe('INVALID_INPUT');
  });
});
