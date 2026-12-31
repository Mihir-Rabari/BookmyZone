import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { ClockService } from '../../src/common/clock';
import { createFixture, idem, type Fixture } from '../helpers/fixture';
import { startHarness, type TestHarness } from '../helpers/test-app';
import { loyaltyMonthStart } from '../helpers/benefits';

const plus = (d: Date, min: number) => new Date(d.getTime() + min * 60_000);

/** Loyalty pools (simulator): separate pools per game, free hours only usable in their own pool, monthly reset with history. */
describe('loyalty pools over HTTP (real PostgreSQL)', () => {
  let h: TestHarness;
  let f: Fixture;
  let pool: Pool;
  let clock: ClockService;
  let arcadeType: string;
  let arcadeStation: string;
  let wheel: string;
  let seq = 0;
  /** Distinct, non-overlapping start per call (stations are shared, so spread the hours out). */
  let slots = 0;
  const monthStart = loyaltyMonthStart();
  const days = (n: number) => plus(clock.now(), n * 1440);
  const start = () => plus(monthStart, (30 + 5 * slots++) * 60);

  beforeAll(async () => {
    h = await startHarness();
    f = await createFixture(h, 'lp', { stations: 4 });
    pool = new Pool({ connectionString: h.databaseUrl, max: 3 });
    clock = h.app.get(ClockService);
    const t = await f.post('/station-types', { name: 'Arcade' });
    arcadeType = t.json.id;
    arcadeStation = (await f.post('/stations', { typeId: arcadeType, label: 'A1', maxPlayers: 4 })).json.id;
    const a = await f.post('/accessories', { name: 'Wheel', pricingMode: 'free', totalQty: 5, compatibleStationIds: [...f.stationIds, arcadeStation] });
    wheel = a.json.id;
    const lines = [30, 60, 90, 120].flatMap((m) => [
      { targetKind: 'station_type', targetId: f.typeId, durationMinutes: m, amountMinor: String(m * 250), mode: 'base' },
      { targetKind: 'station_type', targetId: arcadeType, durationMinutes: m, amountMinor: String(m * 200), mode: 'base' },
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

  const newGame = async (name = `game-${seq++}`) => {
    const r = await f.post('/games', { name, pricingMode: 'free', compatibleStationIds: [...f.stationIds, arcadeStation] });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    return r.json.id as string;
  };
  /** A pool covers specific games unless the body says otherwise, so the pools of one test never overlap. */
  const mkPool = async (body: Record<string, unknown>) => {
    const r = await f.post('/loyalty/pools', { name: `pool-${seq++}`, thresholdHours: 2, rewardHours: 1, ...(body['includedGameIds'] ? {} : { includedGameIds: [await newGame()] }), ...body });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    return r.json as { id: string; version: number };
  };
  /** A new game, added to the pool's game list when a pool is given. */
  const mkGame = async (poolId: string | null, name = `game-${seq++}`) => {
    const id = await newGame(name);
    if (poolId) {
      const cur = (await f.get('/loyalty/pools')).json.items.find((x: { id: string }) => x.id === poolId);
      const r = await f.patch(`/loyalty/pools/${poolId}`, { expectedVersion: cur.version, includedGameIds: [...cur.includedGameIds, id] });
      expect(r.status, JSON.stringify(r.json)).toBe(200);
    }
    return id;
  };
  const rewards = async (c: string) => (await f.get(`/customers/${c}/rewards`)).json;
  const poolSummary = async (c: string, poolId: string) => (await rewards(c)).pools.find((p: any) => p.poolId === poolId);
  const progress = async (c: string, poolId: string) => (await pool.query('select month, paid_minutes, rewards_issued from loyalty_pool_progress where customer_id = $1 and pool_id = $2 order by month', [c, poolId])).rows;

  const quoteBody = (o: { c: string; stationId?: string; gameId?: string; accessoryId?: string; startAt: Date; minutes?: number; reward?: number }) => ({
    customerId: o.c, stationId: o.stationId ?? f.stationIds[0], players: 2, startAt: o.startAt.toISOString(), durationMinutes: o.minutes ?? 60,
    ...(o.gameId ? { gameId: o.gameId } : {}), ...(o.accessoryId ? { accessoryId: o.accessoryId } : {}), ...(o.reward ? { rewardSelection: { minutes: o.reward } } : {}),
  });
  const bookIt = async (o: Parameters<typeof quoteBody>[0]) => {
    const q = await f.post('/quotes', quoteBody(o));
    if (q.status !== 201) return { q, b: q };
    return { q, b: await f.book(q.json.quoteId, q.json.total.amountMinor) };
  };
  /** Books, checks in on time and completes after the booked minutes. Returns the completion body. */
  const play = async (o: Parameters<typeof quoteBody>[0]) => {
    const { b } = await bookIt(o);
    expect(b.status, JSON.stringify(b.json)).toBe(201);
    const begin = o.startAt;
    const end = plus(begin, o.minutes ?? 60);
    clock.freeze(plus(begin, 1));
    const ci = await f.post(`/bookings/${b.json.booking.id}/check-in`, { actualArrivalAt: plus(begin, 1).toISOString(), expectedVersion: b.json.booking.version }, f.admin, idem());
    expect(ci.status, JSON.stringify(ci.json)).toBe(200);
    clock.freeze(end);
    const done = await f.post(`/sessions/${ci.json.session.id}/complete`, { actualEndAt: end.toISOString(), expectedVersion: ci.json.session.version }, f.admin, idem());
    expect(done.status, JSON.stringify(done.json)).toBe(200);
    return { booking: b.json.booking, done: done.json };
  };
  const seedPoolGrant = async (c: string, poolId: string, minutes: number, expiresAt: Date) => {
    const key = `seed-pool:${Math.random()}`;
    const g = await pool.query('insert into reward_grants (venue_id, customer_id, loyalty_pool_id, earned_minutes, expires_at, source_event_key) values ($1,$2,$3,$4,$5,$6) returning id', [f.v, c, poolId, minutes, expiresAt, key]);
    await pool.query("insert into benefit_ledger (venue_id, customer_id, grant_id, kind, minutes_delta, idempotency_key, reason) values ($1,$2,$3,'earn',$4,$5,'test seed')", [f.v, c, g.rows[0].id, minutes, key]);
    return g.rows[0].id as string;
  };
  const balance = async (grantId: string) => (await pool.query('select coalesce(sum(minutes_delta),0)::int n from benefit_ledger where grant_id = $1', [grantId])).rows[0].n as number;

  describe('configuration', () => {
    it('creates, lists and updates pools; hours may be fractional; validation protects the numbers', async () => {
      const p = await f.post('/loyalty/pools', { name: 'Half', thresholdHours: 1.5, rewardHours: 0.5, repeatsPerMonth: 2, expiryDays: 45, excludedStationTypeIds: [arcadeType], excludedAccessoryIds: [wheel] });
      expect(p.status, JSON.stringify(p.json)).toBe(201);
      expect(p.json).toMatchObject({ name: 'Half', thresholdHours: 1.5, rewardHours: 0.5, repeatsPerMonth: 2, expiryDays: 45, excludedStationTypeIds: [arcadeType], excludedAccessoryIds: [wheel], active: true, version: 1 });
      expect((await f.get('/loyalty/pools')).json.items.map((x: any) => x.id)).toContain(p.json.id);
      const up = await f.patch(`/loyalty/pools/${p.json.id}`, { expectedVersion: 1, thresholdHours: 3, repeatsPerMonth: null, active: false });
      expect(up.status, JSON.stringify(up.json)).toBe(200);
      expect(up.json).toMatchObject({ thresholdHours: 3, repeatsPerMonth: null, active: false, version: 2 });
      expect((await f.patch(`/loyalty/pools/${p.json.id}`, { expectedVersion: 1, name: 'stale' })).status).toBe(409);
      for (const bad of [{ thresholdHours: 0 }, { rewardHours: -1 }, { thresholdHours: 0.001 }, { repeatsPerMonth: 0 }, { expiryDays: 0 }, { excludedStationTypeIds: ['00000000-0000-4000-8000-000000000009'] }, { excludedAccessoryIds: ['00000000-0000-4000-8000-000000000009'] }]) {
        expect((await f.post('/loyalty/pools', { name: `bad-${seq++}`, thresholdHours: 2, rewardHours: 1, ...bad })).status, JSON.stringify(bad)).toBe(400);
      }
      expect((await f.post('/loyalty/pools', { name: 'Half', thresholdHours: 2, rewardHours: 1 })).status).toBe(400); // duplicate name
    });
    it('a game can join a pool and leave it again, and can sit in several pools', async () => {
      const g = await newGame();
      const a = await mkPool({ includedGameIds: [g] });
      const b = await mkPool({ includedGameIds: [g], minPlayers: 3, maxPlayers: 4, priority: 200 });
      expect(a.id).not.toBe(b.id);
      const out = await f.patch(`/loyalty/pools/${a.id}`, { expectedVersion: a.version, includedGameIds: [] , active: false });
      expect(out.status, JSON.stringify(out.json)).toBe(200);
      expect(out.json.includedGameIds).toEqual([]);
    });
  });

  describe('earning', () => {
    it('hours count only in the pool of the game that was played', async () => {
      const normal = await mkPool({ name: 'Normal', thresholdHours: 5, rewardHours: 1 });
      const gta = await mkPool({ name: 'GTA 6', thresholdHours: 5, rewardHours: 1 });
      const gNormal = await mkGame(normal.id);
      const gGta = await mkGame(gta.id);
      const gNone = await mkGame(null);
      const c = await f.createCustomer('Pools');
      await play({ c, gameId: gNormal, startAt: start() });
      await play({ c, gameId: gGta, startAt: start(), minutes: 30 });
      await play({ c, gameId: gNone, startAt: start() });
      await play({ c, startAt: start() });
      expect(await poolSummary(c, normal.id)).toMatchObject({ hoursThisMonth: 1, freeHoursAvailable: 0 });
      expect(await poolSummary(c, gta.id)).toMatchObject({ hoursThisMonth: 0.5, freeHoursAvailable: 0 });
    });
    it('reaching the threshold earns the reward hours, usable only in that pool', async () => {
      const p = await mkPool({ name: `T-${seq}`, thresholdHours: 2, rewardHours: 1 });
      const g = await mkGame(p.id);
      const c = await f.createCustomer('Threshold');
      await play({ c, gameId: g, startAt: start() });
      expect((await rewards(c)).grants).toHaveLength(0);
      const r = await play({ c, gameId: g, startAt: start() });
      expect(r.done.ledger.earnedGrants).toHaveLength(1);
      expect(r.done.ledger.earnedGrants[0].minutes).toBe(60);
      const sum = await poolSummary(c, p.id);
      expect(sum).toMatchObject({ hoursThisMonth: 2, freeHoursAvailable: 1 });
      expect(new Date(sum.expiresAt).getTime()).toBeGreaterThan(clock.now().getTime() + 80 * 86_400_000); // default 90 days
      expect((await rewards(c)).grants[0]).toMatchObject({ loyaltyPoolId: p.id, availableMinutes: 60 });
    });
    it('a 90 minute session counts 1.5 hours and a threshold crossed inside one session issues the reward once', async () => {
      const p = await mkPool({ name: `B-${seq}`, thresholdHours: 1, rewardHours: 0.5 });
      const g = await mkGame(p.id);
      const c = await f.createCustomer('Long');
      await play({ c, gameId: g, startAt: start(), minutes: 90 });
      expect(await poolSummary(c, p.id)).toMatchObject({ hoursThisMonth: 1.5, freeHoursAvailable: 0.5, rewardsIssuedThisMonth: 1 });
    });
    it('a pool can issue several rewards, capped by repeats per month; hours keep counting past the cap', async () => {
      const p = await mkPool({ name: `R-${seq}`, thresholdHours: 1, rewardHours: 0.5, repeatsPerMonth: 2 });
      const g = await mkGame(p.id);
      const c = await f.createCustomer('Repeats');
      for (let i = 0; i < 4; i++) await play({ c, gameId: g, startAt: start() });
      const sum = await poolSummary(c, p.id);
      expect(sum).toMatchObject({ hoursThisMonth: 4, rewardsIssuedThisMonth: 2, freeHoursAvailable: 1 });
      expect((await rewards(c)).grants).toHaveLength(2);
    });
    it('without a cap every full threshold earns a reward', async () => {
      const p = await mkPool({ name: `U-${seq}`, thresholdHours: 1, rewardHours: 0.5 });
      const g = await mkGame(p.id);
      const c = await f.createCustomer('Uncapped');
      for (let i = 0; i < 3; i++) await play({ c, gameId: g, startAt: start() });
      expect(await poolSummary(c, p.id)).toMatchObject({ hoursThisMonth: 3, rewardsIssuedThisMonth: 3, freeHoursAvailable: 1.5 });
    });
    it('excluded station types and excluded accessories do not count', async () => {
      const p = await mkPool({ name: `X-${seq}`, thresholdHours: 10, rewardHours: 1, excludedStationTypeIds: [arcadeType], excludedAccessoryIds: [wheel] });
      const g = await mkGame(p.id);
      const c = await f.createCustomer('Excluded');
      await play({ c, gameId: g, stationId: arcadeStation, startAt: start() });
      await play({ c, gameId: g, accessoryId: wheel, startAt: start() });
      expect(await poolSummary(c, p.id)).toMatchObject({ hoursThisMonth: 0 });
      await play({ c, gameId: g, startAt: start() });
      expect(await poolSummary(c, p.id)).toMatchObject({ hoursThisMonth: 1 });
    });
    it('an inactive pool earns nothing', async () => {
      const p = await mkPool({ name: `I-${seq}`, thresholdHours: 1, rewardHours: 1, active: false });
      const g = await mkGame(p.id);
      const c = await f.createCustomer('Inactive');
      await play({ c, gameId: g, startAt: start() });
      expect(await poolSummary(c, p.id)).toMatchObject({ hoursThisMonth: 0, freeHoursAvailable: 0 });
    });
    it('a cancelled booking and a no-show earn nothing', async () => {
      const p = await mkPool({ name: `C-${seq}`, thresholdHours: 1, rewardHours: 1 });
      const g = await mkGame(p.id);
      const c = await f.createCustomer('Cancel');
      const { b } = await bookIt({ c, gameId: g, startAt: start() });
      const prev = await f.post(`/bookings/${b.json.booking.id}/cancel-preview`, {});
      expect((await f.post(`/bookings/${b.json.booking.id}/cancel`, { expectedVersion: b.json.booking.version, previewId: prev.json.previewId, reason: 'x' }, f.admin, idem())).status).toBe(200);
      const t1 = start();
      const ns = await bookIt({ c, gameId: g, startAt: t1 });
      clock.freeze(plus(t1, 20));
      expect((await f.post(`/bookings/${ns.b.json.booking.id}/no-show`, { expectedVersion: ns.b.json.booking.version, reason: 'absent' }, f.admin, idem())).status).toBe(200);
      expect(await poolSummary(c, p.id)).toMatchObject({ hoursThisMonth: 0, freeHoursAvailable: 0 });
    });
  });

  describe('monthly reset keeps the history', () => {
    it('progress restarts in a new calendar month and the earlier month stays on record', async () => {
      const p = await mkPool({ name: `M-${seq}`, thresholdHours: 2, rewardHours: 1 });
      const g = await mkGame(p.id);
      const c = await f.createCustomer('Monthly');
      const t1 = start();
      const t2 = plus(t1, 35 * 1440); // always a later calendar month
      const first = await bookIt({ c, gameId: g, startAt: t1 });
      const second = await bookIt({ c, gameId: g, startAt: t2 });
      expect(first.b.status, JSON.stringify(first.b.json)).toBe(201);
      expect(second.b.status, JSON.stringify(second.b.json)).toBe(201);
      const observedMonths: string[] = [];
      for (const [b, at] of [[first.b, t1], [second.b, t2]] as const) {
        clock.freeze(plus(at, 1));
        const before = await poolSummary(c, p.id);
        expect(before.hoursThisMonth).toBe(0);
        const lastMonth = observedMonths.at(-1);
        if (lastMonth) expect(before.month).not.toBe(lastMonth);
        const ci = await f.post(`/bookings/${b.json.booking.id}/check-in`, { actualArrivalAt: plus(at, 1).toISOString(), expectedVersion: b.json.booking.version }, f.admin, idem());
        expect(ci.status, JSON.stringify(ci.json)).toBe(200);
        clock.freeze(plus(at, 60));
        const done = await f.post(`/sessions/${ci.json.session.id}/complete`, { actualEndAt: plus(at, 60).toISOString(), expectedVersion: ci.json.session.version }, f.admin, idem());
        expect(done.status, JSON.stringify(done.json)).toBe(200);
        const after = await poolSummary(c, p.id);
        expect(after).toMatchObject({ month: before.month, hoursThisMonth: 1, freeHoursAvailable: 0 });
        observedMonths.push(after.month);
      }
      const rows = await progress(c, p.id);
      expect(rows).toHaveLength(2); // history kept
      expect(rows.map((r) => r.paid_minutes)).toEqual([60, 60]);
      expect(rows[0].month < rows[1].month).toBe(true);
      expect(rows.map((r) => r.month)).toEqual(observedMonths);
      expect((await rewards(c)).grants).toHaveLength(0); // 1h + 1h in different months never reaches the 2h threshold
    });
    it('the cap is per month: a new month can issue again', async () => {
      const p = await mkPool({ name: `MC-${seq}`, thresholdHours: 1, rewardHours: 1, repeatsPerMonth: 1 });
      const g = await mkGame(p.id);
      const c = await f.createCustomer('CapMonths');
      const t1 = start();
      const t2 = plus(t1, 35 * 1440);
      const t3 = plus(t1, 180);
      const books = [];
      for (const at of [t1, t3, t2]) books.push({ at, b: (await bookIt({ c, gameId: g, startAt: at })).b });
      for (const { at, b } of books) {
        expect(b.status, JSON.stringify(b.json)).toBe(201);
        clock.freeze(plus(at, 1));
        const ci = await f.post(`/bookings/${b.json.booking.id}/check-in`, { actualArrivalAt: plus(at, 1).toISOString(), expectedVersion: b.json.booking.version }, f.admin, idem());
        clock.freeze(plus(at, 60));
        expect((await f.post(`/sessions/${ci.json.session.id}/complete`, { actualEndAt: plus(at, 60).toISOString(), expectedVersion: ci.json.session.version }, f.admin, idem())).status).toBe(200);
      }
      const rows = await progress(c, p.id);
      expect(rows.map((r) => [r.paid_minutes, r.rewards_issued])).toEqual([[120, 1], [60, 1]]);
      expect((await rewards(c)).grants).toHaveLength(2);
    });
  });

  describe('free hours: reserve at booking, consume on completion, forfeit on no-show, earliest expiring first', () => {
    it('free hours are usable only in the pool they were earned in', async () => {
      const a = await mkPool({ name: `A-${seq}`, thresholdHours: 9, rewardHours: 1 });
      const b = await mkPool({ name: `B-${seq}`, thresholdHours: 9, rewardHours: 1 });
      const gA = await mkGame(a.id);
      const gB = await mkGame(b.id);
      const gNone = await mkGame(null);
      const c = await f.createCustomer('OwnPool');
      await seedPoolGrant(c, a.id, 60, days(30));
      for (const [label, o] of [['other pool', { gameId: gB }], ['no pool game', { gameId: gNone }], ['no game', {}]] as const) {
        const q = await f.post('/quotes', quoteBody({ c, startAt: start(), reward: 30, ...o }));
        expect(q.status, label).toBe(409);
        expect(q.json.code, label).toBe('REWARD_BALANCE_CONFLICT');
      }
      const ok = await f.post('/quotes', quoteBody({ c, startAt: start(), reward: 30, gameId: gA }));
      expect(ok.status, JSON.stringify(ok.json)).toBe(201);
      expect(ok.json.lines[0]).toMatchObject({ paidMinutes: 30, rewardMinutes: 30 });
    });
    it('the free hours of a pool are not usable on an excluded station type or with an excluded accessory', async () => {
      const p = await mkPool({ name: `E-${seq}`, thresholdHours: 9, rewardHours: 1, excludedStationTypeIds: [arcadeType], excludedAccessoryIds: [wheel] });
      const g = await mkGame(p.id);
      const c = await f.createCustomer('ExcludedUse');
      await seedPoolGrant(c, p.id, 60, days(30));
      expect((await f.post('/quotes', quoteBody({ c, startAt: start(), reward: 30, gameId: g, stationId: arcadeStation }))).status).toBe(409);
      expect((await f.post('/quotes', quoteBody({ c, startAt: start(), reward: 30, gameId: g, accessoryId: wheel }))).status).toBe(409);
      expect((await f.post('/quotes', quoteBody({ c, startAt: start(), reward: 30, gameId: g }))).status).toBe(201);
    });
    it('reserves at booking, consumes on completion, and redeemed minutes do not earn', async () => {
      const p = await mkPool({ name: `RC-${seq}`, thresholdHours: 1, rewardHours: 1 });
      const g = await mkGame(p.id);
      const c = await f.createCustomer('Consume');
      const grant = await seedPoolGrant(c, p.id, 30, days(30));
      const t0 = start();
      const { b } = await bookIt({ c, gameId: g, startAt: t0, reward: 30 });
      expect(b.status, JSON.stringify(b.json)).toBe(201);
      expect(b.json.booking.rewardMinutes).toBe(30);
      expect(b.json.booking.total.amountMinor).toBe('7500'); // 60 min = 15000, half covered by free hours
      expect(await balance(grant)).toBe(0);
      expect((await rewards(c)).balances).toMatchObject({ availableMinutes: 0, reservedMinutes: 30 });
      clock.freeze(plus(t0, 1));
      const ci = await f.post(`/bookings/${b.json.booking.id}/check-in`, { actualArrivalAt: plus(t0, 1).toISOString(), expectedVersion: b.json.booking.version }, f.admin, idem());
      clock.freeze(plus(t0, 60));
      const done = await f.post(`/sessions/${ci.json.session.id}/complete`, { actualEndAt: plus(t0, 60).toISOString(), expectedVersion: ci.json.session.version }, f.admin, idem());
      expect(done.status, JSON.stringify(done.json)).toBe(200);
      expect(done.json.ledger).toMatchObject({ consumedRewardMinutes: 30, creditedPaidMinutes: 30 });
      expect((await pool.query('select state from reward_reservations where booking_id = $1', [b.json.booking.id])).rows[0].state).toBe('consumed');
      expect(await progress(c, p.id)).toEqual([expect.objectContaining({ paid_minutes: 30, rewards_issued: 0 })]); // only the 30 paid minutes count
    });
    it('cancellation releases the reservation back to the grant', async () => {
      const p = await mkPool({ name: `RL-${seq}`, thresholdHours: 9, rewardHours: 1 });
      const g = await mkGame(p.id);
      const c = await f.createCustomer('Release');
      const grant = await seedPoolGrant(c, p.id, 60, days(30));
      const { b } = await bookIt({ c, gameId: g, startAt: start(), reward: 60 });
      expect(b.status, JSON.stringify(b.json)).toBe(201);
      expect(b.json.booking.total.amountMinor).toBe('0');
      expect(await balance(grant)).toBe(0);
      const prev = await f.post(`/bookings/${b.json.booking.id}/cancel-preview`, {});
      const cancel = await f.post(`/bookings/${b.json.booking.id}/cancel`, { expectedVersion: b.json.booking.version, previewId: prev.json.previewId, reason: 'x' }, f.admin, idem());
      expect(cancel.json.rewards).toMatchObject({ releasedMinutes: 60, expiredMinutes: 0 });
      expect(await balance(grant)).toBe(60);
      expect((await poolSummary(c, p.id)).freeHoursAvailable).toBe(1);
    });
    it('a no-show forfeits the reserved free hours', async () => {
      const p = await mkPool({ name: `NS-${seq}`, thresholdHours: 9, rewardHours: 1 });
      const g = await mkGame(p.id);
      const c = await f.createCustomer('Forfeit');
      const grant = await seedPoolGrant(c, p.id, 60, days(30));
      const t0 = start();
      const { b } = await bookIt({ c, gameId: g, startAt: t0, reward: 30 });
      clock.freeze(plus(t0, 20));
      const ns = await f.post(`/bookings/${b.json.booking.id}/no-show`, { expectedVersion: b.json.booking.version, reason: 'absent' }, f.admin, idem());
      expect(ns.status, JSON.stringify(ns.json)).toBe(200);
      expect(ns.json.forfeiture).toMatchObject({ reward: 'forfeited', forfeitedRewardMinutes: 30 });
      expect(await balance(grant)).toBe(30); // 60 - 30 forfeited, never returned
    });
    it('uses the earliest-expiring grant first and cannot overspend', async () => {
      const p = await mkPool({ name: `EE-${seq}`, thresholdHours: 9, rewardHours: 1 });
      const g = await mkGame(p.id);
      const c = await f.createCustomer('Earliest');
      const late = await seedPoolGrant(c, p.id, 30, days(60));
      const early = await seedPoolGrant(c, p.id, 30, days(20));
      const { b } = await bookIt({ c, gameId: g, startAt: start(), reward: 30 });
      expect(b.status, JSON.stringify(b.json)).toBe(201);
      expect(await balance(early)).toBe(0);
      expect(await balance(late)).toBe(30);
      const more = await bookIt({ c, gameId: g, startAt: start(), reward: 45 });
      expect(more.b.status).toBe(409);
      expect(more.b.json.code).toBe('REWARD_BALANCE_CONFLICT');
    });
    it('a grant that expires before the end of the booking is not usable', async () => {
      const p = await mkPool({ name: `EX-${seq}`, thresholdHours: 9, rewardHours: 1 });
      const g = await mkGame(p.id);
      const c = await f.createCustomer('Expiring');
      const t0 = start();
      await seedPoolGrant(c, p.id, 60, plus(t0, 30));
      const q = await f.post('/quotes', quoteBody({ c, startAt: t0, reward: 30, gameId: g }));
      expect(q.status).toBe(409);
    });
  });
});
