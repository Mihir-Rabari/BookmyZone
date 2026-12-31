import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ClockService } from '../../src/common/clock';
import { createFixture, idem, slot, type Fixture } from '../helpers/fixture';
import { startHarness, type TestHarness } from '../helpers/test-app';

/** Customer check-in code, the bar (menu, stock, orders, tab) and the rule that the tab is paid before a session ends. */
describe('check-in code and bar (real PostgreSQL)', () => {
  let h: TestHarness;
  let f: Fixture;
  let clock: ClockService;
  let token = '';
  const PHONE = '9876543210';
  const api = (path: string) => `${h.url}/api/v1/customer${path}`;
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(api(path), {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: r.status, json: (await r.json().catch(() => null)) as any };
  };

  beforeAll(async () => {
    h = await startHarness();
    f = await createFixture(h, 'bar', { stations: 3 });
    clock = h.app.get(ClockService);
    const req = await fetch(api('/auth/otp/request'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ phone: PHONE, mode: 'signup' }) }).then((r) => r.json() as any);
    const ok = await fetch(api('/auth/otp/verify'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ phone: PHONE, code: req.devCode, name: 'Asha K' }) }).then((r) => r.json() as any);
    token = ok.token;
  });
  afterAll(async () => { clock.freeze(null); await h?.close(); });

  /** A confirmed customer-app booking: the customer books by cash, staff approve it. */
  async function confirmedBooking(station: number, hoursAhead: number) {
    const start = slot(hoursAhead);
    const q = await call('POST', `/venues/${f.v}/quotes`, { stationId: f.stationIds[station], players: 2, startAt: start.toISOString(), durationMinutes: 60 });
    expect(q.status, JSON.stringify(q.json)).toBe(201);
    const bk = await call('POST', `/venues/${f.v}/bookings`, { quoteId: q.json.quoteId, expectedQuoteTotal: q.json.total, paymentMethod: 'cash' });
    expect(bk.status, JSON.stringify(bk.json)).toBe(201);
    const admin = await f.get(`/bookings/${bk.json.id}`);
    const ok = await f.post(`/bookings/${bk.json.id}/confirm-payment`, { method: 'cash', expectedVersion: admin.json.version }, f.admin, idem());
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    return { id: bk.json.id as string, start };
  }

  const checkIn = async (id: string, at: Date, extra: object = {}) => {
    const b = await f.get(`/bookings/${id}`);
    // rawPost sends exactly what the test gives (the shared f.post would add the booking's real code)
    return f.rawPost(`/bookings/${id}/check-in`, { actualArrivalAt: at.toISOString(), expectedVersion: b.json.version, ...extra }, f.admin, idem());
  };

  it('the customer sees a code once confirmed; staff cannot check in without it and it is never in the admin payload', async () => {
    const { id, start } = await confirmedBooking(0, 30);
    const mine = await call('GET', `/bookings/${id}`);
    expect(mine.json.state).toBe('confirmed');
    expect(mine.json.checkInCode).toMatch(/^\d{6}$/);
    const admin = await f.get(`/bookings/${id}`);
    expect(admin.json.requiresCheckinCode).toBe(true);
    expect(JSON.stringify(admin.json)).not.toContain(mine.json.checkInCode);

    clock.freeze(start);
    const none = await checkIn(id, start);
    expect(none.status).toBe(400);
    expect(JSON.stringify(none.json)).toContain('code_required');
    const wrong = await checkIn(id, start, { code: mine.json.checkInCode === '000000' ? '111111' : '000000' });
    expect(wrong.status).toBe(400);
    expect(JSON.stringify(wrong.json)).toContain('code_invalid');
    const right = await checkIn(id, start, { code: mine.json.checkInCode });
    expect(right.status, JSON.stringify(right.json)).toBe(200);
    expect(right.json.booking.state).toBe('live');
    expect((await call('GET', `/bookings/${id}`)).json.checkInCode).toBeNull();
    clock.freeze(null);
  });

  it('five wrong codes lock the check-in, even for the right code', async () => {
    const { id, start } = await confirmedBooking(1, 31);
    const code = (await call('GET', `/bookings/${id}`)).json.checkInCode as string;
    const bad = code === '123456' ? '654321' : '123456';
    clock.freeze(start);
    for (let i = 0; i < 5; i++) expect((await checkIn(id, start, { code: bad })).status).toBe(400);
    const locked = await checkIn(id, start, { code });
    expect(locked.status).toBe(429);
    clock.freeze(null);
  });

  /** A booking made by staff in the admin New booking form (not a walk-in unless asked): the customer is not at the desk yet. */
  async function staffBooking(station: number, hoursAhead: number, walkIn = false) {
    const start = walkIn ? new Date(Math.floor(Date.now() / 60_000) * 60_000) : slot(hoursAhead);
    const q = await f.quote({ stationId: f.stationIds[station]!, startAt: start, walkIn });
    expect(q.status, JSON.stringify(q.json)).toBe(201);
    const b = await f.book(q.json.quoteId, q.json.total.amountMinor, 'cash', walkIn);
    expect(b.status, JSON.stringify(b.json)).toBe(201);
    return { id: b.json.booking.id as string, start, booking: b.json.booking };
  }
  const sql = async (text: string, params: unknown[] = []) => {
    const pg = new PgClient({ connectionString: h.databaseUrl });
    await pg.connect();
    try { return (await pg.query(text, params)).rows; } finally { await pg.end(); }
  };

  it('a booking made by staff also gets a code: check-in needs it, a wrong one is counted, the right one starts, and the admin payload never shows it', async () => {
    const { id, start, booking } = await staffBooking(2, 32);
    expect(booking.requiresCheckinCode).toBe(true);
    const code = (await f.checkinCodeOf(id))!;
    expect(code).toMatch(/^\d{6}$/);
    expect(JSON.stringify((await f.get(`/bookings/${id}`)).json)).not.toContain(code);
    clock.freeze(start);
    const none = await checkIn(id, start);
    expect(none.status).toBe(400);
    expect(JSON.stringify(none.json)).toContain('code_required');
    const wrong = await checkIn(id, start, { code: code === '000000' ? '111111' : '000000' });
    expect(wrong.status).toBe(400);
    expect(JSON.stringify(wrong.json)).toContain('code_invalid');
    expect((await sql('select checkin_attempts n from bookings where id = $1', [id]))[0].n).toBe(1);
    const right = await checkIn(id, start, { code });
    expect(right.status, JSON.stringify(right.json)).toBe(200);
    expect(right.json.booking.state).toBe('live');
    clock.freeze(null);
  });

  it('completing a session never needs a code', async () => {
    const { id, start } = await staffBooking(0, 33);
    clock.freeze(start);
    const ci = await checkIn(id, start, { code: (await f.checkinCodeOf(id))! });
    expect(ci.status, JSON.stringify(ci.json)).toBe(200);
    const end = new Date(start.getTime() + 30 * 60_000);
    clock.freeze(end);
    const done = await f.rawPost(`/sessions/${ci.json.session.id}/complete`, { actualEndAt: end.toISOString(), expectedVersion: ci.json.session.version }, f.admin, idem());
    expect(done.status, JSON.stringify(done.json)).toBe(200);
    expect(done.json.session.state).toBe('completed');
    clock.freeze(null);
  });

  it('a walk-in booking has no code and starts at once', async () => {
    const { id, start, booking } = await staffBooking(1, 0, true);
    expect(booking.requiresCheckinCode).toBe(false);
    expect(await f.checkinCodeOf(id)).toBeNull();
    const at = new Date(start.getTime() + 1000);
    clock.freeze(at);
    const ci = await checkIn(id, at);
    expect(ci.status, JSON.stringify(ci.json)).toBe(200);
    expect(ci.json.booking.state).toBe('live');
    clock.freeze(null);
  });

  it('an audited staff correction from an attention case needs no code; an old booking with a null code stays startable', async () => {
    const { id, start } = await staffBooking(2, 34);
    const lateAt = new Date(start.getTime() + 16 * 60_000); // past the show-up grace
    clock.freeze(lateAt);
    const late = await checkIn(id, lateAt, { code: (await f.checkinCodeOf(id))! });
    expect(late.status).toBe(422);
    const cases = await f.get('/attention?state=open&kind=missed_checkin');
    const c = cases.json.items.find((x: any) => x.bookingId === id);
    expect(c).toBeTruthy();
    const bk = (await f.get(`/bookings/${id}`)).json;
    expect(bk.state).toBe('released_attention');
    const fix = await f.rawPost(`/attention/${c.id}/resolve`, { action: 'correct_checkin', reason: 'customer was at the desk', expectedVersion: c.version, actionPayload: { bookingVersion: bk.version, actualArrivalAt: new Date(start.getTime() + 5 * 60_000).toISOString() } }, f.admin, idem());
    expect(fix.status, JSON.stringify(fix.json)).toBe(200);
    expect((await f.get(`/bookings/${id}`)).json.state).toBe('live');
    clock.freeze(null);

    // Bookings made before this rule have no code and are not backfilled: they start without one.
    const old = await staffBooking(0, 35);
    await sql('update bookings set checkin_code = null where id = $1', [old.id]);
    clock.freeze(old.start);
    const ci = await checkIn(old.id, old.start);
    expect(ci.status, JSON.stringify(ci.json)).toBe(200);
    clock.freeze(null);
  });

  it('the bar opens after check-in: menu and stock, customer and staff orders, serving, and the tab must be paid before the session ends', async () => {
    const { id, start } = await confirmedBooking(0, 50);
    const code = (await call('GET', `/bookings/${id}`)).json.checkInCode as string;

    // menu managed by staff
    const mk = await f.post('/bar/items', { name: 'Cold coffee', priceMinor: '5000', stockQty: 3 });
    expect(mk.status, JSON.stringify(mk.json)).toBe(201);
    const coffee = mk.json;
    expect((await f.post('/bar/items', { name: 'Cold coffee', priceMinor: '1' })).status).toBe(400); // duplicate name
    const chips = (await f.post('/bar/items', { name: 'Chips', priceMinor: '2000' })).json;
    expect(chips.stockQty).toBe(0);
    const restocked = await f.post(`/bar/items/${chips.id}/stock`, { delta: 5, reason: 'restock' });
    expect(restocked.json.stockQty).toBe(5);
    expect((await f.post(`/bar/items/${chips.id}/stock`, { delta: -9, reason: 'adjust' })).status).toBe(400); // never below zero

    // closed until the customer is checked in
    const before = await call('GET', `/bookings/${id}/bar`);
    expect(before.json.open).toBe(false);
    expect(before.json.menu).toEqual([]);
    expect((await call('POST', `/bookings/${id}/bar/orders`, { lines: [{ itemId: coffee.id, qty: 1 }] })).status).toBe(422);

    clock.freeze(start);
    const ci = await checkIn(id, start, { code });
    expect(ci.status, JSON.stringify(ci.json)).toBe(200);
    clock.freeze(new Date(start.getTime() + 20 * 60_000));

    const open = await call('GET', `/bookings/${id}/bar`);
    expect(open.json.open).toBe(true);
    expect(open.json.menu.map((m: { name: string }) => m.name)).toEqual(['Chips', 'Cold coffee']);

    // customer orders; stock drops; too many is refused
    const o1 = await call('POST', `/bookings/${id}/bar/orders`, { lines: [{ itemId: coffee.id, qty: 2 }] });
    expect(o1.status, JSON.stringify(o1.json)).toBe(201);
    expect(o1.json.tab.due.amountMinor).toBe('10000');
    const tooMany = await call('POST', `/bookings/${id}/bar/orders`, { lines: [{ itemId: coffee.id, qty: 2 }] });
    expect(tooMany.status).toBe(400);
    expect(JSON.stringify(tooMany.json)).toContain('out_of_stock');

    // staff see it, create one of their own, serve the first
    const openOrders = await f.get('/bar/orders');
    expect(openOrders.json.items).toHaveLength(1);
    expect(openOrders.json.openCount).toBe(1);
    expect(openOrders.json.items[0]).toMatchObject({ source: 'customer', state: 'placed', stationLabel: expect.any(String) });
    const adminOrder = await f.post('/bar/orders', { bookingId: id, lines: [{ itemId: coffee.id, qty: 1 }, { itemId: chips.id, qty: 2 }] });
    expect(adminOrder.status, JSON.stringify(adminOrder.json)).toBe(201);
    expect(adminOrder.json.total.amountMinor).toBe('9000');
    const served = await f.post(`/bar/orders/${openOrders.json.items[0].id}/serve`, {});
    expect(served.json.state).toBe('served');
    expect((await f.post(`/bar/orders/${openOrders.json.items[0].id}/cancel`, { expectedVersion: served.json.version })).status).toBe(422); // served cannot be cancelled
    const items = (await f.get('/bar/items')).json.items as { name: string; stockQty: number }[];
    expect(items.find((i) => i.name === 'Cold coffee')!.stockQty).toBe(0);
    expect(items.find((i) => i.name === 'Chips')!.stockQty).toBe(3);

    // cancelling the unserved staff order returns its stock
    const cancelled = await f.post(`/bar/orders/${adminOrder.json.id}/cancel`, { expectedVersion: adminOrder.json.version, reason: 'changed mind' });
    expect(cancelled.json.state).toBe('cancelled');
    expect(((await f.get('/bar/items')).json.items as { name: string; stockQty: number }[]).find((i) => i.name === 'Cold coffee')!.stockQty).toBe(1);

    // the tab (10000) blocks ending the session
    const tab = await f.get(`/bookings/${id}/bar`);
    expect(tab.json.due.amountMinor).toBe('10000');
    const live = await f.get(`/bookings/${id}`);
    const sessionId = live.json.session.id as string;
    const end = new Date(start.getTime() + 15 * 60_000);
    const blocked = await f.post(`/sessions/${sessionId}/complete`, { actualEndAt: end.toISOString(), expectedVersion: live.json.session.version }, f.admin, idem());
    expect(blocked.status).toBe(409);
    expect(blocked.json.code).toBe('PAYMENT_STATE_CONFLICT');
    expect(JSON.stringify(blocked.json)).toContain('bar_tab_unpaid');

    // staff mark it paid: UPI without a UTR is fine for staff; a part payment keeps the rest due
    const part = await f.post(`/bookings/${id}/bar/settle`, { method: 'cash', amountMinor: '4000' });
    expect(part.status, JSON.stringify(part.json)).toBe(200);
    expect(part.json.due.amountMinor).toBe('6000');
    expect((await f.post(`/sessions/${sessionId}/complete`, { actualEndAt: end.toISOString(), expectedVersion: live.json.session.version }, f.admin, idem())).status).toBe(409);
    expect((await f.post(`/bookings/${id}/bar/settle`, { method: 'upi', amountMinor: '9999' })).status).toBe(400); // more than due
    const rest = await f.post(`/bookings/${id}/bar/settle`, { method: 'upi' });
    expect(rest.status, JSON.stringify(rest.json)).toBe(200);
    expect(rest.json.due.amountMinor).toBe('0');
    expect(rest.json.payments.map((p: { method: string; utr: string | null }) => [p.method, p.utr])).toEqual([['cash', null], ['upi', null]]);
    expect((await f.post(`/bookings/${id}/bar/settle`, { method: 'cash' })).status).toBe(422); // nothing due
    const done = await f.post(`/sessions/${sessionId}/complete`, { actualEndAt: end.toISOString(), expectedVersion: live.json.session.version }, f.admin, idem());
    expect(done.status, JSON.stringify(done.json)).toBe(200);
    clock.freeze(null);
    // after the session the bar is closed again, but the customer still sees what they ordered and paid
    const past = (await call('GET', `/bookings/${id}/bar`)).json;
    expect(past.open).toBe(false);
    expect(past.menu).toEqual([]);
    expect(past.tab.orders.filter((o: { state: string }) => o.state !== 'cancelled')).toHaveLength(1);
    expect(past.tab.ordered.amountMinor).toBe('10000');
    expect(past.tab.due.amountMinor).toBe('0');

    // Archiving removes the item from the live menu, never its historical order/stock records.
    const currentCoffee = ((await f.get('/bar/items')).json.items as { id: string; version: number }[]).find((i) => i.id === coffee.id)!;
    const oldStockMoves = await sql('select count(*)::int n from bar_stock_moves where item_id = $1', [coffee.id]);
    const staleArchive = await f.post(`/bar/items/${coffee.id}/archive`, { expectedVersion: coffee.version });
    expect(staleArchive.status).toBe(409);
    const archived = await f.post(`/bar/items/${coffee.id}/archive`, { expectedVersion: currentCoffee.version });
    expect(archived.status, JSON.stringify(archived.json)).toBe(200);
    expect(archived.json).toMatchObject({ id: coffee.id, active: false, archivedAt: expect.any(String), version: currentCoffee.version + 1 });
    expect((await f.post(`/bar/items/${coffee.id}/archive`, { expectedVersion: currentCoffee.version })).json.version).toBe(archived.json.version);
    expect((await f.get('/bar/items?status=active')).json.items.find((i: { id: string }) => i.id === coffee.id)).toBeUndefined();
    expect((await f.get('/bar/items?status=archived')).json.items.find((i: { id: string }) => i.id === coffee.id)).toMatchObject({ active: false });
    expect(await sql('select count(*)::int n from bar_stock_moves where item_id = $1', [coffee.id])).toEqual(oldStockMoves);
    expect((await call('GET', `/bookings/${id}/bar`)).json.tab.orders).toEqual(past.tab.orders);
    const replacement = await f.post('/bar/items', { name: 'Cold coffee', priceMinor: '5500' });
    expect(replacement.status, JSON.stringify(replacement.json)).toBe(201);
    expect(replacement.json.id).not.toBe(coffee.id);

    // bar revenue is revenue: the sales report and the cash drawer count the 4000 cash and 6000 UPI taken at the desk
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
    const sales = (await f.get(`/reports?from=${day}&to=${day}&type=sales`)).json;
    expect(Number(sales.totals.bar.amountMinor)).toBeGreaterThanOrEqual(10000);
    expect(Number(sales.totals.collected.amountMinor)).toBeGreaterThanOrEqual(Number(sales.totals.bar.amountMinor));
    const preview = (await f.get(`/daily-closing/${day}/preview`)).json;
    expect(Number(preview.components.cashCaptured.amountMinor)).toBeGreaterThanOrEqual(4000);
    expect(Number(preview.components.onlineCaptured.amountMinor)).toBeGreaterThanOrEqual(6000);
  });

  it('the customer cannot reach another customer\'s bar', async () => {
    expect((await call('GET', '/bookings/00000000-0000-4000-8000-000000000000/bar')).status).toBe(404);
  });
  it('a start that cannot fit the asked duration is offered as a shorter, partial slot', async () => {
    const { start } = await confirmedBooking(2, 60); // station 2 is taken from slot(60)
    const from = new Date(start.getTime() - 120 * 60_000);
    const r = await f.post('/availability/search', { stationId: f.stationIds[2], from: from.toISOString(), to: new Date(from.getTime() + 1_800_000).toISOString(), durationMinutes: 240 });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const first = r.json.slots.find((x: any) => x.startAt === from.toISOString());
    expect(first.status).toBe('partial');
    expect(first.availableMinutes).toBe(120);
    expect(first.reasons).toContain('station_busy');
  });

  it('the payments ledger names the customer, the booking and the mode, and filters by mode', async () => {
    const all = await f.get('/payments?limit=100');
    expect(all.status).toBe(200);
    const cash = all.json.items.filter((p: any) => p.method === 'cash');
    expect(cash.length).toBeGreaterThan(0);
    expect(cash[0], JSON.stringify(cash[0])).toMatchObject({ customerName: expect.stringMatching(/^Asha/), source: "booking" });
    expect(cash[0].bookingReference).toMatch(/^BMZ-/);
    const upi = await f.get('/payments?method=upi');
    expect(upi.json.items.every((p: any) => p.method === 'upi')).toBe(true);
    const onlyCash = await f.get('/payments?method=cash');
    expect(onlyCash.json.items.length).toBe(cash.length);
  });
});
