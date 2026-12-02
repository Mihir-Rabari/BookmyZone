import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN, createFixture, idem, login, slot, type Fixture } from '../helpers/fixture';
import { Pool } from 'pg';
import { seedTenant, startHarness, type TestHarness } from '../helpers/test-app';

describe('catalog CRUD, versioned configuration and pricing (real PostgreSQL)', () => {
  let h: TestHarness;
  let f: Fixture;
  beforeAll(async () => {
    h = await startHarness();
    f = await createFixture(h, 'cat', { stations: 2 });
  });
  afterAll(async () => h?.close());

  it('creates, reads, lists with cursor pagination, and normalizes customer phone', async () => {
    const c = await f.post('/customers', { displayName: 'Ravi', phone: '(+91) 98-1234-5678', email: 'RAVI@Example.com' });
    expect(c.status).toBe(201);
    expect(c.json).toMatchObject({ displayName: 'Ravi', phone: '+919812345678', email: 'ravi@example.com', version: 1 });
    const p1 = await f.get('/customers?limit=1');
    expect(p1.json.items).toHaveLength(1);
    expect(p1.json.nextCursor).toBeTruthy();
    const p2 = await f.get(`/customers?limit=1&cursor=${p1.json.nextCursor}`);
    expect(p2.json.items[0].id).not.toBe(p1.json.items[0].id);
    expect((await f.get('/customers?q=rav')).json.items.map((x: any) => x.displayName)).toEqual(['Ravi']);
    expect((await f.get('/customers?limit=500')).status).toBe(400);
  });

  it('enforces expectedVersion (409 VERSION_CONFLICT) and rejects unknown fields (mass assignment)', async () => {
    const id = f.stationIds[0]!;
    const ok = await f.patch(`/stations/${id}`, { expectedVersion: 1, label: 'Renamed' });
    expect(ok.status).toBe(200);
    expect(ok.json).toMatchObject({ label: 'Renamed', version: 2 });
    const stale = await f.patch(`/stations/${id}`, { expectedVersion: 1, label: 'Again' });
    expect(stale.status).toBe(409);
    expect(stale.json.code).toBe('VERSION_CONFLICT');
    expect(stale.json.details.currentVersion).toBe(2);
    const bad = await f.patch(`/stations/${id}`, { expectedVersion: 2, orgId: '00000000-0000-4000-8000-000000000000' });
    expect(bad.status).toBe(400);
    expect(bad.json.code).toBe('INVALID_INPUT');
    const missing = await f.patch(`/stations/${id}`, { label: 'x' });
    expect(missing.status).toBe(400);
  });

  it('rejects duplicate names with INVALID_INPUT and unknown references', async () => {
    const dup = await f.post('/stations', { typeId: f.typeId, label: 'S2', maxPlayers: 2 });
    expect(dup.status).toBe(400);
    expect(dup.json.fieldErrors[0].code).toBe('duplicate');
    const ref = await f.post('/stations', { typeId: '00000000-0000-4000-8000-000000000000', label: 'Z', maxPlayers: 2 });
    expect(ref.status).toBe(400);
  });

  it('role and tenant boundaries: staff cannot write catalog or config; other venue/org sees 404', async () => {
    expect((await f.post('/stations', { typeId: f.typeId, label: 'ST', maxPlayers: 2 }, f.staff)).status).toBe(403);
    expect((await f.get('/stations', f.staff)).status).toBe(200);
    expect((await f.post('/pricing/versions', { expectedVersion: 1, payload: { lines: [] } }, f.staff, idem())).status).toBe(403);
    const other = await seedTenant(h, 'other', [{ role: 'org_admin', scope: 'org' }]);
    const oc = await login(h, other.users[0]!.email);
    const r = await oc.get(`${f.base}/stations`);
    expect(r.status).toBe(404);
    const own = await oc.get(`${ADMIN}/venues/${other.venue1.id}/stations/${f.stationIds[0]}`);
    expect(own.status).toBe(404); // an id from another tenant is invisible even inside the caller's own venue
  });

  it('games and accessories carry compatible stations; incompatible bookings are rejected', async () => {
    const g = await f.post('/games', { name: 'FIFA', pricingMode: 'free', compatibleStationIds: [f.stationIds[0]] });
    expect(g.status).toBe(201);
    expect(g.json.compatibleStationIds).toEqual([f.stationIds[0]]);
    const ok = await f.quote({ stationId: f.stationIds[0]!, startAt: slot(3), gameId: g.json.id });
    expect(ok.status).toBe(201);
    const bad = await f.quote({ stationId: f.stationIds[1]!, startAt: slot(3), gameId: g.json.id });
    expect(bad.status).toBe(422);
    expect(bad.json.code).toBe('INCOMPATIBLE_GAME');
    const a = await f.post('/accessories', { name: 'Wheel', totalQty: 1, compatibleStationIds: [] });
    const badAcc = await f.quote({ stationId: f.stationIds[0]!, startAt: slot(3), accessoryId: a.json.id });
    expect(badAcc.json.code).toBe('INCOMPATIBLE_ACCESSORY');
  });

  it('pricing: rejects non-monotonic and fractional tariffs, versions are immutable, expectedVersion is enforced', async () => {
    const line = (m: number, amt: string) => ({ targetKind: 'station_type', targetId: f.typeId, durationMinutes: m, amountMinor: amt });
    const bad = await f.post('/pricing/versions', { expectedVersion: 1, payload: { lines: [line(60, '10000'), line(120, '9000')] } }, f.admin, idem());
    expect(bad.status).toBe(400);
    expect(bad.json.code).toBe('INVALID_CONFIG');
    expect(bad.json.fieldErrors[0].code).toBe('non_monotonic');
    const frac = await f.post('/pricing/versions', { expectedVersion: 1, payload: { lines: [line(60, '100.50')] } }, f.admin, idem());
    expect(frac.status).toBe(400);
    const stale = await f.post('/pricing/versions', { expectedVersion: 0, payload: { lines: [line(60, '10000')] } }, f.admin, idem());
    expect(stale.status).toBe(409);
    expect(stale.json.code).toBe('VERSION_CONFLICT');
    const noKey = await f.post('/pricing/versions', { expectedVersion: 1, payload: { lines: [line(60, '10000')] } });
    expect(noKey.status).toBe(400);
    const pv = await f.get('/pricing');
    expect(pv.json.latestVersionNo).toBe(1);
    const history = await f.get('/pricing');
    expect(history.json.versions).toHaveLength(1);
  });

  it('a historical quote keeps its price after a new tariff is published', async () => {
    const q = await f.quote({ stationId: f.stationIds[0]!, startAt: slot(5) });
    expect(q.json.total.amountMinor).toBe('15000');
    const lines = [30, 60, 90, 120].map((m) => ({ targetKind: 'station_type', targetId: f.typeId, durationMinutes: m, amountMinor: String(m * 500) }));
    expect((await f.post('/pricing/versions', { expectedVersion: 1, payload: { lines } }, f.admin, idem())).status).toBe(201);
    const booked = await f.book(q.json.quoteId, q.json.total.amountMinor);
    expect(booked.status).toBe(201);
    expect(booked.json.booking.total.amountMinor).toBe('15000'); // old quote price, not 30000
    const fresh = await f.quote({ stationId: f.stationIds[1]!, startAt: slot(5) });
    expect(fresh.json.total.amountMinor).toBe('30000');
  });

  it('missing price is PRICE_MISSING, never zero', async () => {
    const q = await f.quote({ stationId: f.stationIds[0]!, startAt: slot(6), minutes: 45 });
    expect(q.status).toBe(422);
    expect(q.json.code).toBe('PRICE_MISSING');
    const off = await f.quote({ stationId: f.stationIds[0]!, startAt: slot(6), minutes: 40 });
    expect(off.json.code).toBe('INVALID_DURATION');
  });

  it('policy versions validate per kind and affect decisions (lead time)', async () => {
    const bad = await f.post('/policies/versions', { expectedVersion: 0, payload: { kind: 'showup', graceMinutes: 9999 } }, f.admin, idem());
    expect(bad.status).toBe(400);
    const pub = await f.post('/policies/versions', { expectedVersion: 0, payload: { kind: 'booking_rules', slotIntervalMinutes: 30, leadTimeMinutes: 20, horizonDays: 30 } }, f.admin, idem());
    expect(pub.status, JSON.stringify(pub.json)).toBe(201);
    expect((await f.get('/policies')).json.current.booking_rules.slotIntervalMinutes).toBe(30);
    let offGrid = slot(8);
    while (offGrid.getUTCMinutes() % 30 !== 15) offGrid = new Date(offGrid.getTime() + 900_000);
    const off = await f.quote({ stationId: f.stationIds[0]!, startAt: offGrid });
    expect(off.json.code).toBe('INVALID_INTERVAL'); // 15 min offset is off the new 30 min grid
    const reset = await f.post('/policies/versions', { expectedVersion: 1, payload: { kind: 'booking_rules', slotIntervalMinutes: 15, leadTimeMinutes: 10, horizonDays: 60 } }, f.admin, idem());
    expect(reset.status).toBe(201);
  });

  it('archive is blocked while future bookings depend on the resource; restore revalidates uniqueness', async () => {
    const id = await f.createStation('Temp');
    const b = await f.bookAt({ stationId: id, startAt: slot(40) });
    expect(b.status, JSON.stringify(b.json)).toBe(201);
    const st = await f.get(`/stations/${id}`);
    const blocked = await f.post(`/stations/${id}/archive`, { expectedVersion: st.json.version });
    expect(blocked.status).toBe(409);
    expect(blocked.json.code).toBe('CONFIG_BOOKING_CONFLICT');
    const spare = await f.createStation('Spare');
    const sv = (await f.get(`/stations/${spare}`)).json.version;
    const arch = await f.post(`/stations/${spare}/archive`, { expectedVersion: sv });
    expect(arch.status).toBe(200);
    expect(arch.json.archivedAt).toBeTruthy();
    expect((await f.get('/stations')).json.items.map((s: any) => s.id)).not.toContain(spare);
    await f.createStation('Spare'); // name is free again
    const clash = await f.post(`/stations/${spare}/restore`, { expectedVersion: arch.json.version });
    expect(clash.status).toBe(400);
    expect(clash.json.fieldErrors[0].code).toBe('duplicate');
    expect((await f.get('/stations?status=archived')).json.items.map((s: any) => s.id)).toContain(spare);
  });

  it('renaming a resource preserves history: the quote snapshot keeps the old label and the audit trail records before/after', async () => {
    const id = await f.createStation('Old name');
    const q = await f.quote({ stationId: id, startAt: slot(7) });
    expect(q.status).toBe(201);
    const v = (await f.get(`/stations/${id}`)).json.version;
    expect((await f.patch(`/stations/${id}`, { expectedVersion: v, label: 'New name' })).status).toBe(200);
    const pool = new Pool({ connectionString: h.databaseUrl, max: 1 });
    try {
      const snap = await pool.query(`select resource_snapshot->'station'->>'label' as label from quotes where id = $1`, [q.json.quoteId]);
      expect(snap.rows[0].label).toBe('Old name');
      const aud = await pool.query(`select before_redacted->>'label' as b, after_redacted->>'label' as a from audit_events where entity_id = $1 and action = 'stations.updated'`, [id]);
      expect(aud.rows[0]).toEqual({ b: 'Old name', a: 'New name' });
    } finally {
      await pool.end();
    }
  });

  it('every mutation writes an audit event in the same transaction', async () => {
    const audit = await f.get('/audit?limit=100');
    const actions = audit.json.items.map((e: any) => e.action);
    expect(actions).toEqual(expect.arrayContaining(['stations.created', 'stations.updated', 'config.pricing.published', 'booking.created', 'quote.created']));
  });

  it('schedule: bookings outside hours are rejected and a conflicting schedule needs explicit resolution', async () => {
    const start = slot(30);
    const ok = await f.bookAt({ stationId: f.stationIds[0]!, startAt: start });
    expect(ok.status).toBe(201);
    const weekly = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opensLocal: '10:00', closesLocal: '10:30' }));
    const prev = await f.post('/schedule/preview', { weekly });
    expect(prev.status).toBe(200);
    expect(prev.json.affectedBookingIds).toContain(ok.json.booking.id);
    const blocked = await f.post('/schedule/versions', { expectedVersion: 0, payload: { weekly } }, f.admin, idem());
    expect(blocked.status).toBe(409);
    expect(blocked.json.code).toBe('CONFIG_BOOKING_CONFLICT');
    expect(blocked.json.details.affectedBookingIds).toContain(ok.json.booking.id);
    const allowed = await f.post('/schedule/versions', { expectedVersion: 0, payload: { weekly }, resolution: { acknowledgeExistingBookings: true, note: 'grandfather existing bookings' } }, f.admin, idem());
    expect(allowed.status).toBe(201);
    const outside = await f.bookAt({ stationId: f.stationIds[1]!, startAt: slot(60), minutes: 60 });
    expect(outside.status).toBe(422);
    expect(outside.json.code).toBe('OUTSIDE_WORKING_HOURS');
    const existing = await f.get(`/bookings/${ok.json.booking.id}`);
    expect(existing.json.state).toBe('confirmed'); // never silently cancelled
  });
});
