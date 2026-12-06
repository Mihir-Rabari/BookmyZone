import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createFixture, slot, type Fixture } from '../helpers/fixture';
import { startHarness, type TestHarness } from '../helpers/test-app';

/** A station has one primary type (which prices it) and may also count as other types. */
describe('stations with more than one station type over HTTP (real PostgreSQL)', () => {
  let h: TestHarness;
  let f: Fixture;
  let vr: string;
  let wheel: string;
  let rig: string;

  beforeAll(async () => {
    h = await startHarness();
    f = await createFixture(h, 'xt', { stations: 1 });
    vr = (await f.post('/station-types', { name: 'VR' })).json.id;
    wheel = (await f.post('/station-types', { name: 'Wheel' })).json.id;
    const r = await f.post('/stations', { typeId: vr, extraTypeIds: [wheel], label: 'Rig 1', maxPlayers: 1 });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    rig = r.json.id;
  });
  afterAll(async () => { await h?.close(); });

  it('stores and returns the extra types, defaulting to none', async () => {
    expect((await f.get(`/stations/${rig}`)).json).toMatchObject({ typeId: vr, extraTypeIds: [wheel] });
    expect((await f.get(`/stations/${f.stationIds[0]}`)).json.extraTypeIds).toEqual([]);
  });

  it('refuses the primary type as an extra, and a type that does not exist', async () => {
    const same = await f.post('/stations', { typeId: vr, extraTypeIds: [vr], label: 'Bad 1', maxPlayers: 1 });
    expect(same.status).toBe(400);
    const unknown = await f.post('/stations', { typeId: vr, extraTypeIds: ['00000000-0000-4000-8000-000000000000'], label: 'Bad 2', maxPlayers: 1 });
    expect(unknown.status).toBe(400);
  });

  it('finds the station when searching under either of its types', async () => {
    const search = async (stationTypeId: string) => {
      const r = await f.post('/stations/free-search', { startAt: slot(40).toISOString(), durationMinutes: 60, stationTypeId, players: 1 });
      expect(r.status, JSON.stringify(r.json)).toBe(200);
      return (r.json.stations as { stationId: string }[]).map((s) => s.stationId);
    };
    expect(await search(vr)).toContain(rig);
    expect(await search(wheel)).toContain(rig);
    expect(await search(f.typeId)).not.toContain(rig);
  });

  it('can change a station extra types later', async () => {
    const cur = (await f.get(`/stations/${rig}`)).json;
    const u = await f.patch(`/stations/${rig}`, { expectedVersion: cur.version, extraTypeIds: [] });
    expect(u.status, JSON.stringify(u.json)).toBe(200);
    expect(u.json.extraTypeIds).toEqual([]);
  });
});
