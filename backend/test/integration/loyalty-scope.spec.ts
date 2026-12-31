import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { ClockService } from '../../src/common/clock';
import { createFixture, idem, type Fixture } from '../helpers/fixture';
import { startHarness, type TestHarness } from '../helpers/test-app';
import { loyaltyMonthStart } from '../helpers/benefits';

const plus = (d: Date, min: number) => new Date(d.getTime() + min * 60_000);

/** Loyalties scoped by station type, players, games and accessories, with priority between overlapping ones. */
describe('loyalty scope, priority and overlap over HTTP (real PostgreSQL)', () => {
  let h: TestHarness;
  let f: Fixture;
  let pool: Pool;
  let clock: ClockService;
  let vrType: string;
  let vrStation: string;
  let wheel: string;
  let seq = 0;
  let slots = 0;
  const monthStart = loyaltyMonthStart();
  const days = (n: number) => plus(clock.now(), n * 1440);
  const start = () => plus(monthStart, (30 + 3 * slots++) * 60);

  beforeAll(async () => {
    h = await startHarness();
    f = await createFixture(h, 'ls', { stations: 4 });
    pool = new Pool({ connectionString: h.databaseUrl, max: 3 });
    clock = h.app.get(ClockService);
    vrType = (await f.post('/station-types', { name: 'VR' })).json.id;
    vrStation = (await f.post('/stations', { typeId: vrType, label: 'V1', maxPlayers: 2 })).json.id;
    wheel = (await f.post('/accessories', { name: 'Wheel', pricingMode: 'free', totalQty: 5, compatibleStationIds: f.stationIds })).json.id;
    const lines = [30, 60, 90, 120].flatMap((m) => [
      { targetKind: 'station_type', targetId: f.typeId, durationMinutes: m, amountMinor: String(m * 250), mode: 'base' },
      { targetKind: 'station_type', targetId: vrType, durationMinutes: m, amountMinor: String(m * 300), mode: 'base' },
    ]);
    const pub = await f.post('/pricing/versions', { expectedVersion: 1, payload: { lines } }, f.admin, idem());
    expect(pub.status, JSON.stringify(pub.json)).toBe(201);
  });
  // Keep the clock in the period being tested, rather than jumping back to the wall-clock month after a completion.
  beforeEach(() => clock.freeze(monthStart));
  afterEach(() => clock.freeze(null));
  afterAll(async () => {
    clock.freeze(null);
    await pool?.end();
    await h?.close();
  });

  const mkPool = async (body: Record<string, unknown>, expected = 201) => {
    const r = await f.post('/loyalty/pools', { name: `lp-${seq++}`, thresholdHours: 1, rewardHours: 1, ...body });
    expect(r.status, JSON.stringify(r.json)).toBe(expected);
    return r.json as { id: string; version: number };
  };
  const mkGame = async () => {
    const r = await f.post('/games', { name: `g-${seq++}`, pricingMode: 'free', compatibleStationIds: [...f.stationIds, vrStation] });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    return r.json.id as string;
  };
  const rewards = async (c: string) => (await f.get(`/customers/${c}/rewards`)).json;
  const hours = async (c: string, poolId: string) => (await rewards(c)).pools.find((p: { poolId: string }) => p.poolId === poolId).hoursThisMonth as number;

  /** Books, checks in, plays the booked minutes and completes. */
  const play = async (o: { c: string; players: number; stationId?: string; gameId?: string; accessoryId?: string; minutes?: number }) => {
    const startAt = start();
    const minutes = o.minutes ?? 60;
    const q = await f.post('/quotes', { customerId: o.c, stationId: o.stationId ?? f.stationIds[0], players: o.players, startAt: startAt.toISOString(), durationMinutes: minutes, ...(o.gameId ? { gameId: o.gameId } : {}), ...(o.accessoryId ? { accessoryId: o.accessoryId } : {}) });
    expect(q.status, JSON.stringify(q.json)).toBe(201);
    const b = await f.book(q.json.quoteId, q.json.total.amountMinor);
    expect(b.status, JSON.stringify(b.json)).toBe(201);
    clock.freeze(plus(startAt, 1));
    const ci = await f.post(`/bookings/${b.json.booking.id}/check-in`, { actualArrivalAt: plus(startAt, 1).toISOString(), expectedVersion: b.json.booking.version }, f.admin, idem());
    expect(ci.status, JSON.stringify(ci.json)).toBe(200);
    clock.freeze(plus(startAt, minutes));
    const done = await f.post(`/sessions/${ci.json.session.id}/complete`, { actualEndAt: plus(startAt, minutes).toISOString(), expectedVersion: ci.json.session.version }, f.admin, idem());
    expect(done.status, JSON.stringify(done.json)).toBe(200);
  };

  describe('single-player, multiplayer and both', () => {
    it('each loyalty earns only for its own player range, and "both" earns where nothing more specific applies', async () => {
      const single = await mkPool({ name: 'PS single', includedStationTypeIds: [f.typeId], minPlayers: 1, maxPlayers: 1, priority: 200 });
      const multi = await mkPool({ name: 'PS multi', includedStationTypeIds: [f.typeId], minPlayers: 2, priority: 200 });
      const both = await mkPool({ name: 'PS any', includedStationTypeIds: [f.typeId], priority: 10 }); // overlaps both, loses to both
      const c = await f.createCustomer('Ranges');
      await play({ c, players: 1 });
      expect([await hours(c, single.id), await hours(c, multi.id), await hours(c, both.id)]).toEqual([1, 0, 0]);
      await play({ c, players: 3 });
      expect([await hours(c, single.id), await hours(c, multi.id), await hours(c, both.id)]).toEqual([1, 1, 0]);
      // switch the single-player loyalty off: the broader one now takes single-player hours
      expect((await f.patch(`/loyalty/pools/${single.id}`, { expectedVersion: single.version, active: false })).status).toBe(200);
      await play({ c, players: 1 });
      expect([await hours(c, single.id), await hours(c, multi.id), await hours(c, both.id)]).toEqual([1, 1, 1]);
    });

    it('a station type outside the loyalty earns nothing in it', async () => {
      const ps = await mkPool({ name: 'PS only', includedStationTypeIds: [f.typeId], minPlayers: 2, maxPlayers: 2, priority: 300 });
      const c = await f.createCustomer('VR');
      await play({ c, players: 2, stationId: vrStation });
      expect(await hours(c, ps.id)).toBe(0);
      await play({ c, players: 2 });
      expect(await hours(c, ps.id)).toBe(1);
    });
  });

  describe('include and exclude lists', () => {
    it('games and accessories can be included or excluded', async () => {
      const gta = await mkGame();
      const fifa = await mkGame();
      const onlyGta = await mkPool({ name: 'GTA only', includedGameIds: [gta], priority: 400 });
      const noFifaNoWheel = await mkPool({ name: 'Everything but FIFA and wheels', excludedGameIds: [fifa], excludedAccessoryIds: [wheel], includedStationTypeIds: [vrType], priority: 410 });
      const c = await f.createCustomer('Lists');
      await play({ c, players: 2, gameId: gta });
      await play({ c, players: 1, gameId: fifa });
      expect(await hours(c, onlyGta.id)).toBe(1);
      await play({ c, players: 2, stationId: vrStation, gameId: fifa });
      await play({ c, players: 2, stationId: vrStation });
      expect(await hours(c, noFifaNoWheel.id)).toBe(1); // the VR hour without a game counts, the FIFA one does not
    });

    it('a loyalty that includes an accessory only counts bookings that carry it', async () => {
      const g = await mkGame();
      const withWheel = await mkPool({ name: 'Wheel hours', includedGameIds: [g], includedAccessoryIds: [wheel], priority: 500 });
      const c = await f.createCustomer('Wheel');
      await play({ c, players: 2, gameId: g });
      expect(await hours(c, withWheel.id)).toBe(0);
      await play({ c, players: 2, gameId: g, accessoryId: wheel });
      expect(await hours(c, withWheel.id)).toBe(1);
    });

    it('refuses something both included and excluded, and a maximum below the minimum', async () => {
      const g = await mkGame();
      for (const bad of [{ includedGameIds: [g], excludedGameIds: [g] }, { minPlayers: 3, maxPlayers: 2 }, { includedStationTypeIds: [vrType], excludedStationTypeIds: [vrType] }, { priority: 0 }, { priority: 1001 }]) {
        await mkPool({ name: `bad-${seq++}`, ...bad }, 400);
      }
    });
  });

  describe('overlap and priority', () => {
    it('two active loyalties at the same priority that can match one booking cannot be saved', async () => {
      const a = await mkPool({ name: 'Tie A', includedStationTypeIds: [vrType], minPlayers: 1, maxPlayers: 2, priority: 600 });
      const clash = await f.post('/loyalty/pools', { name: 'Tie B', thresholdHours: 1, rewardHours: 1, includedStationTypeIds: [vrType], minPlayers: 2, priority: 600 });
      expect(clash.status).toBe(400);
      expect(clash.json.fieldErrors?.[0] ?? clash.json.details?.fieldErrors?.[0]).toMatchObject({ path: 'priority' });
      expect(JSON.stringify(clash.json)).toContain('Tie A');
      // a different priority, a disjoint player range, or switching it off all make it valid
      await mkPool({ name: 'Tie B2', includedStationTypeIds: [vrType], minPlayers: 2, priority: 601 });
      expect((await f.post('/loyalty/pools', { name: 'Tie B3', thresholdHours: 1, rewardHours: 1, includedStationTypeIds: [vrType], minPlayers: 3, priority: 600 })).status).toBe(201);
      expect((await f.post('/loyalty/pools', { name: 'Tie B4', thresholdHours: 1, rewardHours: 1, includedStationTypeIds: [vrType], priority: 600, active: false })).status).toBe(201);
      expect(a.id).toBeTruthy();
    });

    it('editing a loyalty into a tie is refused too', async () => {
      const a = await mkPool({ name: 'Edit A', includedStationTypeIds: [f.typeId], minPlayers: 4, maxPlayers: 4, priority: 700 });
      const b = await mkPool({ name: 'Edit B', includedStationTypeIds: [f.typeId], minPlayers: 1, maxPlayers: 3, priority: 700 });
      const r = await f.patch(`/loyalty/pools/${b.id}`, { expectedVersion: b.version, maxPlayers: 4 });
      expect(r.status).toBe(400);
      expect(a.id).toBeTruthy();
    });

    it('the preview lists the overlaps and who wins, without saving anything', async () => {
      const base = await mkPool({ name: 'Preview base', includedStationTypeIds: [f.typeId], minPlayers: 2, maxPlayers: 3, priority: 800 });
      const before = (await f.get('/loyalty/pools')).json.items.length;
      const wins = (await f.post('/loyalty/pools/preview', { includedStationTypeIds: [f.typeId], priority: 900 })).json;
      expect(wins.blocking).toBe(false);
      expect(wins.overlaps.find((o: { poolId: string }) => o.poolId === base.id)).toMatchObject({ resolution: 'wins', sharedPlayers: { min: 2, max: 3 }, sharedStationTypeIds: [f.typeId] });
      const loses = (await f.post('/loyalty/pools/preview', { includedStationTypeIds: [f.typeId], priority: 5 })).json;
      expect(loses.overlaps.find((o: { poolId: string }) => o.poolId === base.id).resolution).toBe('loses');
      const tie = (await f.post('/loyalty/pools/preview', { includedStationTypeIds: [f.typeId], priority: 800 })).json;
      expect(tie.blocking).toBe(true);
      expect(tie.overlaps.find((o: { poolId: string }) => o.poolId === base.id).resolution).toBe('tie');
      const disjoint = (await f.post('/loyalty/pools/preview', { includedStationTypeIds: [f.typeId], minPlayers: 4, priority: 800 })).json;
      expect(disjoint.overlaps.find((o: { poolId: string }) => o.poolId === base.id)).toBeUndefined();
      // previewing an edit of the pool itself never reports it against itself
      const self = (await f.post('/loyalty/pools/preview', { id: base.id, priority: 800 })).json;
      expect(self.overlaps.find((o: { poolId: string }) => o.poolId === base.id)).toBeUndefined();
      expect((await f.get('/loyalty/pools')).json.items.length).toBe(before);
    });

    it('free hours are redeemable wherever their loyalty accepts the booking, whatever the priority', async () => {
      const low = await mkPool({ name: 'Low priority', includedStationTypeIds: [f.typeId], minPlayers: 2, maxPlayers: 4, priority: 20 });
      await mkPool({ name: 'High priority', includedStationTypeIds: [f.typeId], minPlayers: 2, maxPlayers: 4, priority: 30 });
      const c = await f.createCustomer('Redeem');
      const grant = await pool.query('insert into reward_grants (venue_id, customer_id, loyalty_pool_id, earned_minutes, expires_at, source_event_key) values ($1,$2,$3,60,$4,$5) returning id', [f.v, c, low.id, days(30), `seed:${Math.random()}`]);
      await pool.query("insert into benefit_ledger (venue_id, customer_id, grant_id, kind, minutes_delta, idempotency_key, reason) values ($1,$2,$3,'earn',60,$4,'test seed')", [f.v, c, grant.rows[0].id, `seed-l:${Math.random()}`]);
      const quote = (players: number, stationId: string) => f.post('/quotes', { customerId: c, stationId, players, startAt: start().toISOString(), durationMinutes: 60, rewardSelection: { minutes: 30 } });
      expect((await quote(2, f.stationIds[0]!)).status).toBe(201); // inside its scope although another loyalty earns here
      expect((await quote(1, f.stationIds[0]!)).status).toBe(409); // outside its player range
      expect((await quote(2, vrStation)).status).toBe(409); // outside its station type
    });
  });

  describe('impact and removal', () => {
    it('shows what is touched, and removing a loyalty keeps free hours already earned redeemable', async () => {
      const g = await mkGame();
      const p = await mkPool({ name: 'Doomed', includedGameIds: [g], priority: 950, thresholdHours: 2 });
      const c1 = await f.createCustomer('Impact 1');
      const c2 = await f.createCustomer('Impact 2');
      await play({ c: c1, players: 2, gameId: g });
      const grant = await pool.query('insert into reward_grants (venue_id, customer_id, loyalty_pool_id, earned_minutes, expires_at, source_event_key) values ($1,$2,$3,60,$4,$5) returning id', [f.v, c2, p.id, days(30), `seed:${Math.random()}`]);
      await pool.query("insert into benefit_ledger (venue_id, customer_id, grant_id, kind, minutes_delta, idempotency_key, reason) values ($1,$2,$3,'earn',60,$4,'test seed')", [f.v, c2, grant.rows[0].id, `seed-i:${Math.random()}`]);
      const impact = await f.get(`/loyalty/pools/${p.id}/impact`);
      expect(impact.status, JSON.stringify(impact.json)).toBe(200);
      expect(impact.json).toMatchObject({ poolId: p.id, name: 'Doomed', customersWithProgress: 1, hoursCountedThisMonth: 1, customersWithFreeHours: 1, freeHoursAvailable: 1, bookingsHoldingFreeHours: 0 });

      expect((await f.post(`/loyalty/pools/${p.id}/archive`, { expectedVersion: 99 })).status).toBe(409);
      const arc = await f.post(`/loyalty/pools/${p.id}/archive`, { expectedVersion: p.version, reason: 'retired' });
      expect(arc.status, JSON.stringify(arc.json)).toBe(200);
      expect((await f.get('/loyalty/pools')).json.items.map((x: { id: string }) => x.id)).not.toContain(p.id);
      // stops earning ...
      await play({ c: c1, players: 2, gameId: g });
      expect((await pool.query('select paid_minutes from loyalty_pool_progress where customer_id = $1 and pool_id = $2', [c1, p.id])).rows).toEqual([{ paid_minutes: 60 }]);
      // ... but the free hours already earned still work in its scope
      const q = await f.post('/quotes', { customerId: c2, stationId: f.stationIds[1], players: 2, gameId: g, startAt: start().toISOString(), durationMinutes: 60, rewardSelection: { minutes: 30 } });
      expect(q.status, JSON.stringify(q.json)).toBe(201);
      expect((await f.post(`/loyalty/pools/${p.id}/archive`, { expectedVersion: p.version })).status).toBe(200); // idempotent
    });
  });
});
