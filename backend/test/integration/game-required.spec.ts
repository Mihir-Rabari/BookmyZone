import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createFixture, idem, slot, type Fixture } from '../helpers/fixture';
import { startHarness, type TestHarness } from '../helpers/test-app';

const plus = (d: Date, min: number) => new Date(d.getTime() + min * 60_000);

/** Issue 28: the server, not each screen, decides that a booking needs a game (venue booking rule `requireGame`, on by default). */
describe('a game is required to book (real PostgreSQL)', () => {
  let h: TestHarness;
  let f: Fixture;
  let gameId: string;
  let oldBooking: { id: string; version: number };
  let looseQuote: { quoteId: string; total: { amountMinor: string; currency: string } };

  beforeAll(async () => {
    h = await startHarness();
    f = await createFixture(h, 'greq', { stations: 3 });
    const g = await f.post('/games', { name: 'Pool Party', pricingMode: 'free', compatibleStationIds: f.stationIds });
    expect(g.status, JSON.stringify(g.json)).toBe(201);
    gameId = g.json.id as string;
  });
  afterAll(async () => {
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

  it('switching the rule off again lets a no-game quote through', async () => {
    expect((await setRule(2, false)).status).toBe(201);
    const q = await f.quote({ stationId: f.stationIds[2]!, startAt: slot(54) });
    expect(q.status, JSON.stringify(q.json)).toBe(201);
  });
});
