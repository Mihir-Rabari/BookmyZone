import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { createFixture, idem, slot, type Fixture } from '../helpers/fixture';
import { startHarness, type TestHarness } from '../helpers/test-app';

const plus = (d: Date, min: number) => new Date(d.getTime() + min * 60_000);

/** Issue 28: the server, not each screen, decides that a booking needs a game (venue booking rule `requireGame`, on by default). */
describe('a game is required to book (real PostgreSQL)', () => {
  let h: TestHarness;
  let f: Fixture;
  let gameId: string;
  let pool: Pool;
  let oldBooking: { id: string; version: number };
  let looseQuote: { quoteId: string; total: { amountMinor: string; currency: string } };

  beforeAll(async () => {
    h = await startHarness();
    pool = new Pool({ connectionString: h.databaseUrl, max: 2 });
    f = await createFixture(h, 'greq', { stations: 3 });
    const g = await f.post('/games', { name: 'Pool Party', pricingMode: 'free', compatibleStationIds: f.stationIds });
    expect(g.status, JSON.stringify(g.json)).toBe(201);
    gameId = g.json.id as string;
  });
  afterAll(async () => {
    await pool?.end();
    await h?.close();
  });

  const setRule = (expectedVersion: number, requireGame: boolean) =>
    f.post('/policies/versions', { expectedVersion, payload: { kind: 'booking_rules', requireGame } }, f.admin, idem());
  const expectGameRequired = (r: { status: number; json: any }) => {
    expect(r.status, JSON.stringify(r.json)).toBe(400);
    expect(r.json.code).toBe('INVALID_INPUT');
    expect(r.json.fieldErrors).toEqual(expect.arrayContaining([expect.objectContaining({ path: 'gameId', code: 'game_required', message: 'Choose a game' })]));
  };

  it('with the rule off, a booking without a game is accepted (and stays valid afterwards)', async () => {
    expect((await setRule(0, false)).status).toBe(201);
    const b = await f.bookAt({ stationId: f.stationIds[0]!, startAt: slot(50) });
    expect(b.status, JSON.stringify(b.json)).toBe(201);
    oldBooking = { id: b.json.booking.id, version: b.json.booking.version };
    const q = await f.quote({ stationId: f.stationIds[1]!, startAt: slot(52) });
    expect(q.status, JSON.stringify(q.json)).toBe(201);
    looseQuote = q.json;
  });

  it('with the rule on, the quote step and the booking step both refuse a request without a game', async () => {
    expect((await setRule(1, true)).status).toBe(201);
    expect((await f.get('/policies')).json.current.booking_rules.requireGame).toBe(true);

    expectGameRequired(await f.quote({ stationId: f.stationIds[1]!, startAt: slot(53) }));
    expectGameRequired(await f.quote({ stationId: f.stationIds[1]!, startAt: slot(53), walkIn: true }));
    // A quote made before the rule was switched on cannot be booked: it names no game.
    expectGameRequired(await f.book(looseQuote.quoteId, looseQuote.total.amountMinor));

    const ok = await f.quote({ stationId: f.stationIds[1]!, startAt: slot(53), gameId });
    expect(ok.status, JSON.stringify(ok.json)).toBe(201);
    const booked = await f.book(ok.json.quoteId, ok.json.total.amountMinor);
    expect(booked.status, JSON.stringify(booked.json)).toBe(201);
  });

  it('a booking made without a game is still readable and staff can still shift it', async () => {
    const b = await f.get(`/bookings/${oldBooking.id}`);
    expect(b.status).toBe(200);
    expect(b.json.state).toBe('confirmed');
    const newStart = plus(slot(50), 120);
    const shifted = await f.post(`/bookings/${oldBooking.id}/shift`, { startAt: newStart.toISOString(), expectedVersion: oldBooking.version, reason: 'customer asked' }, f.admin, idem());
    expect(shifted.status, JSON.stringify(shifted.json)).toBe(200);
    expect(shifted.json.booking.shiftCount).toBe(1);
    expect(shifted.json.booking.current.startAt).toBe(newStart.toISOString());
  });

  it('"Other / switch during session" satisfies the rule with no gameId, prices at the plain station rate, and is remembered', async () => {
    const free = await f.quote({ stationId: f.stationIds[2]!, startAt: slot(60), gameId });
    expect(free.status, JSON.stringify(free.json)).toBe(201);

    const other = await f.quote({ stationId: f.stationIds[2]!, startAt: slot(62), gameChoice: 'other' });
    expect(other.status, JSON.stringify(other.json)).toBe(201);
    expect(other.json.total.amountMinor).toBe('15000'); // 60 min x the base station rate, nothing added for a game
    expect(other.json.total).toEqual(free.json.total); // the same as a `free` game
    expect(other.json.lines.map((l: any) => l.kind)).toEqual(['station_type']);
    const [qrow] = (await pool.query(`select game_id, resource_snapshot->>'gameChoice' as choice from quotes where id = $1`, [other.json.quoteId])).rows;
    expect(qrow).toEqual({ game_id: null, choice: 'other' });

    const booked = await f.book(other.json.quoteId, other.json.total.amountMinor);
    expect(booked.status, JSON.stringify(booked.json)).toBe(201);
    expect(booked.json.booking).toMatchObject({ gameId: null, gameChoice: 'other' });
    expect((await f.get(`/bookings/${booked.json.booking.id}`)).json).toMatchObject({ gameId: null, gameChoice: 'other' });
    const [brow] = (await pool.query(`select b.game_id, q.resource_snapshot->>'gameChoice' as choice from bookings b join quotes q on q.id = b.quote_id where b.id = $1`, [booked.json.booking.id])).rows;
    expect(brow).toEqual({ game_id: null, choice: 'other' });

    // a chosen game is not "Other"; Other and a game together are refused; nothing else is accepted as the choice
    const withGame = await f.bookAt({ stationId: f.stationIds[0]!, startAt: slot(64), gameId });
    expect(withGame.json.booking).toMatchObject({ gameId, gameChoice: null });
    const both = await f.quote({ stationId: f.stationIds[1]!, startAt: slot(66), gameId, gameChoice: 'other' });
    expect(both.status, JSON.stringify(both.json)).toBe(400);
    const bogus = await f.post('/quotes', { customerId: f.customerId, stationId: f.stationIds[1]!, players: 2, startAt: slot(66).toISOString(), durationMinutes: 60, gameChoice: 'whatever' });
    expect(bogus.status).toBe(400);
    // without either, the rule still says no
    expectGameRequired(await f.quote({ stationId: f.stationIds[1]!, startAt: slot(66) }));
  });

  it('switching the rule off again lets a no-game quote through', async () => {
    expect((await setRule(2, false)).status).toBe(201);
    const q = await f.quote({ stationId: f.stationIds[2]!, startAt: slot(54) });
    expect(q.status, JSON.stringify(q.json)).toBe(201);
  });
});
