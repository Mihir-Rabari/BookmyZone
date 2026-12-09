import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { ClockService } from '../../src/common/clock';
import { MockPaymentProvider, PAYMENT_PROVIDER } from '../../src/modules/payments/provider';
import { createFixture, idem, slot, type Fixture } from '../helpers/fixture';
import { startHarness, type TestHarness } from '../helpers/test-app';

const plus = (d: Date, min: number) => new Date(d.getTime() + min * 60_000);
/** The issued (immutable) part of an invoice: how it was paid is composed at read time, so it moves with payments and the clock. */
const issued = (d: any) => {
  const { payments: _p, paid: _paid, balanceDue: _b, paymentsAsOf: _a, printable, ...rest } = d;
  return { ...rest, printable: { ...printable, text: String(printable.text).split('\n\nPaid by')[0] } };
};

describe('invoices, receipts, credit notes and dues (real PostgreSQL, mock gateway)', () => {
  let h: TestHarness;
  let f: Fixture;
  let pool: Pool;
  let clock: ClockService;
  let gw: MockPaymentProvider;
  let hours = 10;
  const nextSlot = () => slot(hours++);

  beforeAll(async () => {
    h = await startHarness();
    f = await createFixture(h, 'inv', { stations: 4 });
    pool = new Pool({ connectionString: h.databaseUrl, max: 4 });
    clock = h.app.get(ClockService);
    gw = h.app.get(PAYMENT_PROVIDER) as MockPaymentProvider;
  });
  afterAll(async () => {
    clock.freeze(null);
    await pool?.end();
    await h?.close();
  });

  const q = async (text: string, params: unknown[] = []) => (await pool.query(text, params)).rows;
  const cashBooking = async (o: { stationId?: string; startAt?: Date; paid?: string; customerId?: string } = {}) => {
    const quote = await f.quote({ stationId: o.stationId ?? f.stationIds[0]!, startAt: o.startAt ?? nextSlot(), customerId: o.customerId });
    expect(quote.status, JSON.stringify(quote.json)).toBe(201);
    const r = await f.post('/bookings', { quoteId: quote.json.quoteId, paymentMethod: 'cash', expectedQuoteTotal: quote.json.total, ...(o.paid !== undefined ? { amountPaidMinor: o.paid } : {}) }, f.admin, idem());
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    return r.json.booking;
  };
  const gatewayBooking = async (stationId = f.stationIds[1]!) => {
    const r = await f.bookAt({ stationId, startAt: nextSlot(), method: 'razorpay' });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    const order = await f.post('/payments/orders', { bookingId: r.json.booking.id }, f.admin, idem());
    expect(order.status, JSON.stringify(order.json)).toBe(201);
    const pay = gw.simulatePayment(order.json.providerOrderId);
    const v = await f.post(`/payments/${order.json.id}/verify`, { providerOrderId: order.json.providerOrderId, providerPaymentId: pay.providerPaymentId, signature: pay.signature }, f.admin, idem());
    expect(v.status, JSON.stringify(v.json)).toBe(200);
    return { booking: r.json.booking, payment: v.json.payment };
  };
  /** Checks in at the start and completes at the end with the clock frozen; returns the completed booking. */
  const runSession = async (b: { id: string; version: number; current: { startAt: string } }) => {
    const t0 = new Date(b.current.startAt);
    clock.freeze(plus(t0, 1));
    const ci = await f.post(`/bookings/${b.id}/check-in`, { actualArrivalAt: plus(t0, 1).toISOString(), expectedVersion: b.version }, f.admin, idem());
    expect(ci.status, JSON.stringify(ci.json)).toBe(200);
    clock.freeze(plus(t0, 60));
    const done = await f.post(`/sessions/${ci.json.session.id}/complete`, { actualEndAt: plus(t0, 60).toISOString(), expectedVersion: ci.json.session.version }, f.admin, idem());
    expect(done.status, JSON.stringify(done.json)).toBe(200);
    clock.freeze(null);
    return done.json.booking;
  };
  /** Every series of a venue is a contiguous 1..n run with unique numbers. */
  const assertGapFree = async (venueId: string) => {
    const rows = await q(`select series, period, array_agg(seq order by seq) as seqs, count(distinct number)::int as n from invoices where venue_id = $1 group by series, period`, [venueId]);
    for (const r of rows) {
      const seqs = (r.seqs as number[]).map(Number);
      expect(seqs, `${r.series} ${r.period}`).toEqual(seqs.map((_, i) => i + 1));
      expect(r.n).toBe(seqs.length);
      const [c] = await q(`select last_value from document_sequences where venue_id = $1 and series = $2 and period = $3`, [venueId, r.series, r.period]);
      expect(Number(c.last_value)).toBe(seqs.length);
    }
  };

  it('[A-13][A-23] a cash booking issues one invoice and one receipt with gap-free numbers, lines from the quote and printable text', async () => {
    const b = await cashBooking();
    const r = await f.get(`/bookings/${b.id}/invoice`);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const year = String(new Date().getUTCFullYear());
    expect(r.json.invoice).toMatchObject({ kind: 'invoice', bookingId: b.id, customerId: f.customerId, amount: { amountMinor: b.total.amountMinor, currency: 'INR' }, taxInclusive: true, tax: null, reference: b.reference });
    expect(r.json.invoice.number).toMatch(new RegExp(`^INV-(${year}|${Number(year) + 1}|${Number(year) - 1})-\\d{6}$`));
    expect(r.json.invoice.lines.reduce((s: number, l: any) => s + Number(l.amount.amountMinor), 0)).toBe(Number(b.total.amountMinor));
    expect(r.json.invoice.printable.contentType).toBe('text/plain');
    expect(r.json.invoice.printable.text).toContain(r.json.invoice.number);
    expect(r.json.receipts).toHaveLength(1);
    expect(r.json.receipts[0]).toMatchObject({ kind: 'receipt', amount: { amountMinor: b.total.amountMinor }, relatedInvoiceNumber: r.json.invoice.number });
    expect(r.json.receipts[0].number).toMatch(/^RCP-/);
    expect(r.json.creditNotes).toEqual([]);
    expect(r.json.balance).toMatchObject({ billed: { amountMinor: b.total.amountMinor }, paid: { amountMinor: b.total.amountMinor }, due: { amountMinor: '0' } });
    const pay = (await q(`select id from payments where booking_id = $1`, [b.id]))[0];
    const rc = await f.get(`/payments/${pay.id}/receipt`);
    expect(rc.status).toBe(200);
    expect(rc.json.id).toBe(r.json.receipts[0].id);
    const one = await f.get(`/invoices/${r.json.invoice.id}`);
    expect(issued(one.json)).toEqual(issued(r.json.invoice));
    const audit = await q(`select action from audit_events where entity_type = 'invoice' and entity_id in ($1, $2)`, [r.json.invoice.id, r.json.receipts[0].id]);
    expect(audit.map((a) => a.action).sort()).toEqual(['invoice.issued', 'receipt.issued']);
    await assertGapFree(f.v);
  });

  it('issued documents and their counters are immutable in the database', async () => {
    const [doc] = await q(`select id from invoices where venue_id = $1 limit 1`, [f.v]);
    await expect(pool.query(`update invoices set amount_minor = 1 where id = $1`, [doc.id])).rejects.toThrow(/append-only/);
    await expect(pool.query(`delete from invoices where id = $1`, [doc.id])).rejects.toThrow(/append-only/);
    await expect(pool.query(`update invoice_lines set description = 'x' where invoice_id = $1`, [doc.id])).rejects.toThrow(/append-only/);
    await expect(pool.query(`update document_sequences set last_value = last_value + 2 where venue_id = $1`, [f.v])).rejects.toThrow(/advance by one/);
    await expect(pool.query(`update document_sequences set last_value = last_value - 1 where venue_id = $1`, [f.v])).rejects.toThrow(/advance by one/);
    await expect(pool.query(`delete from document_sequences where venue_id = $1`, [f.v])).rejects.toThrow(/never deleted/);
    // A gateway booking that was never paid has no invoice and no number consumed.
    const r = await f.bookAt({ stationId: f.stationIds[2]!, startAt: nextSlot(), method: 'razorpay' });
    const bundle = await f.get(`/bookings/${r.json.booking.id}/invoice`);
    expect(bundle.json).toMatchObject({ invoice: null, receipts: [], creditNotes: [] });
    await assertGapFree(f.v);
  });

  it('[A-13][A-23] gateway capture issues the invoice and receipt; a gateway refund becomes a credit note when processed', async () => {
    const { booking, payment } = await gatewayBooking();
    const r = await f.get(`/bookings/${booking.id}/invoice`);
    expect(r.json.invoice).not.toBeNull();
    expect(r.json.receipts).toHaveLength(1);
    expect(r.json.receipts[0]).toMatchObject({ paymentId: payment.id });
    const ref = await f.post(`/payments/${payment.id}/refunds`, { amountMinor: '4000', reason: 'goodwill', expectedVersion: payment.version }, f.admin, idem());
    expect(ref.status, JSON.stringify(ref.json)).toBe(201);
    expect(ref.json.state).toBe('processed');
    const after = await f.get(`/bookings/${booking.id}/invoice`);
    expect(after.json.creditNotes).toHaveLength(1);
    expect(after.json.creditNotes[0]).toMatchObject({ kind: 'credit_note', refundId: ref.json.id, correctsInvoiceId: r.json.invoice.id, amount: { amountMinor: '4000' }, reason: 'goodwill', relatedInvoiceNumber: r.json.invoice.number });
    expect(after.json.creditNotes[0].number).toMatch(/^CN-/);
    expect(after.json.balance).toMatchObject({ credited: { amountMinor: '4000' }, due: { amountMinor: '0' } });
    // The original invoice is unchanged.
    expect(issued((await f.get(`/invoices/${r.json.invoice.id}`)).json)).toEqual(issued(r.json.invoice));
    await assertGapFree(f.v);
  });

  it('a failed gateway refund issues no credit note; the retry that succeeds issues exactly one', async () => {
    const { booking, payment } = await gatewayBooking(f.stationIds[2]!);
    const key = idem();
    gw.failRefunds = true;
    const down = await f.post(`/payments/${payment.id}/refunds`, { amountMinor: '1000', reason: 'x', expectedVersion: payment.version }, f.admin, key);
    gw.failRefunds = false;
    expect(down.json.state).toBe('requested');
    expect((await f.get(`/bookings/${booking.id}/invoice`)).json.creditNotes).toHaveLength(0);
    const retry = await f.post(`/payments/${payment.id}/refunds`, { amountMinor: '1000', reason: 'x', expectedVersion: payment.version }, f.admin, key);
    expect(retry.json.state).toBe('processed');
    expect((await f.get(`/bookings/${booking.id}/invoice`)).json.creditNotes).toHaveLength(1);
    await assertGapFree(f.v);
  });

  it('cancellation with a cash refund issues a credit note for the refunded part only', async () => {
    const b = await cashBooking({ stationId: f.stationIds[3]! });
    const prev = await f.post(`/bookings/${b.id}/cancel-preview`, { reason: 'plans' });
    expect(prev.status, JSON.stringify(prev.json)).toBe(200);
    const fresh = (await f.get(`/bookings/${b.id}`)).json;
    const c = await f.post(`/bookings/${b.id}/cancel`, { expectedVersion: fresh.version, previewId: prev.json.previewId, reason: 'plans' }, f.admin, idem());
    expect(c.status, JSON.stringify(c.json)).toBe(200);
    const docs = (await f.get(`/bookings/${b.id}/invoice`)).json;
    expect(docs.creditNotes.length).toBeGreaterThan(0);
    const refunded = Number(prev.json.refund.amountMinor);
    expect(docs.creditNotes.reduce((s: number, d: any) => s + Number(d.amount.amountMinor), 0)).toBe(refunded);
    expect(docs.balance.due.amountMinor).toBe('0');
  });

  it('[A-13][A-23] part-paid cash bookings become dues after the session; collecting in cash clears the due, resolves attention and issues a receipt', async () => {
    const cust = await f.createCustomer('Dev');
    const b = await cashBooking({ stationId: f.stationIds[0]!, startAt: nextSlot(), paid: '5000', customerId: cust });
    const total = Number(b.total.amountMinor);
    expect((await f.get(`/bookings/${b.id}/invoice`)).json.balance.due.amountMinor).toBe(String(total - 5000));
    // Not yet a due in lists: the session has not run (U-9 definition).
    expect((await f.get(`/customers/${cust}/dues`)).json.items).toEqual([]);
    const q2 = await f.quote({ stationId: f.stationIds[1]!, startAt: nextSlot(), customerId: cust });
    const tooMuch = await f.post('/bookings', { quoteId: q2.json.quoteId, paymentMethod: 'cash', expectedQuoteTotal: q2.json.total, amountPaidMinor: String(Number(q2.json.total.amountMinor) + 1) }, f.admin, idem());
    expect(tooMuch.status).toBe(400);
    const notCash = await f.post('/bookings', { quoteId: q2.json.quoteId, paymentMethod: 'razorpay', expectedQuoteTotal: q2.json.total, amountPaidMinor: '1' }, f.admin, idem());
    expect(notCash.status).toBe(400);

    await runSession(b);
    const dues = await f.get(`/customers/${cust}/dues`);
    expect(dues.status, JSON.stringify(dues.json)).toBe(200);
    expect(dues.json).toMatchObject({ customerId: cust, count: 1, totalDue: { amountMinor: String(total - 5000) } });
    expect(dues.json.items[0]).toMatchObject({ bookingId: b.id, state: 'completed', paid: { amountMinor: '5000' }, due: { amountMinor: String(total - 5000) } });
    const venueDues = await f.get('/dues');
    expect(venueDues.json.items.map((x: any) => x.bookingId)).toContain(b.id);
    const att = await q(`select state from attention_cases where booking_id = $1 and kind = 'outstanding_dues'`, [b.id]);
    expect(att.map((a) => a.state)).toEqual(['open']);

    const over = await f.post(`/bookings/${b.id}/payments/cash`, { amountMinor: String(total) }, f.admin, idem());
    expect(over.status).toBe(400);
    expect(over.json.details).toMatchObject({ dueMinor: String(total - 5000) });
    const part = await f.post(`/bookings/${b.id}/payments/cash`, { amountMinor: '1000' }, f.admin, idem());
    expect(part.status, JSON.stringify(part.json)).toBe(201);
    expect(part.json).toMatchObject({ payment: { method: 'cash', amount: { amountMinor: '1000' } }, balance: { due: { amountMinor: String(total - 6000) } } });
    expect(part.json.receiptNumber).toMatch(/^RCP-/);
    const key = idem();
    const rest = await f.post(`/bookings/${b.id}/payments/cash`, {}, f.admin, key);
    expect(rest.status).toBe(201);
    expect(rest.json.balance.due.amountMinor).toBe('0');
    const replay = await f.post(`/bookings/${b.id}/payments/cash`, {}, f.admin, key);
    expect(replay.json.payment.id).toBe(rest.json.payment.id);
    expect((await f.post(`/bookings/${b.id}/payments/cash`, {}, f.admin, idem())).json.code).toBe('PAYMENT_STATE_CONFLICT');
    expect((await f.get(`/customers/${cust}/dues`)).json).toMatchObject({ count: 0, items: [], totalDue: { amountMinor: '0' } });
    expect((await q(`select state from attention_cases where booking_id = $1 and kind = 'outstanding_dues'`, [b.id])).map((a) => a.state)).toEqual(['resolved']);
    const docs = (await f.get(`/bookings/${b.id}/invoice`)).json;
    expect(docs.receipts).toHaveLength(3);
    expect(docs.invoice.amount.amountMinor).toBe(String(total));
    await assertGapFree(f.v);
  });

  it('a due can be collected by UPI as well as cash; a reused UTR is rejected; the case clears and no customer code is involved', async () => {
    const cust = await f.createCustomer('Uma');
    const b = await cashBooking({ stationId: f.stationIds[2] ?? f.stationIds[0]!, startAt: nextSlot(), paid: '0', customerId: cust });
    const total = Number(b.total.amountMinor);
    await runSession(b);
    const half = Math.floor(total / 2);
    const upi = await f.post(`/bookings/${b.id}/payments/cash`, { method: 'upi', utr: 'UTR123456789', amountMinor: String(half) }, f.admin, idem());
    expect(upi.status, JSON.stringify(upi.json)).toBe(201);
    expect(upi.json.payment).toMatchObject({ method: 'upi', amount: { amountMinor: String(half) } });
    const reuse = await f.post(`/bookings/${b.id}/payments/cash`, { method: 'upi', utr: 'utr123456789' }, f.admin, idem());
    expect(reuse.status).toBe(409);
    expect(reuse.json.code).toBe('DUPLICATE_UTR');
    const rest = await f.post(`/bookings/${b.id}/payments/cash`, { method: 'cash' }, f.admin, idem());
    expect(rest.json.balance.due.amountMinor).toBe('0');
    expect((await q(`select state from attention_cases where booking_id = $1 and kind = 'outstanding_dues'`, [b.id])).map((a) => a.state)).toEqual(['resolved']);
  });

  it('a due can be collected through the gateway; the order is priced at the balance', async () => {
    const cust = await f.createCustomer('Gia');
    const b = await cashBooking({ stationId: f.stationIds[1]!, paid: '0', customerId: cust });
    const total = Number(b.total.amountMinor);
    const order = await f.post('/payments/orders', { bookingId: b.id }, f.admin, idem());
    expect(order.status, JSON.stringify(order.json)).toBe(201);
    expect(order.json.amount.amountMinor).toBe(String(total));
    const pay = gw.simulatePayment(order.json.providerOrderId);
    const v = await f.post(`/payments/${order.json.id}/verify`, { providerOrderId: order.json.providerOrderId, providerPaymentId: pay.providerPaymentId, signature: pay.signature }, f.admin, idem());
    expect(v.status, JSON.stringify(v.json)).toBe(200);
    expect((await f.get(`/bookings/${b.id}`)).json.state).toBe('confirmed');
    const docs = (await f.get(`/bookings/${b.id}/invoice`)).json;
    expect(docs.balance.due.amountMinor).toBe('0');
    expect(docs.receipts).toHaveLength(1);
    expect((await f.post('/payments/orders', { bookingId: b.id }, f.admin, idem())).json.code).toBe('PAYMENT_STATE_CONFLICT');
  });

  it('customers carry id, total spend net of refunds and booking count', async () => {
    const cust = await f.createCustomer('Ravi');
    const b1 = await cashBooking({ stationId: f.stationIds[2]!, customerId: cust });
    const b2 = await cashBooking({ stationId: f.stationIds[3]!, customerId: cust });
    const pay = (await q(`select id, version from payments where booking_id = $1`, [b2.id]))[0];
    const ref = await f.post(`/payments/${pay.id}/refunds`, { amountMinor: '2500', reason: 'partial', expectedVersion: Number(pay.version) }, f.admin, idem());
    expect(ref.status, JSON.stringify(ref.json)).toBe(201);
    const expected = Number(b1.total.amountMinor) + Number(b2.total.amountMinor) - 2500;
    const c = await f.get(`/customers/${cust}`);
    expect(c.status).toBe(200);
    expect(c.json).toMatchObject({ id: cust, totalSpend: { amountMinor: String(expected), currency: 'INR' }, bookingCount: 2 });
    const list = await f.get(`/customers?q=Ravi`);
    expect(list.json.items.find((x: any) => x.id === cust)).toMatchObject({ totalSpend: { amountMinor: String(expected) }, bookingCount: 2 });
    // A gateway booking still waiting for payment does not count.
    await f.bookAt({ stationId: f.stationIds[0]!, startAt: nextSlot(), method: 'razorpay', customerId: cust });
    expect((await f.get(`/customers/${cust}`)).json.bookingCount).toBe(2);
  });

  it('lists documents with filters and cursor pagination, newest first, venue scoped', async () => {
    const all: string[] = [];
    let cursor: string | null = null;
    do {
      const page: any = await f.get(`/invoices?limit=2${cursor ? `&cursor=${cursor}` : ''}`);
      expect(page.status).toBe(200);
      expect(page.json.items.length).toBeLessThanOrEqual(2);
      all.push(...page.json.items.map((x: any) => x.id));
      cursor = page.json.nextCursor;
    } while (cursor);
    const [{ n }] = await q(`select count(*)::int n from invoices where venue_id = $1`, [f.v]);
    expect(all).toHaveLength(n);
    expect(new Set(all).size).toBe(n);
    const cns = await f.get('/invoices?kind=credit_note');
    expect(cns.json.items.length).toBeGreaterThan(0);
    expect(cns.json.items.every((x: any) => x.kind === 'credit_note')).toBe(true);
    const one = cns.json.items[0];
    expect((await f.get(`/invoices?number=${one.number}`)).json.items.map((x: any) => x.id)).toEqual([one.id]);
    expect((await f.get(`/invoices?customerId=${f.customerId}`)).json.items.every((x: any) => x.customerId === f.customerId)).toBe(true);
    expect((await f.get('/invoices?kind=bogus')).status).toBe(400);
    expect((await f.get('/invoices?from=2030-01-05&to=2030-01-01')).status).toBe(400);
    expect((await f.get('/invoices?from=2000-01-01&to=2000-01-02')).json.items).toEqual([]);
    const foreign = await f.admin.get(`/api/v1/admin/venues/${f.tenant.venue2.id}/invoices/${one.id}`);
    expect(foreign.status).toBe(404);
  });

  it('a venue admin can read documents, dues and invoice settings (no staff role, U-12)', async () => {
    expect((await f.get('/invoices', f.venueAdmin)).status).toBe(200);
    expect((await f.get('/dues', f.venueAdmin)).status).toBe(200);
    expect((await f.get('/invoice-settings', f.venueAdmin)).status).toBe(200);
  });

  it('tax settings apply to documents issued afterwards only', async () => {
    const before = await cashBooking({ stationId: f.stationIds[1]! });
    const s = await f.get('/invoice-settings');
    expect(s.json).toMatchObject({ taxRateBps: null, taxRegistrationNumber: null, yearStartMonth: 1 });
    expect((await f.patch('/invoice-settings', { expectedVersion: s.json.version, taxRegistrationNumber: '27ABCDE1234F1Z5' })).json.fieldErrors[0].code).toBe('requires_tax_rate');
    expect((await f.patch('/invoice-settings', { expectedVersion: s.json.version, taxRegistrationNumber: 'GST1' })).json.code).toBe('INVALID_INPUT');
    const u = await f.patch('/invoice-settings', { expectedVersion: s.json.version, taxRateBps: 1800, taxRegistrationNumber: '27ABCDE1234F1Z5' });
    expect(u.status, JSON.stringify(u.json)).toBe(200);
    expect(u.json).toMatchObject({ taxRateBps: 1800, taxRegistrationNumber: '27ABCDE1234F1Z5', version: s.json.version + 1 });
    expect((await f.patch('/invoice-settings', { expectedVersion: s.json.version, taxRateBps: 500 })).status).toBe(409);
    const after = await cashBooking({ stationId: f.stationIds[2]! });
    const inv = (await f.get(`/bookings/${after.id}/invoice`)).json.invoice;
    const total = Number(after.total.amountMinor);
    expect(inv.tax).toMatchObject({ rateBps: 1800, registrationNumber: '27ABCDE1234F1Z5' });
    expect(Number(inv.tax.tax.amountMinor) + Number(inv.tax.net.amountMinor)).toBe(total);
    expect(inv.printable.text).toContain('Includes tax at 18.00%');
    expect((await f.get(`/bookings/${before.id}/invoice`)).json.invoice.tax).toBeNull();
    const audit = await q(`select 1 from audit_events where action = 'venue.invoice_settings_updated' and venue_id = $1`, [f.v]);
    expect(audit.length).toBe(1);
    await f.patch('/invoice-settings', { expectedVersion: u.json.version, taxRateBps: null });
  });

  it('[U-8] GST configuration: GSTIN, place of supply, HSN/SAC and the configured rate are validated, printed on invoices, receipts and credit notes, frozen at issue time, and exclusive pricing is refused', async () => {
    const s0 = await f.get('/invoice-settings');
    expect(s0.json).toMatchObject({ taxRateBps: null, taxInclusive: true, taxPlaceOfSupply: null, taxHsnSac: null, taxHsnSacMembership: null });
    const patch = (body: Record<string, unknown>, version: number) => f.patch('/invoice-settings', { expectedVersion: version, ...body });
    for (const bad of [{ taxRegistrationNumber: '27ABCDE1234F1Z' }, { taxRegistrationNumber: '00ABCDE1234F1Z5' }, { taxPlaceOfSupply: '7' }, { taxPlaceOfSupply: '99X' }, { taxHsnSac: '12' }, { taxHsnSac: 'ABCD' }, { taxHsnSacMembership: '123456789' }]) {
      const r = await patch({ taxRateBps: 500, ...bad }, s0.json.version);
      expect(r.status, JSON.stringify(bad)).toBe(400);
    }
    // each field needs a rate first
    for (const field of ['taxPlaceOfSupply', 'taxHsnSac'] as const) {
      const r = await patch({ [field]: field === 'taxHsnSac' ? '997212' : '27' }, s0.json.version);
      expect(r.json.fieldErrors[0], field).toMatchObject({ path: field, code: 'requires_tax_rate' });
    }
    const ex = await patch({ taxInclusive: false, taxRateBps: 500 }, s0.json.version);
    expect(ex.status).toBe(400);
    expect(ex.json.fieldErrors[0]).toMatchObject({ path: 'taxInclusive', code: 'exclusive_unsupported' });
    expect((await f.get('/invoice-settings')).json.taxRateBps).toBeNull(); // nothing was half applied
    expect(s0.json.taxWarnings).toEqual([]);
    const rateOnly = await patch({ taxRateBps: 500 }, s0.json.version);
    expect(rateOnly.status, JSON.stringify(rateOnly.json)).toBe(200);
    expect(rateOnly.json.taxWarnings).toHaveLength(3);
    expect(rateOnly.json.taxWarnings.join(' ')).toMatch(/taxRegistrationNumber.*taxPlaceOfSupply.*taxHsnSac/);
    s0.json.version = rateOnly.json.version;

    // The rate is whatever the venue configures; 500 bps is a test value, not a statement about any real GST slab.
    const u = await patch({ taxRateBps: 500, taxRegistrationNumber: '27abcde1234f1z5', taxPlaceOfSupply: '27', taxHsnSac: '997212', taxHsnSacMembership: '999699' }, s0.json.version);
    expect(u.status, JSON.stringify(u.json)).toBe(200);
    expect(u.json.taxWarnings).toEqual([]);
    expect(u.json).toMatchObject({ taxRateBps: 500, taxRegistrationNumber: '27ABCDE1234F1Z5', taxInclusive: true, taxPlaceOfSupply: '27', taxHsnSac: '997212', taxHsnSacMembership: '999699' });

    const b = await cashBooking({ stationId: f.stationIds[0]!, startAt: nextSlot() });
    const docs = (await f.get(`/bookings/${b.id}/invoice`)).json;
    for (const d of [docs.invoice, docs.receipts[0]]) {
      expect(d.tax).toMatchObject({ rateBps: 500, gstin: '27ABCDE1234F1Z5', placeOfSupply: '27' });
      expect(d.lines.every((l: any) => l.hsnSac === '997212' && l.taxRateBps === 500)).toBe(true);
      expect(d.printable.text).toContain('GSTIN: 27ABCDE1234F1Z5');
      expect(d.printable.text).toContain('Place of supply: 27');
      expect(d.printable.text).toContain('[HSN/SAC 997212]');
      expect(Number(d.tax.tax.amountMinor) + Number(d.tax.net.amountMinor)).toBe(Number(d.total.amountMinor));
    }
    // credit note carries the configuration too
    const [pay] = await q(`select id, version from payments where booking_id = $1`, [b.id]);
    const ref = await f.post(`/payments/${pay.id}/refunds`, { amountMinor: '2000', reason: 'tax check', expectedVersion: Number(pay.version) }, f.admin, idem());
    expect(ref.status, JSON.stringify(ref.json)).toBe(201);
    const cn = (await f.get(`/bookings/${b.id}/invoice`)).json.creditNotes[0];
    expect(cn.tax).toMatchObject({ rateBps: 500, gstin: '27ABCDE1234F1Z5', placeOfSupply: '27' });
    expect(cn.printable.text).toContain('CREDIT NOTE');
    expect(cn.printable.text).toContain('[HSN/SAC 997212]');
    expect(Number(cn.tax.tax.amountMinor) + Number(cn.tax.net.amountMinor)).toBe(2000);

    // changing the configuration never rewrites an issued document
    const u2 = await patch({ taxRateBps: 1200, taxHsnSac: '998000', taxPlaceOfSupply: '29' }, u.json.version);
    expect(u2.status, JSON.stringify(u2.json)).toBe(200);
    const again = (await f.get(`/bookings/${b.id}/invoice`)).json;
    expect(issued(again.invoice)).toEqual(issued(docs.invoice));
    const later = (await f.get(`/bookings/${(await cashBooking({ stationId: f.stationIds[1]!, startAt: nextSlot() })).id}/invoice`)).json.invoice;
    expect(later.tax).toMatchObject({ rateBps: 1200, placeOfSupply: '29' });
    expect(later.lines[0].hsnSac).toBe('998000');

    // clearing the rate clears the dependent fields
    const cleared = await patch({ taxRateBps: null }, u2.json.version);
    expect(cleared.json).toMatchObject({ taxRateBps: null, taxRegistrationNumber: null, taxPlaceOfSupply: null, taxHsnSac: null, taxHsnSacMembership: null });
  });

  it('[U-9] part-payment of a customer\'s dues: oldest first, one receipt per booking, partially paid status, bounded and idempotent', async () => {
    const cust = await f.createCustomer('Part Payer');
    const b1 = await cashBooking({ stationId: f.stationIds[0]!, startAt: nextSlot(), paid: '2000', customerId: cust });
    const t1 = Number(b1.total.amountMinor);
    await runSession(b1);
    const b2 = await cashBooking({ stationId: f.stationIds[1]!, startAt: nextSlot(), paid: '0', customerId: cust });
    const t2 = Number(b2.total.amountMinor);
    await runSession(b2);
    const dues = await f.get(`/customers/${cust}/dues`);
    expect(dues.json).toMatchObject({ count: 2, totalDue: { amountMinor: String(t1 - 2000 + t2) } });
    const byId = Object.fromEntries(dues.json.items.map((i: any) => [i.bookingId, i]));
    expect(byId[b1.id].paymentStatus).toBe('partially_paid');
    expect(byId[b2.id].paymentStatus).toBe('unpaid');

    const url = `/customers/${cust}/dues/collect`;
    const over = await f.post(url, { amountMinor: String(t1 - 2000 + t2 + 1) }, f.admin, idem());
    expect(over.status).toBe(400);
    expect(over.json.details).toMatchObject({ dueMinor: String(t1 - 2000 + t2) });
    expect((await f.post(url, { amountMinor: '0' }, f.admin, idem())).status).toBe(400);
    expect((await f.post(url, {}, f.admin, idem())).status).toBe(400);
    expect((await f.post(`/customers/00000000-0000-4000-8000-000000000009/dues/collect`, { amountMinor: '1' }, f.admin, idem())).status).toBe(404);

    // pays the older booking in full and part of the newer one
    const amount = (t1 - 2000) + 1500;
    const key = idem();
    const r = await f.post(url, { amountMinor: String(amount) }, f.admin, key);
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    expect(r.json.collected.amountMinor).toBe(String(amount));
    expect(r.json.remainingDue.amountMinor).toBe(String(t2 - 1500));
    expect(r.json.allocations.map((a: any) => [a.bookingId, a.amount.amountMinor, a.dueAfter.amountMinor])).toEqual([[b1.id, String(t1 - 2000), '0'], [b2.id, '1500', String(t2 - 1500)]]);
    expect(r.json.allocations.every((a: any) => /^RCP-/.test(a.receiptNumber))).toBe(true);
    expect((await f.post(url, { amountMinor: String(amount) }, f.admin, key)).json.allocations[0].paymentId).toBe(r.json.allocations[0].paymentId); // replay, no second payment
    const after = await f.get(`/customers/${cust}/dues`);
    expect(after.json).toMatchObject({ count: 1, totalDue: { amountMinor: String(t2 - 1500) } });
    expect(after.json.items[0]).toMatchObject({ bookingId: b2.id, paymentStatus: 'partially_paid', paid: { amountMinor: '1500' } });
    expect((await q(`select state from attention_cases where booking_id = $1 and kind = 'outstanding_dues'`, [b1.id])).map((a) => a.state)).toEqual(['resolved']);
    expect((await q(`select state from attention_cases where booking_id = $1 and kind = 'outstanding_dues'`, [b2.id])).map((a) => a.state)).toEqual(['open']);
    // the rest in one go
    const rest = await f.post(url, { amountMinor: String(t2 - 1500) }, f.admin, idem());
    expect(rest.json.remainingDue.amountMinor).toBe('0');
    expect((await f.post(url, { amountMinor: '1' }, f.admin, idem())).json.code).toBe('PAYMENT_STATE_CONFLICT');
    await assertGapFree(f.v);
  });

  it('[R2-review] a gateway payment for a due that was settled in cash meanwhile is recorded and flagged for refund', async () => {
    const b = await cashBooking({ stationId: f.stationIds[3]!, startAt: nextSlot(), paid: '5000' });
    const total = Number(b.total.amountMinor);
    const order = await f.post('/payments/orders', { bookingId: b.id }, f.admin, idem());
    expect(order.status, JSON.stringify(order.json)).toBe(201);
    const cash = await f.post(`/bookings/${b.id}/payments/cash`, {}, f.admin, idem());
    expect(cash.status, JSON.stringify(cash.json)).toBe(201);
    expect(cash.json.balance.due.amountMinor).toBe('0');
    const pay = gw.simulatePayment(order.json.providerOrderId);
    const v = await f.post(`/payments/${order.json.id}/verify`, { providerOrderId: order.json.providerOrderId, providerPaymentId: pay.providerPaymentId, signature: pay.signature }, f.admin, idem());
    expect(v.status, JSON.stringify(v.json)).toBe(200);
    const att = await q(`select state, reason from attention_cases where booking_id = $1 and dedupe_key like 'payment_overcollected:%'`, [b.id]);
    expect(att).toHaveLength(1);
    expect(att[0].state).toBe('open');
    expect((await q(`select sum(amount_minor)::int s from payments where booking_id = $1 and state = 'captured'`, [b.id]))[0].s).toBe(total + pay.amountMinor);
  });

  it('[R2-review] cursors with a well-formed shape but a non-UUID id are rejected as 400', async () => {
    const bad = Buffer.from(JSON.stringify({ t: '2026-01-01T00:00:00Z', id: 'x' })).toString('base64url');
    for (const path of ['/invoices', '/dues', '/report-runs', '/payments', '/refunds']) {
      const r = await f.get(`${path}?cursor=${bad}`);
      expect(r.status, `${path} ${JSON.stringify(r.json)}`).toBe(400);
      expect(r.json.fieldErrors[0]).toMatchObject({ path: 'cursor' });
    }
  });

  it('[R2-review] the business year start cannot change once documents exist, but an unchanged value is accepted', async () => {
    const s = await f.get('/invoice-settings');
    const same = await f.patch('/invoice-settings', { expectedVersion: s.json.version, yearStartMonth: s.json.yearStartMonth });
    expect(same.status, JSON.stringify(same.json)).toBe(200);
    const changed = await f.patch('/invoice-settings', { expectedVersion: same.json.version, yearStartMonth: s.json.yearStartMonth === 4 ? 5 : 4 });
    expect(changed.status).toBe(400);
    expect(changed.json.fieldErrors[0]).toMatchObject({ path: 'yearStartMonth', code: 'documents_issued' });
  });
});
