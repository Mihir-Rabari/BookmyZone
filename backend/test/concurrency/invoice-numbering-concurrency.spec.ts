import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { TxService } from '../../src/common/db/tx';
import { PaymentsCoreService } from '../../src/modules/payments/payments-core.service';
import { MockPaymentProvider, PAYMENT_PROVIDER } from '../../src/modules/payments/provider';
import { createFixture, idem, slot, type Fixture } from '../helpers/fixture';
import { startHarness, type TestHarness } from '../helpers/test-app';

const N = 20;

describe('invoice and receipt numbering under concurrency (real PostgreSQL)', () => {
  let h: TestHarness;
  let f: Fixture;
  let pool: Pool;
  let gw: MockPaymentProvider;

  beforeAll(async () => {
    h = await startHarness();
    f = await createFixture(h, 'invc', { stations: N });
    pool = new Pool({ connectionString: h.databaseUrl, max: 4 });
    gw = h.app.get(PAYMENT_PROVIDER) as MockPaymentProvider;
  });
  afterAll(async () => {
    await pool?.end();
    await h?.close();
  });

  const gapFree = async () => {
    const rows = (await pool.query(`select series, period, array_agg(seq order by seq) as seqs, count(distinct number)::int as n, count(*)::int as c from invoices where venue_id = $1 group by series, period`, [f.v])).rows;
    for (const r of rows) {
      const seqs = (r.seqs as number[]).map(Number);
      expect(seqs, `${r.series} ${r.period} must be 1..n without gaps`).toEqual(seqs.map((_, i) => i + 1));
      expect(r.n, 'numbers are unique').toBe(r.c);
      const c = (await pool.query(`select last_value from document_sequences where venue_id = $1 and series = $2 and period = $3`, [f.v, r.series, r.period])).rows[0];
      expect(Number(c.last_value), 'the counter matches the issued documents').toBe(seqs.length);
    }
    return rows;
  };

  it('parallel cash bookings, gateway captures, due collections and rolled back issuances never duplicate or skip a number', async () => {
    const startAt = slot(30);
    // Gateway bookings and orders are prepared first; their captures race with everything else below.
    const gwBookings = await Promise.all(Array.from({ length: 6 }, async (_, i) => {
      const r = await f.bookAt({ stationId: f.stationIds[i]!, startAt, method: 'razorpay' });
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      const o = await f.post('/payments/orders', { bookingId: r.json.booking.id }, f.admin, idem());
      expect(o.status, JSON.stringify(o.json)).toBe(201);
      return o.json;
    }));
    // Part-paid cash bookings whose dues are collected concurrently (several collections per booking race on the booking lock).
    const dueBookings = [];
    for (let i = 6; i < 9; i++) {
      const q = await f.quote({ stationId: f.stationIds[i]!, startAt });
      const b = await f.post('/bookings', { quoteId: q.json.quoteId, paymentMethod: 'cash', expectedQuoteTotal: q.json.total, amountPaidMinor: '0' }, f.admin, idem());
      expect(b.status, JSON.stringify(b.json)).toBe(201);
      dueBookings.push(b.json.booking);
    }
    const cashQuotes = await Promise.all(f.stationIds.slice(9).map((s) => f.quote({ stationId: s, startAt })));
    const core = h.app.get(PaymentsCoreService);
    const txs = h.app.get(TxService);
    const venue = { id: f.v, orgId: f.tenant.org.id, timezone: 'Asia/Kolkata', currency: 'INR' };
    const userId = (await pool.query(`select id from auth_user where email = $1`, [f.tenant.users[0]!.email])).rows[0].id as string;

    const work: Promise<{ status: number; json?: any } | 'rolled_back'>[] = [
      ...cashQuotes.map((q) => f.post('/bookings', { quoteId: q.json.quoteId, paymentMethod: 'cash', expectedQuoteTotal: q.json.total }, f.admin, idem())),
      ...gwBookings.map((o) => {
        const pay = gw.simulatePayment(o.providerOrderId);
        return f.post(`/payments/${o.id}/verify`, { providerOrderId: o.providerOrderId, providerPaymentId: pay.providerPaymentId, signature: pay.signature }, f.admin, idem());
      }),
      ...dueBookings.flatMap((b) => [1, 2, 3].map(() => f.post(`/bookings/${b.id}/payments/cash`, { amountMinor: '5000' }, f.admin, idem()))),
      // Issuances that take numbers and then roll back must release them.
      ...dueBookings.map((b) => txs.run(async (tx) => {
        await core.recordCash(tx, venue, userId, { bookingId: b.id }, 100);
        throw new Error('rollback on purpose');
      }).catch((e: Error) => { expect(e.message).toBe('rollback on purpose'); return 'rolled_back' as const; })),
    ];
    const out = await Promise.all(work);
    const http = out.filter((x): x is { status: number; json?: any } => x !== 'rolled_back');
    expect(http.filter((r) => r.status >= 500), 'no 5xx under concurrency').toHaveLength(0);
    expect(http.filter((r) => r.status === 201 || r.status === 200)).toHaveLength(http.length);
    expect(out.filter((x) => x === 'rolled_back')).toHaveLength(dueBookings.length);

    const rows = await gapFree();
    const count = (series: string) => rows.filter((r) => r.series === series).reduce((s, r) => s + Number(r.c), 0);
    expect(count('INV')).toBe(cashQuotes.length + gwBookings.length + dueBookings.length);
    expect(count('RCP')).toBe(cashQuotes.length + gwBookings.length + dueBookings.length * 3);
    for (const b of dueBookings) expect((await f.get(`/bookings/${b.id}/invoice`)).json.balance.due.amountMinor).toBe('0');
    console.log(`[concurrency] invoice numbering ${JSON.stringify(rows.map((r) => ({ series: r.series, period: r.period, issued: Number(r.c) })))}`);
  });
});
