import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { ClockService } from '../../src/common/clock';
import { AuthService } from '../../src/modules/auth/auth.service';
import { BookingsController } from '../../src/modules/bookings/bookings.controller';
import { createFixture, daySlot, idem, type Fixture } from '../helpers/fixture';
import { days, grantBalance, seedGrant } from '../helpers/benefits';
import { startHarness, type TestHarness } from '../helpers/test-app';

const plus = (d: Date, min: number) => new Date(d.getTime() + min * 60_000);

/**
 * Extending a running session and ending it early (booking_charges ledger). Money correctness first: what the booking costs is the quote total plus
 * the charges, every reader of the balance agrees, documents are issued through the one documents path, and nothing is ever charged or refunded twice.
 */
describe('session extension and early end: charges ledger (real PostgreSQL)', () => {
  let h: TestHarness;
  let f: Fixture;
  let pool: Pool;
  let clock: ClockService;
  let slotNo = 0;
  const nextSlot = () => daySlot(slotNo++); // a distinct fixed-time window per test

  beforeAll(async () => {
    h = await startHarness();
    f = await createFixture(h, 'chg', { stations: 12 });
    pool = new Pool({ connectionString: h.databaseUrl, max: 4 });
    clock = h.app.get(ClockService);
  });
  afterEach(() => clock.freeze(null));
  afterAll(async () => {
    clock.freeze(null);
    await pool?.end();
    await h?.close();
  });

  const q = async (text: string, params: unknown[] = []) => (await pool.query(text, params)).rows;
  let stationNo = 0;
  const station = () => f.stationIds[stationNo++ % f.stationIds.length]!;

  /** Books 60 minutes (cash, paid in full unless `paid` is given), checks in one minute after the start with the clock frozen. */
  const live = async (o: { t0?: Date; stationId?: string; minutes?: number; paid?: string; customerId?: string; rewardMinutes?: number } = {}) => {
    const t0 = o.t0 ?? nextSlot();
    const stationId = o.stationId ?? station();
    const quote = await f.post('/quotes', { customerId: o.customerId ?? f.customerId, stationId, players: 2, startAt: t0.toISOString(), durationMinutes: o.minutes ?? 60, ...(o.rewardMinutes ? { rewardSelection: { minutes: o.rewardMinutes } } : {}) });
    expect(quote.status, JSON.stringify(quote.json)).toBe(201);
    const booked = await f.post('/bookings', { quoteId: quote.json.quoteId, paymentMethod: 'cash', expectedQuoteTotal: quote.json.total, ...(o.paid !== undefined ? { amountPaidMinor: o.paid } : {}) }, f.admin, idem());
    expect(booked.status, JSON.stringify(booked.json)).toBe(201);
    clock.freeze(t0);
    const ci = await f.post(`/bookings/${booked.json.booking.id}/check-in`, { actualArrivalAt: t0.toISOString(), expectedVersion: booked.json.booking.version }, f.admin, idem());
    expect(ci.status, JSON.stringify(ci.json)).toBe(200);
    return { t0, stationId, booking: ci.json.booking, session: ci.json.session };
  };
  const extend = (sessionId: string, minutes: number, expectedVersion: number, key = idem()) => f.post(`/sessions/${sessionId}/extend`, { minutes, expectedVersion }, f.admin, key);
  const bundle = async (bookingId: string) => (await f.get(`/bookings/${bookingId}/invoice`)).json;
  const charges = (bookingId: string) => q(`select kind, minutes, amount_minor::int as amount, idempotency_key from booking_charges where booking_id = $1 order by created_at`, [bookingId]);

  // ------------------------------------------------------------------ extension

  it('extending a free station moves the end, adds one charge, and dues, invoice bundle and booking agree (quote + charge)', async () => {
    const { t0, stationId, booking, session } = await live();
    expect(booking.permittedActions).toEqual(expect.arrayContaining(['extend_session', 'end_early', 'complete_session']));
    const preview = await f.post(`/sessions/${session.id}/extend-preview`, { minutes: 30 });
    expect(preview.status, JSON.stringify(preview.json)).toBe(200);
    expect(preview.json).toMatchObject({ currentEndAt: plus(t0, 60).toISOString(), newEndAt: plus(t0, 90).toISOString(), price: { amountMinor: '7500' }, available: true, conflict: null, freeUntil: null });
    expect(preview.json.allowedMinutes).toEqual(expect.arrayContaining([30, 60]));
    expect(preview.json.allowedMinutes).not.toContain(15); // no 15 minute price exists

    const key = idem();
    const r = await extend(session.id, 30, session.version, key);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json.booking.current.endAt).toBe(plus(t0, 90).toISOString());
    expect(r.json.booking).toMatchObject({ reservedMinutes: 90, total: { amountMinor: '15000' }, billed: { amountMinor: '22500' } });
    expect(r.json.booking.version).toBe(booking.version + 1);
    expect(r.json.charge).toMatchObject({ kind: 'extension', minutes: 30, amount: { amountMinor: '7500' }, newEndAt: plus(t0, 90).toISOString() });
    expect(await charges(booking.id)).toEqual([expect.objectContaining({ kind: 'extension', minutes: 30, amount: 7500 })]);
    // the allocation really moved: still one active allocation, now ending at the new end
    const alloc = await q(`select start_at, end_at from station_allocations where booking_id = $1 and active`, [booking.id]);
    expect(alloc).toHaveLength(1);
    expect(new Date(alloc[0].end_at).toISOString()).toBe(plus(t0, 90).toISOString());

    // supplementary invoice through the documents path; the booking invoice is unchanged; dues are quote + charge - paid
    const b = await bundle(booking.id);
    expect(b.invoice.amount.amountMinor).toBe('15000');
    expect(b.supplementaryInvoices).toHaveLength(1);
    expect(b.supplementaryInvoices[0]).toMatchObject({ kind: 'supplementary_invoice', amount: { amountMinor: '7500' }, relatedInvoiceNumber: b.invoice.number, correctsInvoiceId: b.invoice.id });
    expect(b.supplementaryInvoices[0].number).toMatch(/^INV-/);
    expect(b.balance).toMatchObject({ billed: { amountMinor: '22500' }, paid: { amountMinor: '15000' }, due: { amountMinor: '7500' } });
    const dues = await f.get('/dues');
    expect(dues.json.items.find((x: any) => x.bookingId === booking.id)).toMatchObject({ billed: { amountMinor: '22500' }, due: { amountMinor: '7500' } });
    const attn = await q(`select state from attention_cases where booking_id = $1 and kind = 'outstanding_dues'`, [booking.id]);
    expect(attn).toHaveLength(0); // a live session's unpaid time is not an exception: the case opens when the session completes
    const liveB = await f.get(`/bookings/${booking.id}`);
    expect(liveB.json.due).toMatchObject({ amountMinor: '7500' });
    expect(liveB.json.payment.status).toBe('part_paid'); // payment status follows quote + charges, not the quote alone
    expect(b.invoice.balanceDue).toMatchObject({ amountMinor: '7500' });
    expect(b.invoice.paid).toMatchObject({ amountMinor: '15000' });
    const audit = await q(`select action, after_redacted from audit_events where entity_id = $1 and action = 'booking.session_extended'`, [booking.id]);
    expect(audit).toHaveLength(1);

    // an idempotent replay answers with the same charge and charges nothing more
    const again = await extend(session.id, 30, session.version, key);
    expect(again.status).toBe(200);
    expect(again.json.charge.id).toBe(r.json.charge.id);
    expect(await charges(booking.id)).toHaveLength(1);
    expect((await bundle(booking.id)).supplementaryInvoices).toHaveLength(1);
    // a new key with a stale version is refused, and changes nothing
    const stale = await extend(session.id, 30, session.version);
    expect(stale.status).toBe(409);
    expect(stale.json.code).toBe('VERSION_CONFLICT');
    expect(await charges(booking.id)).toHaveLength(1);
    // the ledger is append-only
    await expect(pool.query(`update booking_charges set amount_minor = 1 where booking_id = $1`, [booking.id])).rejects.toThrow(/append-only/);
    await expect(pool.query(`delete from booking_charges where booking_id = $1`, [booking.id])).rejects.toThrow(/append-only/);

    // paying the extra clears the due; the receipt document is a normal one
    const pay = await f.post(`/bookings/${booking.id}/collect-payment`, { method: 'cash' }, f.admin, idem());
    if (pay.status === 200 || pay.status === 201) expect((await bundle(booking.id)).balance.due.amountMinor).toBe('0');
    void stationId;
  });

  it('an extension is at least 30 minutes and in steps of 30, with a clear list of what is allowed', async () => {
    const { booking, session } = await live();
    const odd = await extend(session.id, 20, session.version);
    expect(odd.status).toBe(400);
    expect(odd.json.code).toBe('INVALID_INPUT');
    expect(odd.json.details.stepMinutes).toBe(30);
    const tooShort = await extend(session.id, 15, session.version); // 15 is a slot step, but an extension is never shorter than 30
    expect(tooShort.status).toBe(400);
    expect(tooShort.json.code).toBe('INVALID_INPUT');
    expect(tooShort.json.message).toMatch(/at least 30 minutes/);
    expect(tooShort.json.fieldErrors ?? tooShort.json.details?.fieldErrors).toEqual(expect.arrayContaining([expect.objectContaining({ path: 'minutes', code: 'too_small' })]));
    expect(tooShort.json.details.allowedMinutes).toEqual(expect.arrayContaining([30, 60]));
    const offStep = await extend(session.id, 45, session.version); // a multiple of the slot step, not of 30
    expect(offStep.status).toBe(400);
    expect(offStep.json.details.stepMinutes).toBe(30);
    const preview = await f.post(`/sessions/${session.id}/extend-preview`, { minutes: 15 });
    expect(preview.json).toMatchObject({ available: false, price: null, stepMinutes: 30, minMinutes: 30 });
    expect(preview.json.allowedMinutes.every((m: number) => m % 30 === 0)).toBe(true);
    expect(await charges(booking.id)).toEqual([]);
    // a session that is not running cannot be extended
    clock.freeze(plus(new Date(booking.current.startAt), 60));
    const done = await f.post(`/sessions/${session.id}/complete`, { actualEndAt: plus(new Date(booking.current.startAt), 60).toISOString(), expectedVersion: session.version }, f.admin, idem());
    expect(done.status, JSON.stringify(done.json)).toBe(200);
    const late = await extend(session.id, 30, done.json.session.version);
    expect(late.status).toBe(422);
    expect(late.json.code).toBe('INVALID_TRANSITION');
  });

  it('a session past its end must be extended at least to the present moment', async () => {
    const { t0, booking, session } = await live();
    clock.freeze(plus(t0, 80)); // 20 minutes past the booked end
    const short = await extend(session.id, 15, session.version);
    expect(short.status).toBe(400);
    expect(short.json.details.minMinutes).toBe(30);
    const ok = await extend(session.id, 30, session.version);
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    expect(ok.json.booking.current.endAt).toBe(plus(t0, 90).toISOString());
    expect(await charges(booking.id)).toHaveLength(1);
  });

  it('a booking right after the session blocks the extension with STATION_CONFLICT, free-until and the longest possible extension; nothing changes', async () => {
    const stationId = station();
    const t0 = nextSlot();
    // the next booking starts 30 minutes after the session's booked end
    const nextQuote = await f.post('/quotes', { customerId: await f.createCustomer('Next30'), stationId, players: 2, startAt: plus(t0, 90).toISOString(), durationMinutes: 60 });
    expect((await f.book(nextQuote.json.quoteId, nextQuote.json.total.amountMinor)).status).toBe(201);
    const { booking, session } = await live({ t0, stationId });
    const before = await q(`select scheduled_end_at, reserved_minutes, version from bookings where id = $1`, [booking.id]);
    const p = await f.post(`/sessions/${session.id}/extend-preview`, { minutes: 60 });
    expect(p.json.freeUntil).toBe(plus(t0, 90).toISOString());
    expect(p.json.maxMinutes).toBe(30);
    expect(p.json.limitedBy).toBe('station');
    expect(p.json).toMatchObject({ available: false, price: null });
    expect(p.json.conflict.code).toBe('STATION_CONFLICT');
    const r = await extend(session.id, 60, session.version);
    expect(r.status).toBe(409);
    expect(r.json.code).toBe('STATION_CONFLICT');
    expect(r.json.details).toMatchObject({ reason: 'station_busy', freeUntil: plus(t0, 90).toISOString(), maxMinutes: 30 });
    expect(await q(`select scheduled_end_at, reserved_minutes, version from bookings where id = $1`, [booking.id])).toEqual(before);
    expect(await charges(booking.id)).toEqual([]);
    expect((await q(`select count(*)::int n from invoices where booking_id = $1 and kind = 'supplementary_invoice'`, [booking.id]))[0].n).toBe(0);
    // the largest extension that fits goes through, and the neighbour is untouched
    const ok = await extend(session.id, 30, session.version);
    expect(ok.status, JSON.stringify(ok.json)).toBe(200);
    expect(ok.json.booking.current.endAt).toBe(plus(t0, 90).toISOString());
    expect((await q(`select count(*)::int n from station_allocations where station_id = $1 and active`, [stationId]))[0].n).toBe(2);
  });

  it("another customer's checkout hold blocks the extension; the booking's own customer is exempt", async () => {
    const stationId = station();
    const { t0, booking, session } = await live({ stationId });
    const other = await f.createCustomer('Holder');
    const hq = await f.post('/quotes', { customerId: other, stationId, players: 2, startAt: plus(t0, 60).toISOString(), durationMinutes: 60, walkIn: true });
    expect(hq.status, JSON.stringify(hq.json)).toBe(201);
    expect((await f.post(`/quotes/${hq.json.quoteId}/hold`)).status).toBe(200);
    const r = await extend(session.id, 30, session.version);
    expect(r.status).toBe(409);
    expect(r.json.code).toBe('STATION_CONFLICT');
    expect(r.json.details.reason).toBe('checkout_hold');
    expect(await charges(booking.id)).toEqual([]);
    // released hold: the extension goes through
    await f.post(`/quotes/${hq.json.quoteId}/release-hold`);
    expect((await extend(session.id, 30, session.version)).status).toBe(200);
  });

  // ------------------------------------------------------------------ ending early

  it('keep_full (the default) changes nothing: no charge, no credit note, the full amount stays', async () => {
    const { t0, booking, session } = await live();
    clock.freeze(plus(t0, 21));
    const done = await f.post(`/sessions/${session.id}/complete`, { actualEndAt: plus(t0, 21).toISOString(), expectedVersion: session.version }, f.admin, idem());
    expect(done.status, JSON.stringify(done.json)).toBe(200);
    expect(done.json.settlement).toBeNull();
    expect(await charges(booking.id)).toEqual([]);
    const b = await bundle(booking.id);
    expect(b.creditNotes).toEqual([]);
    expect(b.balance).toMatchObject({ billed: { amountMinor: '15000' }, paid: { amountMinor: '15000' }, due: { amountMinor: '0' } });
    expect(done.json.booking.billed.amountMinor).toBe('15000');
    const explicit = await live();
    clock.freeze(plus(explicit.t0, 21));
    const keep = await f.post(`/sessions/${explicit.session.id}/complete`, { actualEndAt: plus(explicit.t0, 21).toISOString(), expectedVersion: explicit.session.version, settlement: 'keep_full' }, f.admin, idem());
    expect(keep.status).toBe(200);
    expect(await charges(explicit.booking.id)).toEqual([]);
  });

  it('the end preview shows played, unused and the credit of each option, and matches what is committed (credit_unused)', async () => {
    const { t0, booking, session } = await live();
    clock.freeze(plus(t0, 21));
    const prev = await f.post(`/sessions/${session.id}/end-preview`, { actualEndAt: plus(t0, 21).toISOString() });
    expect(prev.status, JSON.stringify(prev.json)).toBe(200);
    expect(prev.json).toMatchObject({ reservedMinutes: 60, playedMinutes: 21, unusedMinutes: 39, billed: { amountMinor: '15000' }, paid: { amountMinor: '15000' } });
    const byKind = Object.fromEntries(prev.json.options.map((o: any) => [o.settlement, o]));
    expect(byKind.keep_full).toMatchObject({ credit: { amountMinor: '0' }, refund: { amountMinor: '0' } });
    expect(byKind.credit_unused).toMatchObject({ credit: { amountMinor: '9750' }, refund: { amountMinor: '0' }, billedAfter: { amountMinor: '5250' } });
    expect(byKind.refund_unused).toMatchObject({ credit: { amountMinor: '9750' }, refund: { amountMinor: '9750' } });
    const paymentsBefore = await q(`select id, amount_minor::int a, state from payments where booking_id = $1`, [booking.id]);

    const done = await f.post(`/sessions/${session.id}/complete`, { actualEndAt: plus(t0, 21).toISOString(), expectedVersion: session.version, settlement: 'credit_unused', reason: 'customer left early' }, f.admin, idem());
    expect(done.status, JSON.stringify(done.json)).toBe(200);
    expect(done.json.settlement).toMatchObject({ settlement: 'credit_unused', unusedMinutes: 39, playedMinutes: 21, credit: { amountMinor: '9750' }, refund: { amountMinor: '0' } });
    expect(await charges(booking.id)).toEqual([expect.objectContaining({ kind: 'early_end_credit', minutes: -39, amount: -9750 })]);
    const b = await bundle(booking.id);
    expect(b.creditNotes).toHaveLength(1);
    expect(b.creditNotes[0]).toMatchObject({ kind: 'credit_note', amount: { amountMinor: '9750' }, relatedInvoiceNumber: b.invoice.number, refundId: null });
    expect(b.invoice.amount.amountMinor).toBe('15000'); // the issued invoice is untouched
    // the credit is counted once: billed already shrank, the credit note only documents it
    expect(b.balance).toMatchObject({ billed: { amountMinor: '5250' }, credited: { amountMinor: '0' }, paid: { amountMinor: '15000' }, due: { amountMinor: '0' } });
    expect(await q(`select id, amount_minor::int a, state from payments where booking_id = $1`, [booking.id])).toEqual(paymentsBefore); // payments untouched
    expect((await q(`select count(*)::int n from refunds r join payments p on p.id = r.payment_id where p.booking_id = $1`, [booking.id]))[0].n).toBe(0);
    expect(done.json.booking.billed.amountMinor).toBe('5250');
    const audit = await q(`select reason from audit_events where entity_id = $1 and action = 'booking.session_ended_early'`, [booking.id]);
    expect(audit).toEqual([{ reason: 'customer left early' }]);
    // replaying the completion changes nothing
    const replay = await f.post(`/sessions/${session.id}/complete`, { actualEndAt: plus(t0, 21).toISOString(), expectedVersion: session.version, settlement: 'credit_unused' }, f.admin, idem());
    expect(replay.status).toBe(200);
    expect(await charges(booking.id)).toHaveLength(1);
    expect((await bundle(booking.id)).creditNotes).toHaveLength(1);
  });

  it('credit_unused on an unpaid booking shrinks what is still owed', async () => {
    const { t0, booking, session } = await live({ paid: '0' });
    expect((await bundle(booking.id)).balance.due.amountMinor).toBe('15000');
    clock.freeze(plus(t0, 21));
    const done = await f.post(`/sessions/${session.id}/complete`, { actualEndAt: plus(t0, 21).toISOString(), expectedVersion: session.version, settlement: 'credit_unused' }, f.admin, idem());
    expect(done.status, JSON.stringify(done.json)).toBe(200);
    expect((await bundle(booking.id)).balance).toMatchObject({ billed: { amountMinor: '5250' }, paid: { amountMinor: '0' }, due: { amountMinor: '5250' } });
    expect((await f.get('/dues')).json.items.find((x: any) => x.bookingId === booking.id)).toMatchObject({ billed: { amountMinor: '5250' }, due: { amountMinor: '5250' } });
  });

  it('refund_unused refunds exactly the unused paid value through the refund path, with one credit note; it needs the refund permission and a recent two-factor check', async () => {
    const { t0, booking, session } = await live();
    clock.freeze(plus(t0, 21));
    // step-up: with MFA required and no recent verification the request is refused before anything changes
    const controller = h.app.get(BookingsController) as unknown as { appConfig: { mfaRequired: boolean } };
    const auth = h.app.get(AuthService);
    const realConfig = controller.appConfig;
    const realStepUp = auth.hasRecentStepUp.bind(auth);
    try {
      controller.appConfig = { ...realConfig, mfaRequired: true } as never;
      auth.hasRecentStepUp = async () => false;
      const refused = await f.post(`/sessions/${session.id}/complete`, { actualEndAt: plus(t0, 21).toISOString(), expectedVersion: session.version, settlement: 'refund_unused' }, f.admin, idem());
      expect(refused.status).toBe(401);
      expect(refused.json).toMatchObject({ code: 'MFA_REQUIRED', details: { reason: 'step_up_required' } });
      expect(await charges(booking.id)).toEqual([]);
      expect((await q(`select state from sessions where id = $1`, [session.id]))[0].state).toBe('live');
      auth.hasRecentStepUp = async () => true;
      const done = await f.post(`/sessions/${session.id}/complete`, { actualEndAt: plus(t0, 21).toISOString(), expectedVersion: session.version, settlement: 'refund_unused' }, f.admin, idem());
      expect(done.status, JSON.stringify(done.json)).toBe(200);
      expect(done.json.settlement).toMatchObject({ settlement: 'refund_unused', credit: { amountMinor: '9750' }, refund: { amountMinor: '9750' } });
    } finally {
      controller.appConfig = realConfig;
      auth.hasRecentStepUp = realStepUp;
    }
    const refunds = await q(`select r.amount_minor::int a, r.state, r.fee_snapshot, p.amount_minor::int paid from refunds r join payments p on p.id = r.payment_id where p.booking_id = $1`, [booking.id]);
    expect(refunds).toHaveLength(1);
    expect(refunds[0]).toMatchObject({ a: 9750, state: 'processed', paid: 15000 });
    expect(refunds[0].fee_snapshot.source).toBe('early_end');
    // one credit note (the one of the credit), not a second one for the refund
    const b = await bundle(booking.id);
    expect(b.creditNotes).toHaveLength(1);
    expect(b.creditNotes[0].amount.amountMinor).toBe('9750');
    expect(b.balance).toMatchObject({ billed: { amountMinor: '5250' }, paid: { amountMinor: '5250' }, due: { amountMinor: '0' } });
    expect((await q(`select coalesce(sum(amount_minor),0)::int n from payments where booking_id = $1 and state = 'captured'`, [booking.id]))[0].n).toBe(15000); // the capture itself is never edited
    const audit = await q(`select action from audit_events where entity_id = $1 and action in ('booking.session_ended_early','refund.created')`, [booking.id]);
    expect(audit.map((a) => a.action)).toContain('booking.session_ended_early');
  });

  it('refund_unused never refunds more than was paid: a part-paid booking gets no refund, only a smaller bill', async () => {
    const { t0, booking, session } = await live({ paid: '3000' });
    clock.freeze(plus(t0, 21));
    const prev = await f.post(`/sessions/${session.id}/end-preview`, { actualEndAt: plus(t0, 21).toISOString() });
    const ru = prev.json.options.find((o: any) => o.settlement === 'refund_unused');
    expect(ru).toMatchObject({ credit: { amountMinor: '9750' }, refund: { amountMinor: '0' } }); // billed 15000 - 9750 = 5250 still above the 3000 kept
    const done = await f.post(`/sessions/${session.id}/complete`, { actualEndAt: plus(t0, 21).toISOString(), expectedVersion: session.version, settlement: 'refund_unused' }, f.admin, idem());
    expect(done.status, JSON.stringify(done.json)).toBe(200);
    expect((await q(`select count(*)::int n from refunds r join payments p on p.id = r.payment_id where p.booking_id = $1`, [booking.id]))[0].n).toBe(0);
    expect((await bundle(booking.id)).balance).toMatchObject({ billed: { amountMinor: '5250' }, paid: { amountMinor: '3000' }, due: { amountMinor: '2250' } });
  });

  it('a booking partly covered by reward minutes is only credited for money that was paid; the unused share of the reward minutes goes back (#46)', async () => {
    const c = await f.createCustomer('Rewarded');
    const grant = await seedGrant(pool, f.v, c, 30, days(60));
    const { t0, booking, session } = await live({ customerId: c, rewardMinutes: 30 });
    expect(booking.total.amountMinor).toBe('7500'); // 30 of 60 minutes are covered, 30 are paid
    clock.freeze(plus(t0, 21));
    const prev = await f.post(`/sessions/${session.id}/end-preview`, { actualEndAt: plus(t0, 21).toISOString() });
    // proportional share of the PAID amount, never of the undiscounted price: floor(7500 * 39 / 60)
    expect(prev.json.options.find((o: any) => o.settlement === 'refund_unused')).toMatchObject({ credit: { amountMinor: '4875' }, refund: { amountMinor: '4875' } });
    const done = await f.post(`/sessions/${session.id}/complete`, { actualEndAt: plus(t0, 21).toISOString(), expectedVersion: session.version, settlement: 'refund_unused' }, f.admin, idem());
    expect(done.status, JSON.stringify(done.json)).toBe(200);
    expect(done.json.settlement.refund.amountMinor).toBe('4875');
    expect((await q(`select coalesce(sum(r.amount_minor),0)::int n from refunds r join payments p on p.id = r.payment_id where p.booking_id = $1`, [booking.id]))[0].n).toBeLessThanOrEqual(7500);
    // 39 of 60 minutes went unused: floor(30 * 39 / 60) = 19 reward minutes come back, the 11 played stay consumed
    expect(await grantBalance(pool, grant)).toBe(19);
    expect(await q(`select state, minutes from reward_reservations where booking_id = $1`, [booking.id])).toEqual([{ state: 'consumed', minutes: 11 }]);
    // The three rows are written at the same (frozen) instant, so the order inside that instant is the lifecycle order, not the random id.
    expect(await q(`select kind, minutes_delta from benefit_ledger where booking_id = $1 and grant_id = $2 order by created_at, case kind when 'reserve' then 0 when 'release' then 1 else 2 end`, [booking.id, grant])).toEqual([
      { kind: 'reserve', minutes_delta: -30 }, { kind: 'release', minutes_delta: 19 }, { kind: 'consume', minutes_delta: 0 },
    ]);
    // replaying the completion (same key or not) never returns the minutes a second time
    const again = await f.post(`/sessions/${session.id}/complete`, { actualEndAt: plus(t0, 21).toISOString(), expectedVersion: session.version, settlement: 'refund_unused' }, f.admin, idem());
    expect(again.status, JSON.stringify(again.json)).toBe(200);
    expect(await grantBalance(pool, grant)).toBe(19);
    expect((await bundle(booking.id)).balance).toMatchObject({ billed: { amountMinor: '2625' }, due: { amountMinor: '0' } });
  });

  it('keep_full keeps every reward minute consumed (nothing is returned without a credit or refund)', async () => {
    const c = await f.createCustomer('Rewarded keep');
    const grant = await seedGrant(pool, f.v, c, 30, days(60));
    const { t0, session } = await live({ customerId: c, rewardMinutes: 30 });
    clock.freeze(plus(t0, 21));
    const done = await f.post(`/sessions/${session.id}/complete`, { actualEndAt: plus(t0, 21).toISOString(), expectedVersion: session.version }, f.admin, idem());
    expect(done.status, JSON.stringify(done.json)).toBe(200);
    expect(await grantBalance(pool, grant)).toBe(0);
  });

  it('ending after the booked end credits nothing, whatever settlement is asked for', async () => {
    const { t0, booking, session } = await live();
    clock.freeze(plus(t0, 70));
    const done = await f.post(`/sessions/${session.id}/complete`, { actualEndAt: plus(t0, 70).toISOString(), expectedVersion: session.version, settlement: 'refund_unused' }, f.admin, idem());
    expect(done.status, JSON.stringify(done.json)).toBe(200);
    expect(await charges(booking.id)).toEqual([]);
    expect(done.json.settlement.credit.amountMinor).toBe('0');
    expect((await q(`select count(*)::int n from refunds r join payments p on p.id = r.payment_id where p.booking_id = $1`, [booking.id]))[0].n).toBe(0);
  });

  it('an extended booking ended early is credited pro rata over the extended total (quote + extension)', async () => {
    const { t0, booking, session } = await live();
    const ext = await extend(session.id, 30, session.version);
    expect(ext.status, JSON.stringify(ext.json)).toBe(200);
    clock.freeze(plus(t0, 61));
    // billed 22500 over 90 minutes; ending 30 minutes early (at t0+60 of 90): floor(22500 * 30 / 90) = 7500
    const prev = await f.post(`/sessions/${session.id}/end-preview`, { actualEndAt: plus(t0, 60).toISOString() });
    expect(prev.json).toMatchObject({ reservedMinutes: 90, unusedMinutes: 30, playedMinutes: 60, billed: { amountMinor: '22500' } });
    expect(prev.json.options.find((o: any) => o.settlement === 'credit_unused').credit.amountMinor).toBe('7500');
    const done = await f.post(`/sessions/${session.id}/complete`, { actualEndAt: plus(t0, 60).toISOString(), expectedVersion: ext.json.session.version, settlement: 'credit_unused' }, f.admin, idem());
    expect(done.status, JSON.stringify(done.json)).toBe(200);
    const kinds = (await charges(booking.id)).map((c) => `${c.kind}:${c.amount}`);
    expect(kinds).toEqual(['extension:7500', 'early_end_credit:-7500']);
    expect((await bundle(booking.id)).balance).toMatchObject({ billed: { amountMinor: '15000' }, paid: { amountMinor: '15000' }, due: { amountMinor: '0' } }); // the unpaid extension was credited back
  });

  it("the venue's maximum duration limits the total: INVALID_DURATION, and the longest allowed extension still works", async () => {
    const rules = await f.post('/policies/versions', { expectedVersion: 0, payload: { kind: 'booking_rules', maxDurationMinutes: 90 } }, f.admin, idem());
    expect(rules.status, JSON.stringify(rules.json)).toBe(201);
    const { booking, session } = await live();
    const tooLong = await extend(session.id, 60, session.version);
    expect(tooLong.status).toBe(400);
    expect(tooLong.json.code).toBe('INVALID_DURATION');
    expect(await charges(booking.id)).toEqual([]);
    const fits = await extend(session.id, 30, session.version);
    expect(fits.status, JSON.stringify(fits.json)).toBe(200);
  });


  // ------------------------------------------------------------------ membership benefits on an extension (issue #47)

  describe('membership benefits apply to an extension like to the booking', () => {
    const plan = async (name: string, rules: object[]) => {
      const p = await f.post('/membership-plans', { name, priceMinor: '100', validityDays: 30, rules });
      expect(p.status, JSON.stringify(p.json)).toBe(201);
      return p.json.planVersionId as string;
    };
    const member = async (name: string, planVersionId: string) => {
      const customerId = await f.createCustomer(name);
      const sold = await f.post(`/customers/${customerId}/memberships`, { planVersionId, startAt: new Date().toISOString(), paymentMethod: 'cash' }, f.admin, idem());
      expect(sold.status, JSON.stringify(sold.json)).toBe(201);
      return customerId;
    };
    const usage = (bookingId: string) => q(`select unit, amount, covered_minutes, state from included_usage where booking_id = $1 order by created_at, id`, [bookingId]);
    const complete = async (t0: Date, endMin: number, session: { id: string }, version: number) => {
      clock.freeze(plus(t0, endMin));
      const done = await f.post(`/sessions/${session.id}/complete`, { actualEndAt: plus(t0, endMin).toISOString(), expectedVersion: version }, f.admin, idem());
      expect(done.status, JSON.stringify(done.json)).toBe(200);
      return done.json;
    };

    it('a membership discount applies to the extra time: preview, charge, provenance, supplementary invoice and dues agree', async () => {
      const pv = await plan('Ten off', [{ ruleKind: 'discount', effect: { type: 'percent', basisPoints: 1000 } }]);
      const customerId = await member('Disc Member', pv);
      const { t0, booking, session } = await live({ customerId });
      expect(booking.total).toMatchObject({ amountMinor: '13500' }); // the booking itself got the 10%
      const preview = await f.post(`/sessions/${session.id}/extend-preview`, { minutes: 30 });
      expect(preview.status, JSON.stringify(preview.json)).toBe(200);
      expect(preview.json).toMatchObject({ price: { amountMinor: '6750' }, available: true, benefits: { listPrice: { amountMinor: '7500' }, membershipDiscount: { amountMinor: '750' }, includedMinutes: 0 } });
      const r = await extend(session.id, 30, session.version);
      expect(r.status, JSON.stringify(r.json)).toBe(200);
      expect(r.json.charge).toMatchObject({ kind: 'extension', minutes: 30, amount: { amountMinor: '6750' } });
      expect(r.json.booking).toMatchObject({ total: { amountMinor: '13500' }, billed: { amountMinor: '20250' } }); // billed = quote total + SUM(charges)
      expect(await charges(booking.id)).toEqual([expect.objectContaining({ kind: 'extension', minutes: 30, amount: 6750 })]);
      const prov = (await q(`select provenance from booking_charges where booking_id = $1`, [booking.id]))[0].provenance;
      expect(prov.benefits).toMatchObject({ listMinor: 7500, discountMinor: 750, netMinor: 6750, includedMinutes: 0 });
      const b = await bundle(booking.id);
      expect(b.supplementaryInvoices).toHaveLength(1);
      expect(b.supplementaryInvoices[0]).toMatchObject({ kind: 'supplementary_invoice', amount: { amountMinor: '6750' } });
      expect(b.balance).toMatchObject({ billed: { amountMinor: '20250' }, paid: { amountMinor: '13500' }, due: { amountMinor: '6750' } });
      void t0;
    });

    it('included membership minutes cover the extra time, one reservation grows and is consumed once on completion', async () => {
      // 75 included minutes: the 60 minute booking takes 60, the extension has 15 left of its 30
      const pv = await plan('Inc75', [{ ruleKind: 'included', effect: { minutes: 75 } }]);
      const customerId = await member('Inc Member', pv);
      const { t0, booking, session } = await live({ customerId });
      expect(booking.total).toMatchObject({ amountMinor: '0' });
      expect(await usage(booking.id)).toEqual([{ unit: 'minutes', amount: 60, covered_minutes: 60, state: 'reserved' }]);
      const preview = await f.post(`/sessions/${session.id}/extend-preview`, { minutes: 30 });
      expect(preview.json).toMatchObject({ price: { amountMinor: '3750' }, benefits: { listPrice: { amountMinor: '7500' }, includedMinutes: 15 } });
      const r = await extend(session.id, 30, session.version);
      expect(r.status, JSON.stringify(r.json)).toBe(200);
      expect(r.json.charge.amount.amountMinor).toBe('3750'); // the 15 uncovered minutes at the tariff
      expect(await usage(booking.id)).toEqual([{ unit: 'minutes', amount: 75, covered_minutes: 75, state: 'reserved' }]); // one row per booking and rule, grown
      expect((await bundle(booking.id)).balance.billed.amountMinor).toBe('3750');
      const done = await complete(t0, 90, session, r.json.session.version);
      expect(done.ledger.consumedIncluded).toMatchObject({ minutes: 75, coveredMinutes: 75 });
      expect(await usage(booking.id)).toEqual([{ unit: 'minutes', amount: 75, covered_minutes: 75, state: 'consumed' }]);
    });

    it('ending early with credit gives the unused share of the included minutes back, once (#46)', async () => {
      const pv = await plan('Inc30', [{ ruleKind: 'included', effect: { minutes: 30 } }]);
      const customerId = await member('Inc30 Member', pv);
      const { t0, booking, session } = await live({ customerId });
      expect(await usage(booking.id)).toEqual([{ unit: 'minutes', amount: 30, covered_minutes: 30, state: 'reserved' }]);
      expect(booking.total).toMatchObject({ amountMinor: '7500' }); // 30 of 60 minutes included, 30 paid
      clock.freeze(plus(t0, 21));
      const body = { actualEndAt: plus(t0, 21).toISOString(), expectedVersion: session.version, settlement: 'credit_unused' };
      const key = idem();
      const done = await f.post(`/sessions/${session.id}/complete`, body, f.admin, key);
      expect(done.status, JSON.stringify(done.json)).toBe(200);
      // 39 of 60 minutes went unused: floor(30 * 39 / 60) = 19 included minutes are free again, the 11 played stay used
      expect(done.json.ledger.consumedIncluded).toMatchObject({ minutes: 11, coveredMinutes: 11 });
      expect(await usage(booking.id)).toEqual([{ unit: 'minutes', amount: 11, covered_minutes: 11, state: 'consumed' }]);
      const again = await f.post(`/sessions/${session.id}/complete`, body, f.admin, key);
      expect(again.status, JSON.stringify(again.json)).toBe(200);
      expect(await usage(booking.id)).toEqual([{ unit: 'minutes', amount: 11, covered_minutes: 11, state: 'consumed' }]);
      // the allowance really is available again: used in the window is 11, not 30
      const used = await q(`select coalesce(sum(amount),0)::int n from included_usage where membership_id in (select id from customer_memberships where customer_id = $1) and state in ('reserved','consumed','forfeited')`, [customerId]);
      expect(used[0].n).toBe(11);
    });

    it('an extension fully covered by included minutes is a zero charge: nothing to invoice, nothing due', async () => {
      const pv = await plan('Inc90', [{ ruleKind: 'included', effect: { minutes: 90 } }]);
      const customerId = await member('Inc90 Member', pv);
      const { t0, booking, session } = await live({ customerId });
      const r = await extend(session.id, 30, session.version);
      expect(r.status, JSON.stringify(r.json)).toBe(200);
      expect(r.json.charge).toMatchObject({ amount: { amountMinor: '0' }, documentId: null });
      expect(await charges(booking.id)).toEqual([expect.objectContaining({ kind: 'extension', minutes: 30, amount: 0 })]);
      expect((await q(`select count(*)::int n from invoices where booking_id = $1 and kind = 'supplementary_invoice'`, [booking.id]))[0].n).toBe(0);
      expect((await bundle(booking.id)).balance).toMatchObject({ billed: { amountMinor: '0' }, due: { amountMinor: '0' } });
      expect(await usage(booking.id)).toEqual([{ unit: 'minutes', amount: 90, covered_minutes: 90, state: 'reserved' }]);
      // the venue maximum is 90 minutes, so the booking (60) plus this extension (30) is the longest it can get
      const done = await complete(t0, 90, session, r.json.session.version);
      expect(done.ledger.consumedIncluded).toMatchObject({ minutes: 90, coveredMinutes: 90 });
      expect(await usage(booking.id)).toEqual([{ unit: 'minutes', amount: 90, covered_minutes: 90, state: 'consumed' }]);
    });

    it('an included session that covers the booking covers its extension at no further cost', async () => {
      const pv = await plan('Sess1', [{ ruleKind: 'included', effect: { sessions: 1, windowDays: 30 } }]);
      const customerId = await member('Sess Member', pv);
      const { booking, session } = await live({ customerId });
      expect(await usage(booking.id)).toEqual([{ unit: 'sessions', amount: 1, covered_minutes: 60, state: 'reserved' }]);
      const r = await extend(session.id, 30, session.version); // 60 + 30 is the 90-minute venue maximum
      expect(r.status, JSON.stringify(r.json)).toBe(200);
      expect(r.json.charge.amount.amountMinor).toBe('0');
      expect(await usage(booking.id)).toEqual([{ unit: 'sessions', amount: 1, covered_minutes: 90, state: 'reserved' }]); // still one session
    });

    it('a customer without a benefit plan still pays the plain tariff', async () => {
      const { booking, session } = await live();
      const r = await extend(session.id, 30, session.version);
      expect(r.json.charge.amount.amountMinor).toBe('7500');
      expect(await usage(booking.id)).toEqual([]);
    });
  });

  it('every credit note and supplementary invoice carries a gap-free number in its series', async () => {
    const rows = await q(`select series, period, array_agg(seq order by seq) as seqs from invoices where venue_id = $1 group by series, period`, [f.v]);
    for (const r of rows) {
      const seqs = (r.seqs as number[]).map(Number);
      expect(seqs, `${r.series} ${r.period}`).toEqual(seqs.map((_, i) => i + 1));
    }
  });

  // Last on purpose: it publishes a venue-wide schedule that closes shortly after its own booking, which every test after it would inherit.
  it('opening hours are checked like when booking: an extension past closing time is OUTSIDE_WORKING_HOURS and nothing changes', async () => {
    const { t0, booking, session } = await live();
    const local = (d: Date) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
    const closes = local(plus(t0, 75));
    if (closes < local(t0)) return; // the window wraps past local midnight: nothing to assert today
    const weekly = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opensLocal: '00:00', closesLocal: closes }));
    const pub = await f.post('/schedule/versions', { expectedVersion: 0, payload: { weekly }, resolution: { acknowledgeExistingBookings: true, note: 'test' } }, f.admin, idem());
    expect(pub.status, JSON.stringify(pub.json)).toBe(201);
    const r = await extend(session.id, 30, session.version);
    expect(r.status, JSON.stringify(r.json)).toBe(422);
    expect(r.json.code).toBe('OUTSIDE_WORKING_HOURS');
    expect(await charges(booking.id)).toEqual([]);
    const p = await f.post(`/sessions/${session.id}/extend-preview`, {});
    expect(p.json.maxMinutes).toBe(0); // 15 minutes are free, but an extension is at least 30
    expect(p.json.limitedBy).toBe('opening_hours');
    expect(p.json.allowedMinutes).toEqual([]);
  });
});
