import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { ClockService } from '../../src/common/clock';
import { createFixture, idem, noonSlot, type Fixture } from '../helpers/fixture';
import { startHarness, type TestHarness } from '../helpers/test-app';

const plus = (d: Date, min: number) => new Date(d.getTime() + min * 60_000);
const L = (kind: string, id: string, minutes: number, amount: number, mode = 'base') => ({ targetKind: kind, targetId: id, durationMinutes: minutes, amountMinor: String(amount), mode });

/**
 * Changing the game of a running session. The minutes already played keep the old game's rate; the booked time still ahead is billed at the
 * difference through the booking_charges ledger (supplementary invoice up, credit note down, nothing for the same rate).
 * Station type tariff: 250 paise per minute (60 min = 15000). Games: `free` adds nothing, `pricey` adds 3000 per hour (1500 per half hour),
 * `cheap` adds 1000 per hour (500 per half hour).
 */
describe('change the game of a live session (real PostgreSQL)', () => {
  let h: TestHarness;
  let f: Fixture;
  let pool: Pool;
  let clock: ClockService;
  let free: string;
  let pricey: string;
  let cheap: string;
  let elsewhere: string;
  let hours = 10;
  const nextSlot = () => noonSlot(hours++ - 7); // one distinct day per test, always at noon, so windows never collide and opening hours never bite
  let stationNo = 0;
  const station = () => f.stationIds[stationNo++ % f.stationIds.length]!;

  beforeAll(async () => {
    h = await startHarness();
    f = await createFixture(h, 'gchg', { stations: 10, withTariff: false });
    pool = new Pool({ connectionString: h.databaseUrl, max: 4 });
    clock = h.app.get(ClockService);
    const mk = async (path: string, body: unknown) => {
      const r = await f.post(path, body);
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      return r.json.id as string;
    };
    free = await mk('/games', { name: 'Free Play', pricingMode: 'free', compatibleStationIds: f.stationIds });
    pricey = await mk('/games', { name: 'GTA 6', pricingMode: 'addon', compatibleStationIds: f.stationIds });
    cheap = await mk('/games', { name: 'FIFA', pricingMode: 'addon', compatibleStationIds: f.stationIds });
    elsewhere = await mk('/games', { name: 'Only on S1', pricingMode: 'free', compatibleStationIds: [f.stationIds[0]!] });
    const lines = [
      ...[30, 60, 90, 120].map((m) => L('station_type', f.typeId, m, m * 250)),
      L('game', pricey, 30, 1500, 'addon'), L('game', pricey, 60, 3000, 'addon'), L('game', pricey, 90, 4500, 'addon'), L('game', pricey, 120, 6000, 'addon'),
      L('game', cheap, 30, 500, 'addon'), L('game', cheap, 60, 1000, 'addon'), L('game', cheap, 90, 1500, 'addon'), L('game', cheap, 120, 2000, 'addon'),
    ];
    const pub = await f.post('/pricing/versions', { expectedVersion: 0, payload: { lines } }, f.admin, idem());
    expect(pub.status, JSON.stringify(pub.json)).toBe(201);
  });
  afterEach(() => clock.freeze(null));
  afterAll(async () => {
    clock.freeze(null);
    await pool?.end();
    await h?.close();
  });

  const q = async (text: string, params: unknown[] = []) => (await pool.query(text, params)).rows;

  /** Books 60 minutes with `gameId` (or Other), checks in on time, and moves the frozen clock `playedMinutes` into the session. */
  const live = async (o: { gameId?: string; gameChoice?: 'other'; playedMinutes?: number; stationId?: string } = {}) => {
    const t0 = nextSlot();
    const stationId = o.stationId ?? station();
    const booked = await f.bookAt({ stationId, startAt: t0, minutes: 60, method: 'cash', ...(o.gameId ? { gameId: o.gameId } : {}), ...(o.gameChoice ? { gameChoice: o.gameChoice } : {}) });
    expect(booked.status, JSON.stringify(booked.json)).toBe(201);
    clock.freeze(t0);
    const ci = await f.post(`/bookings/${booked.json.booking.id}/check-in`, { actualArrivalAt: t0.toISOString(), expectedVersion: booked.json.booking.version }, f.admin, idem());
    expect(ci.status, JSON.stringify(ci.json)).toBe(200);
    clock.freeze(plus(t0, o.playedMinutes ?? 30));
    return { t0, booking: ci.json.booking, session: ci.json.session };
  };
  const change = (sessionId: string, body: Record<string, unknown>, expectedVersion: number, key = idem()) => f.post(`/sessions/${sessionId}/change-game`, { ...body, expectedVersion }, f.admin, key);
  const bundle = async (bookingId: string) => (await f.get(`/bookings/${bookingId}/invoice`)).json;
  const charges = (bookingId: string) => q(`select kind, minutes, amount_minor::int as amount, provenance from booking_charges where booking_id = $1 order by created_at`, [bookingId]);

  it('a higher rate bills the difference for the remaining time with a supplementary invoice; the played half keeps the old rate', async () => {
    const { booking, session } = await live({ gameId: free });
    expect(booking.permittedActions).toContain('change_game');
    const preview = await f.post(`/sessions/${session.id}/change-game-preview`, { gameId: pricey });
    expect(preview.status, JSON.stringify(preview.json)).toBe(200);
    expect(preview.json).toMatchObject({ remainingMinutes: 30, pricedMinutes: 30, fromPrice: { amountMinor: '7500' }, toPrice: { amountMinor: '9000' }, difference: { amountMinor: '1500' }, documentKind: 'supplementary_invoice', from: { kind: 'game', id: free }, to: { kind: 'game', id: pricey } });
    expect(await charges(booking.id)).toHaveLength(0); // a preview changes nothing

    const key = idem();
    const r = await change(session.id, { gameId: pricey, reason: 'Switched to GTA 6' }, session.version, key);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json.booking).toMatchObject({ gameId: pricey, gameChoice: null, total: { amountMinor: '15000' }, billed: { amountMinor: '16500' } });
    expect(r.json.booking.version).toBe(booking.version + 1);
    expect(r.json.charge).toMatchObject({ kind: 'game_change', minutes: 30, amount: { amountMinor: '1500' } });
    expect(r.json.charge.documentNumber).toMatch(/^INV-/);
    const rows = await charges(booking.id);
    expect(rows).toEqual([expect.objectContaining({ kind: 'game_change', minutes: 30, amount: 1500 })]);
    expect(rows[0].provenance).toMatchObject({ from: { id: free }, to: { id: pricey }, remainingMinutes: 30, fromMinor: 7500, toMinor: 9000 });
    const b = await bundle(booking.id);
    expect(b.supplementaryInvoices).toHaveLength(1);
    expect(b.supplementaryInvoices[0]).toMatchObject({ kind: 'supplementary_invoice', amount: { amountMinor: '1500' }, correctsInvoiceId: b.invoice.id });
    expect(b.balance).toMatchObject({ billed: { amountMinor: '16500' }, paid: { amountMinor: '15000' }, due: { amountMinor: '1500' } });
    const [{ game_id }] = await q(`select game_id from bookings where id = $1`, [booking.id]);
    expect(game_id).toBe(pricey);
    // the previous game stays on record
    const audit = await q(`select before_redacted, after_redacted, reason from audit_events where entity_id = $1 and action = 'booking.game_changed'`, [booking.id]);
    expect(audit).toHaveLength(1);
    expect(audit[0].before_redacted).toMatchObject({ gameId: free });
    expect(audit[0].reason).toBe('Switched to GTA 6');

    // replay with the same key: same charge, nothing more
    const again = await change(session.id, { gameId: pricey, reason: 'Switched to GTA 6' }, session.version, key);
    expect(again.status).toBe(200);
    expect(again.json.charge.id).toBe(r.json.charge.id);
    expect(await charges(booking.id)).toHaveLength(1);
    expect((await bundle(booking.id)).supplementaryInvoices).toHaveLength(1);
    // the same game again (new key) is refused; a stale version is refused
    const same = await change(session.id, { gameId: pricey }, session.version + 1);
    expect(same.status).toBe(400);
    expect(same.json.code).toBe('INVALID_INPUT');
    const stale = await change(session.id, { gameId: cheap }, session.version);
    expect(stale.status).toBe(409);
    expect(await charges(booking.id)).toHaveLength(1);
    // ledger invariant: billed = quote total + SUM(charges)
    const [{ sum }] = await q(`select coalesce(sum(amount_minor),0)::int as sum from booking_charges where booking_id = $1`, [booking.id]);
    expect(Number(r.json.booking.total.amountMinor) + sum).toBe(Number(r.json.booking.billed.amountMinor));
  });

  it('a lower rate credits the difference with a credit note', async () => {
    const { booking, session } = await live({ gameId: pricey });
    expect(booking.billed.amountMinor).toBe('18000');
    const r = await change(session.id, { gameId: cheap }, session.version);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json.charge).toMatchObject({ kind: 'game_change', amount: { amountMinor: '-1000' } });
    expect(r.json.booking).toMatchObject({ gameId: cheap, billed: { amountMinor: '17000' } });
    const b = await bundle(booking.id);
    expect(b.creditNotes).toHaveLength(1);
    expect(b.creditNotes[0]).toMatchObject({ kind: 'credit_note', amount: { amountMinor: '1000' }, relatedInvoiceNumber: b.invoice.number });
    expect(b.supplementaryInvoices).toHaveLength(0);
  });

  it('the same rate changes the game and writes no charge and no document', async () => {
    const { booking, session } = await live({ gameId: free });
    const r = await change(session.id, { gameChoice: 'other', otherGameName: 'Guest console game' }, session.version);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json.charge).toBeNull();
    expect(r.json.booking).toMatchObject({ gameId: null, gameChoice: 'other', billed: { amountMinor: '15000' } });
    expect(await charges(booking.id)).toHaveLength(0);
    const b = await bundle(booking.id);
    expect(b.supplementaryInvoices).toHaveLength(0);
    expect(b.creditNotes).toHaveLength(0);
    const fresh = await f.get(`/bookings/${booking.id}`);
    expect(fresh.json).toMatchObject({ gameId: null, gameChoice: 'other' });
    // from Other to a priced game: Other is the plain station rate, so the whole add-on is the difference
    const up = await change(session.id, { gameId: pricey }, session.version + 1);
    expect(up.status, JSON.stringify(up.json)).toBe(200);
    expect(up.json.charge.amount.amountMinor).toBe('1500');
    expect((await f.get(`/bookings/${booking.id}`)).json).toMatchObject({ gameId: pricey, gameChoice: null });
  });

  it('refuses a session that is not running, a game the station cannot play, and a missing choice', async () => {
    const { booking, session } = await live({ gameId: free, stationId: f.stationIds[3]! });
    const incompatible = await change(session.id, { gameId: elsewhere }, session.version);
    expect(incompatible.status).toBe(422);
    expect(incompatible.json.code).toBe('INCOMPATIBLE_GAME');
    const none = await change(session.id, {}, session.version);
    expect(none.status).toBe(400);
    const both = await change(session.id, { gameId: pricey, gameChoice: 'other' }, session.version);
    expect(both.status).toBe(400);
    expect(await charges(booking.id)).toHaveLength(0);
    expect((await q(`select game_id from bookings where id = $1`, [booking.id]))[0].game_id).toBe(free);

    const done = await f.post(`/sessions/${session.id}/complete`, { actualEndAt: plus(new Date(booking.current.startAt), 30).toISOString(), expectedVersion: session.version }, f.admin, idem());
    expect(done.status, JSON.stringify(done.json)).toBe(200);
    const after = await f.post(`/sessions/${session.id}/change-game-preview`, { gameId: pricey });
    expect(after.status).toBe(422);
    expect(after.json.code).toBe('INVALID_TRANSITION');
    const late = await change(session.id, { gameId: pricey }, done.json.session.version);
    expect(late.status).toBe(422);
    expect(late.json.code).toBe('INVALID_TRANSITION');
    expect(await charges(booking.id)).toHaveLength(0);
  });

  it('a session past its booked end changes the game with no charge (no time is left to re-price)', async () => {
    const { booking, session } = await live({ gameId: free, playedMinutes: 75 });
    const r = await change(session.id, { gameId: pricey }, session.version);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json.charge).toBeNull();
    expect(r.json.booking.gameId).toBe(pricey);
    expect(await charges(booking.id)).toHaveLength(0);
  });
});
