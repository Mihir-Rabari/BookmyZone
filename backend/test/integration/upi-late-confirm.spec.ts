import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { ClockService } from '../../src/common/clock';
import { TxService } from '../../src/common/db/tx';
import { BookingsService } from '../../src/modules/bookings/bookings.service';
import { createFixture, idem, slot, type Fixture } from '../helpers/fixture';
import { startHarness, type TestHarness } from '../helpers/test-app';

describe('late UPI UTR confirmation is never lost', () => {
  let h: TestHarness;
  let f: Fixture;
  let clock: ClockService;
  let pool: Pool;
  beforeAll(async () => {
    h = await startHarness({ RAZORPAY_ENABLED: 'false' });
    f = await createFixture(h, 'upi-late', { stations: 2 });
    clock = h.app.get(ClockService);
    pool = new Pool({ connectionString: h.databaseUrl, max: 2 });
  });
  afterAll(async () => { clock.freeze(null); await pool?.end(); await h?.close(); });

  const upi = async (stationId: string, startAt: Date) => {
    const r = await f.bookAt({ stationId, startAt, method: 'upi' });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    return r.json.booking as any;
  };
  const confirm = (b: any, utr: string) => f.post(`/bookings/${b.id}/confirm-payment`, { expectedVersion: b.version, utr }, f.admin, idem());
  const expire = async (startAt: Date) => {
    clock.freeze(new Date(startAt.getTime() + 60_000));
    await h.app.get(TxService).run((tx) => h.app.get(BookingsService).expireDueHolds(tx, f.v));
  };
  const cases = async (bookingId: string) => (await f.get('/attention?state=open&kind=payment_for_released_booking')).json.items.filter((x: any) => x.bookingId === bookingId);

  it('confirms normally when the hold expired but the station is still free', async () => {
    const t0 = slot(200);
    const b = await upi(f.stationIds[0]!, t0);
    await expire(t0);
    clock.freeze(new Date(t0.getTime() - 30 * 60_000)); // admin acts before the slot ends; the hold already expired
    await h.app.get(TxService).run((tx) => h.app.get(BookingsService).expireDueHolds(tx, f.v));
    expect((await f.get(`/bookings/${b.id}`)).json.state).toBe('expired');
    const c = await confirm(b, 'LATEFREE001');
    expect(c.status, JSON.stringify(c.json)).toBe(200);
    expect(c.json.outcome).toBe('confirmed');
    expect(c.json.booking.state).toBe('confirmed');
    expect(await cases(b.id)).toHaveLength(0);
    clock.freeze(null);
  });

  it('records the payment, keeps the booking released and opens the case when the station was taken', async () => {
    const t0 = slot(210);
    const b = await upi(f.stationIds[1]!, t0);
    await expire(t0);
    clock.freeze(new Date(t0.getTime() - 30 * 60_000));
    const other = await f.bookAt({ stationId: f.stationIds[1]!, startAt: t0, method: 'cash' });
    expect(other.status, JSON.stringify(other.json)).toBe(201);
    const c = await confirm(b, 'LATETAKEN01');
    expect(c.status, JSON.stringify(c.json)).toBe(200);
    expect(c.json.outcome).toBe('recorded_released');
    expect(c.json.booking.state).toBe('expired');
    const pay = await pool.query(`select utr, method, state, amount_minor from payments where booking_id = $1`, [b.id]);
    expect(pay.rows).toHaveLength(1);
    expect(pay.rows[0]).toMatchObject({ utr: 'LATETAKEN01', method: 'upi', state: 'captured' });
    const open = await cases(b.id);
    expect(open).toHaveLength(1);
    expect(open[0].reason).toBe('Payment received for released booking, rebook or refund');
    // same UTR again is a replay, not a second payment; a different booking cannot reuse the UTR
    const again = await confirm(b, 'LATETAKEN01');
    expect(again.status).toBe(200);
    expect(again.json.replayed).toBe(true);
    expect((await pool.query(`select 1 from payments where booking_id = $1`, [b.id])).rowCount).toBe(1);
    const t1 = slot(230);
    const b2 = await upi(f.stationIds[0]!, t1);
    const dup = await confirm(b2, 'latetaken01');
    expect(dup.status).toBe(409);
    expect(dup.json.code).toBe('DUPLICATE_UTR');
    clock.freeze(null);
  });

  it('records a late UTR for a cancelled (released hold) booking without confirming it', async () => {
    const t0 = slot(250);
    const r = await f.bookAt({ stationId: f.stationIds[0]!, startAt: t0, method: 'upi' });
    const b = r.json.booking;
    const rel = await f.post(`/holds/${r.json.hold.id}/release`, { expectedVersion: 1 }, f.admin, idem());
    expect(rel.status, JSON.stringify(rel.json)).toBe(200);
    const c = await confirm(b, 'LATECANCEL1');
    expect(c.status, JSON.stringify(c.json)).toBe(200);
    expect(c.json.outcome).toBe('recorded_released');
    expect(c.json.booking.state).toBe('cancelled');
    expect(await cases(b.id)).toHaveLength(1);
  });
});
