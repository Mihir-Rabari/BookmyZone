import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { TxService } from '../../src/common/db/tx';
import { DocumentsService } from '../../src/modules/finance/documents.service';
import { InvoicesService } from '../../src/modules/billing/invoices.service';
import { createFixture, slot, type Fixture } from '../helpers/fixture';
import { startHarness, type TestHarness } from '../helpers/test-app';

describe('invoice settings change racing with invoice issuing (real PostgreSQL)', () => {
  let h: TestHarness;
  let f: Fixture;
  let pool: Pool;

  beforeAll(async () => {
    h = await startHarness();
    f = await createFixture(h, 'invset', { stations: 2 });
    pool = new Pool({ connectionString: h.databaseUrl, max: 4 });
  });
  afterAll(async () => {
    await pool?.end();
    await h?.close();
  });

  const pending = async (p: Promise<unknown>, ms = 600) => Promise.race([p.then(() => false), new Promise<boolean>((r) => setTimeout(() => r(true), ms))]);

  it('an issuance that starts while a yearStartMonth change is in flight reads the committed value, never the stale one', async () => {
    // A confirmed, unpaid gateway booking: billable, and the venue has no document yet.
    const b = await f.bookAt({ stationId: f.stationIds[0]!, startAt: slot(40), method: 'razorpay' });
    expect(b.status, JSON.stringify(b.json)).toBe(201);
    const bookingId = b.json.booking.id as string;
    await pool.query(`update bookings set state = 'confirmed' where id = $1`, [bookingId]);
    expect((await pool.query(`select count(*)::int n from invoices where venue_id = $1`, [f.v])).rows[0].n).toBe(0);
    const settings = await f.get('/invoice-settings');
    expect(settings.json.yearStartMonth).toBe(1);

    const txs = h.app.get(TxService);
    const docs = h.app.get(DocumentsService);
    const invoices = h.app.get(InvoicesService);
    const venue = { id: f.v, orgId: f.tenant.org.id, timezone: 'Asia/Kolkata', currency: 'INR' };
    const userId = (await pool.query(`select id from auth_user where email = $1`, [f.tenant.users[0]!.email])).rows[0].id as string;
    let changed!: () => void;
    let release!: () => void;
    const changedSignal = new Promise<void>((r) => { changed = r; });
    const releaseSignal = new Promise<void>((r) => { release = r; });
    // The settings change holds the venue row (and has found no document yet) but has not committed.
    const change = txs.run(async (tx) => {
      const out = await docs.updateSettings(tx, venue, userId, { expectedVersion: settings.json.version, yearStartMonth: 4 });
      changed();
      await releaseSignal;
      return out;
    });
    await changedSignal;
    // The issuance starts now. It must not number the invoice with the stale year start (1 = calendar year).
    const issuance = txs.run((tx) => invoices.ensureInvoice(tx, venue, null, { bookingId }));
    expect(await pending(issuance), 'the issuance must wait for the change holding the venue row').toBe(true);
    release();
    expect((await change).yearStartMonth).toBe(4);
    const inv = await issuance;
    expect(inv?.period, 'numbered in the April-start year, like every later document').toMatch(/^\d{4}-\d{2}$/);
    const after = await f.get('/invoice-settings');
    expect(after.json.yearStartMonth).toBe(4);
    const periods = (await pool.query(`select distinct period from invoices where venue_id = $1`, [f.v])).rows.map((r) => r.period);
    expect(periods).toEqual([inv!.period]);
  });

  it('a change that commits first is seen by the next issuance (no stale settings)', async () => {
    const f2 = await createFixture(h, 'invset2', { stations: 2 });
    const s = await f2.get('/invoice-settings');
    const changed = await f2.patch('/invoice-settings', { expectedVersion: s.json.version, yearStartMonth: 4 });
    expect(changed.status, JSON.stringify(changed.json)).toBe(200);
    const booked = await f2.bookAt({ stationId: f2.stationIds[0]!, startAt: slot(41), method: 'cash' });
    expect(booked.status, JSON.stringify(booked.json)).toBe(201);
    const row = (await pool.query(`select number, period from invoices where venue_id = $1 and kind = 'invoice'`, [f2.v])).rows[0];
    expect(row.period, row.number).toMatch(/^\d{4}-\d{2}$/); // April start: 2026-27, not the calendar year
  });
});
