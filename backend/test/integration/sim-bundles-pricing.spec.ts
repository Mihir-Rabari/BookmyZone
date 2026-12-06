import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { ClockService } from '../../src/common/clock';
import { createFixture, idem, slot, type Fixture } from '../helpers/fixture';
import { startHarness, type TestHarness } from '../helpers/test-app';

const plus = (d: Date, min: number) => new Date(d.getTime() + min * 60_000);
const L = (kind: string, id: string, minutes: number, amount: number, mode = 'base') => ({ targetKind: kind, targetId: id, durationMinutes: minutes, amountMinor: String(amount), mode });

/** Simulator edge cases ported as backend integration tests (bundles, pricing, accessories, stock, compatibility, slots). */
describe('simulator edge cases over HTTP: bundles, pricing, accessories (real PostgreSQL)', () => {
  let h: TestHarness;
  let f: Fixture;
  let pool: Pool;
  let clock: ClockService;
  let s1: string;
  let s2: string;
  let s3: string;
  let s4: string;
  let s5: string;
  let gAdd: string;
  let gOwn: string;
  let gBlank: string;
  let gOnlyS5: string;
  let wheel: string;
  let vr: string;
  let headset: string;
  let b13: string;
  let b34: string;
  let bNoHalf: string;
  let bNoAcc: string;
  let counter = 0;
  /** A fresh, non-colliding hour far enough ahead for every test. */
  const t = () => slot(40 + 3 * counter++);

  beforeAll(async () => {
    h = await startHarness();
    f = await createFixture(h, 'sb', { stations: 0, withTariff: false });
    pool = new Pool({ connectionString: h.databaseUrl, max: 3 });
    clock = h.app.get(ClockService);
    s1 = await f.createStation('S1');
    s2 = await f.createStation('S2');
    s3 = await f.createStation('S3');
    s4 = await f.createStation('S4', 2);
    s5 = await f.createStation('S5');
    const all = [s1, s2, s3, s4];
    const mk = async (path: string, body: object) => {
      const r = await f.post(path, body);
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      return r.json.id as string;
    };
    gAdd = await mk('/games', { name: 'FIFA', pricingMode: 'addon', compatibleStationIds: all });
    gOwn = await mk('/games', { name: 'GTA6', pricingMode: 'own', compatibleStationIds: all });
    gBlank = await mk('/games', { name: 'Blank30', pricingMode: 'addon', compatibleStationIds: all });
    gOnlyS5 = await mk('/games', { name: 'OnlyS5', pricingMode: 'free', compatibleStationIds: [s5] });
    wheel = await mk('/accessories', { name: 'Wheel', pricingMode: 'addon', totalQty: 2, compatibleStationIds: all });
    vr = await mk('/accessories', { name: 'VR', pricingMode: 'own', totalQty: 1, compatibleStationIds: all });
    headset = await mk('/accessories', { name: 'Headset', pricingMode: 'addon', totalQty: 3, compatibleStationIds: all });
    const lines = [
      L('station_type', f.typeId, 60, 10000), L('station_type', f.typeId, 30, 6000),
      L('station', s2, 60, 12000), // S2 has an hourly price but a blank 30 minute price
      L('station', s3, 60, 11000), L('station', s3, 30, 7000),
      L('station', s3, 90, 17000),
      L('game', gAdd, 60, 2000, 'addon'), L('game', gAdd, 30, 1000, 'addon'),
      L('game', gOwn, 60, 20000, 'own'), L('game', gOwn, 30, 12000, 'own'),
      L('game', gBlank, 60, 2000, 'addon'),
      L('accessory', wheel, 60, 1500, 'addon'), L('accessory', wheel, 30, 1000, 'addon'),
      L('accessory', vr, 60, 8000, 'own'), L('accessory', vr, 30, 5000, 'own'),
      L('accessory', headset, 60, 500, 'addon'), L('accessory', headset, 30, 300, 'addon'),
    ];
    const pub = await f.post('/pricing/versions', { expectedVersion: 0, payload: { lines } }, f.admin, idem());
    expect(pub.status, JSON.stringify(pub.json)).toBe(201);
    b13 = await mk('/bundles', { name: 'Couch 1+3', stationIds: [s1, s3], playerCount: 4, ratePerHourMinor: '30000', halfHourPriceMinor: '17000', allowAccessory: true, active: true });
    b34 = await mk('/bundles', { name: 'Couch 3+4', stationIds: [s3, s4], playerCount: 2, ratePerHourMinor: '25000', halfHourPriceMinor: '14000', allowAccessory: true, active: true });
    bNoHalf = await mk('/bundles', { name: 'No half', stationIds: [s1, s2], playerCount: 4, ratePerHourMinor: '28000', allowAccessory: true });
    bNoAcc = await mk('/bundles', { name: 'No acc', stationIds: [s2, s3], playerCount: 4, ratePerHourMinor: '27000', halfHourPriceMinor: '15000', allowAccessory: false });
  });
  afterAll(async () => {
    clock.freeze(null);
    await pool?.end();
    await h?.close();
  });

  const quote = (o: Record<string, unknown>) => f.post('/quotes', { customerId: f.customerId, players: 2, durationMinutes: 60, startAt: t().toISOString(), ...o });
  const total = async (o: Record<string, unknown>) => {
    const q = await quote(o);
    expect(q.status, JSON.stringify(q.json)).toBe(201);
    return q.json.total.amountMinor as string;
  };
  const book = async (o: Record<string, unknown>) => {
    const q = await quote(o);
    if (q.status !== 201) return q;
    return f.book(q.json.quoteId, q.json.total.amountMinor);
  };
  const cancel = async (b: { id: string; version: number }) => {
    const prev = await f.post(`/bookings/${b.id}/cancel-preview`, { reason: 'test' });
    expect(prev.status, JSON.stringify(prev.json)).toBe(200);
    const r = await f.post(`/bookings/${b.id}/cancel`, { expectedVersion: b.version, previewId: prev.json.previewId, reason: 'test' }, f.admin, idem());
    expect(r.status, JSON.stringify(r.json)).toBe(200);
  };
  const activeAllocs = async (bookingId: string) => (await pool.query('select station_id from station_allocations where booking_id = $1 and active order by station_id', [bookingId])).rows.map((r) => r.station_id as string);

  describe('prices: whole hours, custom 30 minute price, station and station-type lines', () => {
    it('station-type line: 60, 30, 90, 150 and 120 minutes', async () => {
      expect(await total({ stationId: s1, durationMinutes: 60 })).toBe('10000');
      expect(await total({ stationId: s1, durationMinutes: 30 })).toBe('6000');
      expect(await total({ stationId: s1, durationMinutes: 90 })).toBe('16000');
      expect(await total({ stationId: s1, durationMinutes: 150 })).toBe('26000');
      expect(await total({ stationId: s1, durationMinutes: 120 })).toBe('20000');
    });
    it('a station line beats the station-type line and a station exact duration line wins over composition', async () => {
      expect(await total({ stationId: s3, durationMinutes: 60 })).toBe('11000');
      expect(await total({ stationId: s3, durationMinutes: 30 })).toBe('7000');
      expect(await total({ stationId: s3, durationMinutes: 90 })).toBe('17000');
      expect(await total({ stationId: s3, durationMinutes: 120 })).toBe('22000');
    });
    it('blank 30 minute price on a station blocks 30 and 90 minutes (422), whole hours stay bookable', async () => {
      for (const m of [30, 90, 150]) {
        const q = await quote({ stationId: s2, durationMinutes: m });
        expect(q.status, `${m}`).toBe(422);
        expect(q.json.code).toBe('HALF_HOUR_NOT_BOOKABLE');
      }
      expect(await total({ stationId: s2, durationMinutes: 60 })).toBe('12000');
      expect(await total({ stationId: s2, durationMinutes: 120 })).toBe('24000');
    });
    it('a duration without a price (45 minutes) is refused', async () => {
      const q = await quote({ stationId: s1, durationMinutes: 45, startAt: plus(t(), 0).toISOString() });
      expect([400, 422]).toContain(q.status);
    });
    it('game add-on, own game, and the blank half hour of an add-on game', async () => {
      expect(await total({ stationId: s1, gameId: gAdd })).toBe('12000');
      expect(await total({ stationId: s1, gameId: gAdd, durationMinutes: 90 })).toBe('19000');
      expect(await total({ stationId: s1, gameId: gOwn })).toBe('20000');
      expect(await total({ stationId: s1, gameId: gOwn, durationMinutes: 90 })).toBe('32000');
      const blocked = await quote({ stationId: s1, gameId: gBlank, durationMinutes: 30 });
      expect(blocked.status).toBe(422);
      expect(blocked.json.code).toBe('HALF_HOUR_NOT_BOOKABLE');
      expect(await total({ stationId: s1, gameId: gBlank })).toBe('12000');
    });
    it('accessory add-on and own accessory, own game beats own accessory, add-ons stack on whichever base wins', async () => {
      expect(await total({ stationId: s1, accessoryId: wheel })).toBe('11500');
      expect(await total({ stationId: s1, accessoryId: vr })).toBe('8000');
      expect(await total({ stationId: s1, accessoryIds: [vr], gameId: gAdd })).toBe('10000');
      expect(await total({ stationId: s1, accessoryId: vr, gameId: gOwn })).toBe('20000');
      expect(await total({ stationId: s1, accessoryId: wheel, gameId: gOwn })).toBe('21500');
    });
    it('the quote lists a line per charge and keeps the composition in its trace', async () => {
      const q = await quote({ stationId: s1, accessoryId: wheel, gameId: gAdd, durationMinutes: 90 });
      expect(q.json.lines.map((l: any) => l.kind)).toEqual(['station_type', 'game', 'accessory']);
      expect(q.json.total.amountMinor).toBe(String(16000 + 3000 + 2500));
    });
  });

  describe('max accessories per booking', () => {
    it('defaults to one accessory per booking (ACCESSORY_LIMIT) and a venue setting raises it', async () => {
      const over = await quote({ stationId: s1, accessoryIds: [wheel, headset] });
      expect(over.status).toBe(422);
      expect(over.json.code).toBe('ACCESSORY_LIMIT');
      const pub = await f.post('/policies/versions', { expectedVersion: 0, payload: { kind: 'booking_rules', maxAccessoriesPerBooking: 2 } }, f.admin, idem());
      expect(pub.status, JSON.stringify(pub.json)).toBe(201);
      expect(await total({ stationId: s1, accessoryIds: [wheel, headset] })).toBe(String(10000 + 1500 + 500));
      const three = await quote({ stationId: s1, accessoryIds: [wheel, headset, vr] });
      expect(three.json.code).toBe('ACCESSORY_LIMIT');
    });
    it('a booking with two accessories reserves stock for both and releases both on cancellation', async () => {
      const t0 = t();
      const b = await book({ stationId: s1, accessoryIds: [wheel, headset], startAt: t0.toISOString() });
      expect(b.status, JSON.stringify(b.json)).toBe(201);
      expect(b.json.booking.accessoryIds).toEqual([wheel, headset]);
      const rows = await pool.query('select count(*)::int n from accessory_allocations where booking_id = $1 and active', [b.json.booking.id]);
      expect(rows.rows[0].n).toBe(2);
      await cancel(b.json.booking);
      expect((await pool.query('select count(*)::int n from accessory_allocations where booking_id = $1 and active', [b.json.booking.id])).rows[0].n).toBe(0);
    });
    it('the same accessory twice is refused', async () => {
      expect((await quote({ stationId: s1, accessoryIds: [wheel, wheel] })).status).toBe(400);
    });
  });

  describe('stock, compatibility, player limits and slot boundaries', () => {
    it('accessory stock: the last unit cannot be double booked, adjacent slots are fine, cancellation frees it', async () => {
      const t0 = t();
      const a = await book({ stationId: s1, accessoryId: vr, startAt: t0.toISOString() });
      expect(a.status, JSON.stringify(a.json)).toBe(201);
      const clash = await book({ stationId: s3, accessoryId: vr, startAt: plus(t0, 30).toISOString() });
      expect(clash.status).toBe(409);
      expect(clash.json.code).toBe('ACCESSORY_STOCK_EXHAUSTED');
      const adjacent = await book({ stationId: s3, accessoryId: vr, startAt: plus(t0, 60).toISOString() });
      expect(adjacent.status, JSON.stringify(adjacent.json)).toBe(201);
      await cancel(a.json.booking);
      const again = await book({ stationId: s3, accessoryId: vr, startAt: t0.toISOString() });
      expect(again.status, JSON.stringify(again.json)).toBe(201);
    });
    it('stock with quantity 2: two bookings fit, the third does not', async () => {
      const t0 = t();
      expect((await book({ stationId: s1, accessoryId: wheel, startAt: t0.toISOString() })).status).toBe(201);
      expect((await book({ stationId: s3, accessoryId: wheel, startAt: t0.toISOString() })).status).toBe(201);
      const third = await book({ stationId: s2, accessoryId: wheel, startAt: t0.toISOString() });
      expect(third.status).toBe(409);
      expect(third.json.code).toBe('ACCESSORY_STOCK_EXHAUSTED');
    });
    it('a game or accessory that is not compatible with the station is refused', async () => {
      const g = await quote({ stationId: s1, gameId: gOnlyS5 });
      expect(g.status).toBe(422);
      expect(g.json.code).toBe('INCOMPATIBLE_GAME');
      expect((await quote({ stationId: s5, gameId: gOnlyS5 })).status).toBe(201);
      const a = await quote({ stationId: s5, accessoryId: wheel });
      expect(a.status).toBe(422);
      expect(a.json.code).toBe('INCOMPATIBLE_ACCESSORY');
    });
    it('player limits: above the station maximum is refused, the maximum itself is fine', async () => {
      const over = await quote({ stationId: s4, players: 3 });
      expect(over.status).toBe(400);
      expect(over.json.code).toBe('INVALID_PLAYER_COUNT');
      expect((await quote({ stationId: s4, players: 2 })).status).toBe(201);
      expect((await quote({ stationId: s4, players: 0 })).status).toBe(400);
    });
    it('slot boundaries: online starts must be on the slot grid, walk-ins may start anywhere', async () => {
      const off = new Date(t().getTime() + 7 * 60_000);
      const online = await quote({ stationId: s1, startAt: off.toISOString() });
      expect(online.status).toBe(400);
      expect(online.json.code).toBe('INVALID_INTERVAL');
      expect((await quote({ stationId: s1, startAt: off.toISOString(), walkIn: true })).status).toBe(201);
    });
    it('back-to-back bookings on one station are allowed, overlap by one slot is not', async () => {
      const t0 = t();
      expect((await book({ stationId: s1, startAt: t0.toISOString() })).status).toBe(201);
      expect((await book({ stationId: s1, startAt: plus(t0, 60).toISOString() })).status).toBe(201);
      expect((await book({ stationId: s1, startAt: plus(t0, -60).toISOString() })).status).toBe(201);
      const overlap = await book({ stationId: s1, startAt: plus(t0, 45).toISOString() });
      expect(overlap.status).toBe(409);
      expect(overlap.json.code).toBe('STATION_CONFLICT');
    });
    it('cancelling a booking releases the station for a new booking', async () => {
      const t0 = t();
      const a = await book({ stationId: s1, startAt: t0.toISOString() });
      expect((await book({ stationId: s1, startAt: t0.toISOString() })).status).toBe(409);
      await cancel(a.json.booking);
      expect((await book({ stationId: s1, startAt: t0.toISOString() })).status).toBe(201);
    });
  });

  describe('bundles', () => {
    it('a bundle booking reserves every member station and is priced with the bundle prices', async () => {
      const t0 = t();
      const q = await quote({ bundleId: b13, players: 4, startAt: t0.toISOString(), durationMinutes: 90 });
      expect(q.status, JSON.stringify(q.json)).toBe(201);
      expect(q.json.total.amountMinor).toBe('47000'); // 30000 + the 17000 half hour
      expect(q.json.lines.map((l: any) => l.kind)).toEqual(['bundle']);
      const b = await f.book(q.json.quoteId, q.json.total.amountMinor);
      expect(b.status, JSON.stringify(b.json)).toBe(201);
      expect(b.json.booking.bundleId).toBe(b13);
      expect(await activeAllocs(b.json.booking.id)).toEqual([s1, s3].sort());
    });
    it('a bundle price for 30 and 60 minutes, and a missing 30 minute price blocks half hours', async () => {
      expect(await total({ bundleId: b13, players: 4, durationMinutes: 30 })).toBe('17000');
      expect(await total({ bundleId: b13, players: 4, durationMinutes: 60 })).toBe('30000');
      const blocked = await quote({ bundleId: bNoHalf, players: 4, durationMinutes: 30 });
      expect(blocked.status).toBe(422);
      expect(blocked.json.code).toBe('HALF_HOUR_NOT_BOOKABLE');
      expect((await quote({ bundleId: bNoHalf, players: 4, durationMinutes: 90 })).json.code).toBe('HALF_HOUR_NOT_BOOKABLE');
      expect(await total({ bundleId: bNoHalf, players: 4, durationMinutes: 60 })).toBe('28000');
    });
    it('a booking on any member station conflicts with the bundle, and the bundle with that station', async () => {
      const t0 = t();
      const member = await book({ stationId: s3, startAt: plus(t0, 30).toISOString() });
      expect(member.status).toBe(201);
      const clash = await book({ bundleId: b13, players: 4, startAt: t0.toISOString() });
      expect(clash.status).toBe(409);
      expect(clash.json.code).toBe('STATION_CONFLICT');
      // nothing of the failed bundle booking leaked: S1 is still free
      expect((await book({ stationId: s1, startAt: t0.toISOString() })).status).toBe(201);
      const t1 = t();
      const bundle = await book({ bundleId: b13, players: 4, startAt: t1.toISOString() });
      expect(bundle.status).toBe(201);
      for (const s of [s1, s3]) {
        const r = await book({ stationId: s, startAt: plus(t1, 30).toISOString() });
        expect(r.status).toBe(409);
        expect(r.json.code).toBe('STATION_CONFLICT');
      }
      expect((await book({ stationId: s2, startAt: t1.toISOString() })).status).toBe(201); // not a member
    });
    it('two bundles sharing a station conflict; disjoint bundles do not', async () => {
      const t0 = t();
      expect((await book({ bundleId: b13, players: 4, startAt: t0.toISOString() })).status).toBe(201);
      const shared = await book({ bundleId: b34, players: 2, startAt: t0.toISOString() });
      expect(shared.status).toBe(409);
      expect(shared.json.code).toBe('STATION_CONFLICT');
      expect((await book({ bundleId: b34, players: 2, startAt: plus(t0, 60).toISOString() })).status).toBe(201); // back-to-back
    });
    it('cancelling a bundle booking releases all member stations', async () => {
      const t0 = t();
      const b = await book({ bundleId: b13, players: 4, startAt: t0.toISOString() });
      expect(b.status).toBe(201);
      await cancel(b.json.booking);
      expect(await activeAllocs(b.json.booking.id)).toEqual([]);
      for (const s of [s1, s3]) expect((await book({ stationId: s, startAt: t0.toISOString() })).status).toBe(201);
    });
    it('maintenance on a member station blocks the bundle', async () => {
      const t0 = t();
      const m = await f.post('/maintenance', { stationId: s1, startAt: t0.toISOString(), endAt: plus(t0, 120).toISOString(), reason: 'repair' });
      expect(m.status, JSON.stringify(m.json)).toBe(201);
      const r = await book({ bundleId: b13, players: 4, startAt: plus(t0, 60).toISOString() });
      expect(r.status).toBe(409);
      expect(r.json.code).toBe('STATION_CONFLICT');
    });
    it('players must equal the bundle player count', async () => {
      for (const players of [3, 5]) {
        const q = await quote({ bundleId: b13, players });
        expect(q.status, `${players}`).toBe(422);
        expect(q.json.code).toBe('PLAYERS_NOT_SUPPORTED');
      }
    });
    it('accessories only on bundles that allow them; an own accessory replaces the bundle price', async () => {
      const no = await quote({ bundleId: bNoAcc, players: 4, accessoryId: wheel });
      expect(no.status).toBe(422);
      expect(no.json.code).toBe('INCOMPATIBLE_ACCESSORY');
      expect(await total({ bundleId: b13, players: 4, accessoryId: wheel })).toBe('31500');
      expect(await total({ bundleId: b13, players: 4, accessoryId: vr })).toBe('8000');
    });
    it('a game must be playable on every member station', async () => {
      const g = await quote({ bundleId: b13, players: 4, gameId: gOnlyS5 });
      expect(g.status).toBe(422);
      expect(g.json.code).toBe('INCOMPATIBLE_GAME');
      expect(await total({ bundleId: b13, players: 4, gameId: gAdd })).toBe('32000');
    });
    it('an inactive or archived bundle cannot be booked; unknown bundles are 404', async () => {
      const inactive = await f.post('/bundles', { name: 'Off', stationIds: [s1, s2], playerCount: 2, ratePerHourMinor: '1000', active: false });
      expect((await quote({ bundleId: inactive.json.id, players: 2 })).json.code).toBe('RESOURCE_INACTIVE');
      expect((await quote({ bundleId: '00000000-0000-4000-8000-000000000001', players: 2 })).status).toBe(404);
    });
    it('exactly one of stationId and bundleId is required', async () => {
      expect((await quote({ stationId: s1, bundleId: b13, players: 4 })).status).toBe(400);
      expect((await quote({})).status).toBe(400);
    });
    it('free-search lists bundles whose members are all free and omits a bundle when any member is booked', async () => {
      const t0 = t();
      const before = await f.post('/stations/free-search', { startAt: t0.toISOString(), durationMinutes: 60 });
      expect(before.json.bundles.map((x: any) => x.id)).toEqual(expect.arrayContaining([b13, b34]));
      const entry = before.json.bundles.find((x: any) => x.id === b13);
      expect(entry).toMatchObject({ kind: 'bundle', name: 'Couch 1+3', playerCount: 4, ratePerHourMinor: '30000', halfHourPriceMinor: '17000' });
      expect(entry.stationIds).toEqual([s1, s3].sort());
      expect((await book({ stationId: s1, startAt: t0.toISOString() })).status).toBe(201);
      const after = await f.post('/stations/free-search', { startAt: t0.toISOString(), durationMinutes: 60 });
      const ids = after.json.bundles.map((x: any) => x.id);
      expect(ids).not.toContain(b13);
      expect(ids).not.toContain(bNoHalf); // S1 is a member of this one too
      expect(ids).toContain(b34);
      const filtered = await f.post('/stations/free-search', { startAt: plus(t0, 600).toISOString(), durationMinutes: 60, players: 4 });
      expect(filtered.json.bundles.map((x: any) => x.id)).not.toContain(b34); // fixed 2 players
    });
    it('availability search by bundle reports busy slots when any member is booked', async () => {
      const t0 = t();
      expect((await book({ stationId: s3, startAt: plus(t0, 60).toISOString() })).status).toBe(201);
      const r = await f.post('/availability/search', { bundleId: b13, from: t0.toISOString(), to: plus(t0, 120).toISOString(), durationMinutes: 60 });
      expect(r.status, JSON.stringify(r.json)).toBe(200);
      const by = new Map<string, any>(r.json.slots.map((x: any) => [x.startAt, x]));
      expect(by.get(t0.toISOString())).toMatchObject({ status: 'full' });
      expect(by.get(plus(t0, 60).toISOString())).toMatchObject({ status: 'unavailable' });
    });
    it('shifting a bundle booking onto a busy member station is refused and keeps the original allocation', async () => {
      const t0 = t();
      const b = await book({ bundleId: b13, players: 4, startAt: t0.toISOString() });
      expect(b.status).toBe(201);
      expect((await book({ stationId: s3, startAt: plus(t0, 120).toISOString() })).status).toBe(201);
      const sh = await f.post(`/bookings/${b.json.booking.id}/shift`, { startAt: plus(t0, 120).toISOString(), expectedVersion: b.json.booking.version, reason: 'later' }, f.admin, idem());
      expect(sh.status).toBe(409);
      expect(await activeAllocs(b.json.booking.id)).toEqual([s1, s3].sort());
    });
  });

  describe('bundle configuration API', () => {
    it('validates the body: at least two distinct stations, 30 minute price not above the hourly price', async () => {
      expect((await f.post('/bundles', { name: 'one', stationIds: [s1], playerCount: 2, ratePerHourMinor: '100' })).status).toBe(400);
      expect((await f.post('/bundles', { name: 'dup', stationIds: [s1, s1], playerCount: 2, ratePerHourMinor: '100' })).status).toBe(400);
      expect((await f.post('/bundles', { name: 'high', stationIds: [s1, s2], playerCount: 2, ratePerHourMinor: '100', halfHourPriceMinor: '101' })).status).toBe(400);
      expect((await f.post('/bundles', { name: 'ghost', stationIds: [s1, '00000000-0000-4000-8000-000000000002'], playerCount: 2, ratePerHourMinor: '100' })).status).toBe(400);
      expect((await f.post('/bundles', { name: 'Couch 1+3', stationIds: [s1, s2], playerCount: 2, ratePerHourMinor: '100' })).status).toBe(400); // duplicate name
    });
    it('create, read, update (optimistic version), archive and restore', async () => {
      const c = await f.post('/bundles', { name: 'Party', stationIds: [s2, s1], playerCount: 6, ratePerHourMinor: '50000', halfHourPriceMinor: null, allowAccessory: false, active: true });
      expect(c.status, JSON.stringify(c.json)).toBe(201);
      expect(c.json).toMatchObject({ name: 'Party', playerCount: 6, ratePerHourMinor: '50000', halfHourPriceMinor: null, allowAccessory: false, active: true, version: 1 });
      expect(c.json.stationIds).toEqual([s1, s2].sort());
      const id = c.json.id as string;
      expect((await f.get(`/bundles/${id}`)).json.name).toBe('Party');
      const stale = await f.patch(`/bundles/${id}`, { expectedVersion: 7, name: 'x' });
      expect(stale.status).toBe(409);
      const up = await f.patch(`/bundles/${id}`, { expectedVersion: 1, halfHourPriceMinor: '26000', stationIds: [s1, s2, s5] });
      expect(up.status, JSON.stringify(up.json)).toBe(200);
      expect(up.json).toMatchObject({ halfHourPriceMinor: '26000', version: 2 });
      expect(up.json.stationIds).toHaveLength(3);
      const list = await f.get('/bundles');
      expect(list.json.items.map((x: any) => x.id)).toContain(id);
      const arc = await f.post(`/bundles/${id}/archive`, { expectedVersion: 2 });
      expect(arc.status, JSON.stringify(arc.json)).toBe(200);
      expect(arc.json.archivedAt).not.toBeNull();
      expect((await f.get('/bundles')).json.items.map((x: any) => x.id)).not.toContain(id);
      const res = await f.post(`/bundles/${id}/restore`, { expectedVersion: 3 });
      expect(res.status).toBe(200);
      expect(res.json.archivedAt).toBeNull();
    });
    it('a bundle with open bookings cannot be archived or have its stations changed', async () => {
      const c = await f.post('/bundles', { name: 'Busy', stationIds: [s2, s5], playerCount: 2, ratePerHourMinor: '9000', halfHourPriceMinor: '5000' });
      expect(c.status).toBe(201);
      const b = await book({ bundleId: c.json.id, players: 2 });
      expect(b.status, JSON.stringify(b.json)).toBe(201);
      const arc = await f.post(`/bundles/${c.json.id}/archive`, { expectedVersion: 1 });
      expect(arc.status).toBe(409);
      expect(arc.json.code).toBe('CONFIG_BOOKING_CONFLICT');
      expect((await f.patch(`/bundles/${c.json.id}`, { expectedVersion: 1, stationIds: [s2, s4] })).status).toBe(409);
      expect((await f.patch(`/bundles/${c.json.id}`, { expectedVersion: 1, ratePerHourMinor: '9500' })).status).toBe(200); // price change is fine
    });
    it('a loyalty pool accepts games of the venue only', async () => {
      const bad = await f.post('/loyalty/pools', { name: "unknown-game", thresholdHours: 1, rewardHours: 1, includedGameIds: ['00000000-0000-4000-8000-000000000003'] });
      expect(bad.status).toBe(400);
    });
  });
});
