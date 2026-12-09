import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ClockService } from '../../src/common/clock';
import { createFixture, idem, slot, type Fixture } from '../helpers/fixture';
import { startHarness, type TestHarness } from '../helpers/test-app';

const plus = (d: Date, min: number) => new Date(d.getTime() + min * 60_000);

describe('payment status and the invoice show what the money says, not the booking state', () => {
  let h: TestHarness;
  let f: Fixture;
  let clock: ClockService;
  let hours = 10;
  const nextSlot = () => slot(hours++);

  beforeAll(async () => {
    h = await startHarness({ RAZORPAY_ENABLED: 'false' });
    f = await createFixture(h, 'paytruth', { stations: 4 });
    clock = h.app.get(ClockService);
  });
  afterAll(async () => {
    clock.freeze(null);
    await h?.close();
  });

  /** A desk (cash) booking with `paid` collected at booking time. */
  const cashBooking = async (paid: string | undefined, startAt = nextSlot(), stationIdx = 0) => {
    const quote = await f.quote({ stationId: f.stationIds[stationIdx]!, startAt, customerId: await f.createCustomer('Paytruth') });
    expect(quote.status, JSON.stringify(quote.json)).toBe(201);
    const r = await f.post('/bookings', { quoteId: quote.json.quoteId, paymentMethod: 'cash', expectedQuoteTotal: quote.json.total, ...(paid === undefined ? {} : { amountPaidMinor: paid }) }, f.admin, idem());
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    return r.json.booking as any;
  };
  const detail = async (id: string) => (await f.get(`/bookings/${id}`)).json;

  it('a cash booking with nothing collected is confirmed (slot secured) but unpaid; part payment and full payment follow the money', async () => {
    const b = await cashBooking('0');
    const total = Number(b.total.amountMinor);
    expect(total).toBeGreaterThan(1);
    expect(b.state).toBe('confirmed');
    expect(b.payment).toMatchObject({ status: 'unpaid', confirmed: false });
    expect((await detail(b.id)).payment).toMatchObject({ status: 'unpaid', confirmed: false });
    const listed = (await f.get('/bookings?state=confirmed&limit=100')).json.items.find((x: any) => x.id === b.id);
    expect(listed.payment).toMatchObject({ status: 'unpaid', confirmed: false });

    const half = Math.floor(total / 2);
    const cash = await f.post(`/bookings/${b.id}/payments/cash`, { amountMinor: String(half) }, f.admin, idem());
    expect(cash.status, JSON.stringify(cash.json)).toBe(201);
    expect((await detail(b.id)).payment).toMatchObject({ status: 'part_paid', confirmed: false });

    const upi = await f.post(`/bookings/${b.id}/payments/cash`, { method: 'upi', utr: 'UTRTRUTH0001' }, f.admin, idem());
    expect(upi.status, JSON.stringify(upi.json)).toBe(201);
    expect((await detail(b.id)).payment).toMatchObject({ status: 'paid', confirmed: true });
    const listed2 = (await f.get('/bookings?state=confirmed&limit=100')).json.items.find((x: any) => x.id === b.id);
    expect(listed2.payment.status).toBe('paid');

    // the invoice shows how it was paid: two rows, correct paid/balance and the printable 'Paid by' block
    const bundle = (await f.get(`/bookings/${b.id}/invoice`)).json;
    const inv = bundle.invoice;
    expect(inv.payments.map((p: any) => [p.method, p.state, p.amount.amountMinor])).toEqual([['cash', 'captured', String(half)], ['upi', 'captured', String(total - half)]]);
    expect(inv.payments[1].utr).toBe('UTRTRUTH0001');
    expect(inv.payments[0].receiptNumber).toBeTruthy();
    expect(inv.paid.amountMinor).toBe(String(total));
    expect(inv.balanceDue.amountMinor).toBe('0');
    expect(inv.paymentsAsOf).toBeTruthy();
    expect(inv.printable.text).toContain('Paid by');
    expect(inv.printable.text).toMatch(/Cash INR \d+\.\d\d\nUPI INR \d+\.\d\d \(UTR UTRTRUTH0001\)/);
    expect(inv.printable.text).toMatch(/Balance due INR 0\.00, as of /);
    // by id gives the same composed view; receipts stay payment-only
    const byId = (await f.get(`/invoices/${inv.id}`)).json;
    expect(byId.payments).toHaveLength(2);
    const strip = (t: string) => t.replace(/, as of .*/, '');
    expect(strip(byId.printable.text)).toBe(strip(inv.printable.text));
    expect(bundle.receipts[0].payments).toBeNull();
    expect(bundle.receipts[0].printable.text).not.toContain('Paid by');

    // a voided payment is listed with its reason but is not part of the paid total and not in the printed text
    const voided = await f.post(`/payments/${upi.json.payment.id}/void`, { reason: 'Transfer never arrived' }, f.admin, idem());
    expect(voided.status, JSON.stringify(voided.json)).toBe(200);
    const after = (await f.get(`/invoices/${inv.id}`)).json;
    expect(after.payments.map((p: any) => p.state)).toEqual(['captured', 'voided']);
    expect(after.payments[1].voidReason).toBe('Transfer never arrived');
    expect(after.paid.amountMinor).toBe(String(half));
    expect(after.balanceDue.amountMinor).toBe(String(total - half));
    expect(after.printable.text).not.toContain('UPI INR');
    expect(after.printable.text).not.toContain('UTRTRUTH0001');
    expect(after.printable.text).toContain(`Balance due INR ${Math.floor((total - half) / 100)}.${String((total - half) % 100).padStart(2, '0')}`);
    expect((await detail(b.id)).payment.status).toBe('part_paid');
    // the stored snapshot itself never changed
    expect(after.lines).toEqual(inv.lines);
    expect(after.total).toEqual(inv.total);
  });

  it('a customer UPI booking waiting for staff is awaiting_confirmation, not confirmed or paid', async () => {
    const r = await f.bookAt({ stationId: f.stationIds[1]!, startAt: nextSlot(), method: 'upi' });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    expect(r.json.booking.state).toBe('pending_payment');
    expect(r.json.booking.payment).toMatchObject({ status: 'awaiting_confirmation', confirmed: false });
    const listed = (await f.get('/bookings?state=pending_payment&limit=100')).json.items.find((x: any) => x.id === r.json.booking.id);
    expect(listed.payment.status).toBe('awaiting_confirmation');
  });

  it('a no-show that was never paid is not paid', async () => {
    const t0 = nextSlot();
    const b = await cashBooking('0', t0, 2);
    clock.freeze(plus(t0, 20));
    const ok = await f.post(`/bookings/${b.id}/no-show`, { expectedVersion: b.version, reason: 'did not come' }, f.admin, idem());
    clock.freeze(null);
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    expect(ok.json.booking.state).toBe('no_show');
    expect(ok.json.booking.payment).toMatchObject({ status: 'unpaid', confirmed: false });
  });

  it('paying the full amount at booking time is paid straight away', async () => {
    const b = await cashBooking(undefined, nextSlot(), 3);
    expect(b.payment).toMatchObject({ status: 'paid', confirmed: true });
  });
});
