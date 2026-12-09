import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { ClockService } from '../../src/common/clock';
import { buildOpenApiDocument } from '../../src/contracts/openapi';
import { createFixture, idem, slot, type Fixture } from '../helpers/fixture';
import { startHarness, type TestHarness } from '../helpers/test-app';

/**
 * Response contract (Round 3 B-011 behaviour): the response schema published in contracts/openapi.json must accept what the services
 * actually return. Every check below sends a real request and validates the real JSON body against the declared 2xx schema of the operation.
 */
describe('response bodies validate against the declared OpenAPI response schemas (real PostgreSQL)', () => {
  let h: TestHarness;
  let f: Fixture;
  let doc: ReturnType<typeof buildOpenApiDocument>;
  const ajv = new Ajv({ strict: false, allErrors: true });
  addFormats(ajv);
  const checked = new Set<string>();

  /** Finds the 2xx JSON schema of an operation id and validates the body; fails with the offending paths. */
  function expectContract(operationId: string, body: unknown): void {
    let schema: Record<string, unknown> | undefined;
    for (const item of Object.values(doc.paths ?? {})) {
      for (const op of Object.values(item as Record<string, any>)) {
        if (op?.operationId !== operationId) continue;
        const ok = Object.entries(op.responses as Record<string, any>).find(([code]) => code.startsWith('2'));
        schema = ok?.[1]?.content?.['application/json']?.schema;
      }
    }
    expect(schema, `no 2xx JSON response schema for ${operationId}`).toBeTruthy();
    const validate = ajv.compile({ ...schema, components: doc.components });
    const valid = validate(body);
    expect(valid, `${operationId}: ${JSON.stringify(validate.errors?.map((e) => `${e.instancePath} ${e.message} ${JSON.stringify(e.params)}`))}`).toBe(true);
    checked.add(operationId);
  }
  const ok = (r: { status: number; json: any }, status = 200) => {
    expect(r.status, JSON.stringify(r.json)).toBe(status);
    return r.json;
  };

  beforeAll(async () => {
    h = await startHarness();
    f = await createFixture(h, 'contract', { stations: 3 });
    doc = buildOpenApiDocument(h.app);
  });
  afterAll(async () => {
    await h?.close();
  });

  it('the validator rejects a field the schema does not declare (the test can fail)', () => {
    expect(() => expectContract('getAssetCategories', { id: '00000000-0000-4000-8000-000000000000', version: 1, name: 'x', undeclaredField: true })).toThrow();
  });

  it('expenses carry reversalOfId (create, get, list, update)', async () => {
    const created = ok(await f.post('/expenses', { category: 'Power', businessDate: '2030-01-05', amount: { amountMinor: '1500', currency: 'INR' }, method: 'cash' }), 201);
    expect(created).toHaveProperty('reversalOfId');
    expectContract('createExpenses', created);
    expectContract('getExpenses', ok(await f.get(`/expenses/${created.id}`)));
    expectContract('listExpenses', ok(await f.get('/expenses')));
    expectContract('updateExpenses', ok(await f.patch(`/expenses/${created.id}`, { expectedVersion: created.version, category: 'Electricity' })));
  });

  it('membership plans: rule names and the renewable flag are stored and returned', async () => {
    const rules = [
      { name: 'Ten percent', ruleKind: 'discount', effect: { type: 'percent', basisPoints: 1000 }, predicate: { all: [] } },
      { ruleKind: 'earn', effect: { thresholdMinutes: 60, rewardMinutes: 30, periodDays: 30, expiryDays: 30 } },
    ];
    const created = ok(await f.post('/membership-plans', { name: 'Gold', priceMinor: '50000', validityDays: 30, renewable: false, rules }), 201);
    expect(created.renewable).toBe(false);
    expect(created.rules.map((r: any) => r.name)).toHaveLength(2);
    expect(created.rules.map((r: any) => r.name)).toContain('Ten percent');
    expect(created.rules.map((r: any) => r.name)).toContain(null);
    expectContract('createMembershipPlans', created);
    expectContract('getMembershipPlans', ok(await f.get(`/membership-plans/${created.id}`)));
    expectContract('listMembershipPlans', ok(await f.get('/membership-plans')));
    // Unchanged names and flag do not create a new version; a changed name does.
    const same = ok(await f.patch(`/membership-plans/${created.id}`, { expectedVersion: created.version, rules }));
    expect(same.versionNo).toBe(1);
    const renamed = ok(await f.patch(`/membership-plans/${created.id}`, { expectedVersion: same.version, rules: rules.map((r, i) => (i === 0 ? { ...r, name: 'Ten percent off' } : r)) }));
    expect(renamed.versionNo).toBe(2);
    expect(renamed.rules.some((r: any) => r.name === 'Ten percent off')).toBe(true);
    const flipped = ok(await f.patch(`/membership-plans/${created.id}`, { expectedVersion: renamed.version, renewable: true }));
    expect(flipped.versionNo).toBe(3);
    expect(flipped.renewable).toBe(true);
    expectContract('updateMembershipPlans', flipped);
    expect((await f.post('/membership-plans', { name: 'Bad', rules: [{ name: '', ruleKind: 'discount', effect: { type: 'percent', basisPoints: 1 } }] })).status).toBe(400);
    expectContract('archiveMembershipPlans', ok(await f.post(`/membership-plans/${created.id}/archive`, { expectedVersion: flipped.version })));
  });

  it('a non-renewable plan cannot be renewed or enrolled for autopay', async () => {
    const plan = ok(await f.post('/membership-plans', { name: 'Once', priceMinor: '1000', validityDays: 30, renewable: false }), 201);
    const m = ok(await f.post(`/customers/${f.customerId}/memberships`, { planVersionId: plan.planVersionId, startAt: new Date().toISOString(), paymentMethod: 'cash' }, f.admin, idem()), 201);
    const renew = await f.post(`/memberships/${m.id}/renew`, { expectedVersion: m.version }, f.admin, idem());
    expect(renew.status, JSON.stringify(renew.json)).toBe(422);
    const consent = await f.post(`/memberships/${m.id}/consent`, { providerMandateId: 'mandate-once' }, f.admin, idem());
    expect(consent.status, JSON.stringify(consent.json)).toBe(422);
  });

  it('loyalty pools and the retired programs', async () => {
    const created = ok(await f.post('/loyalty/pools', { name: 'Contract pool', thresholdHours: 2, rewardHours: 1 }), 201);
    expectContract('createLoyaltyPool', created);
    expectContract('listLoyaltyPools', ok(await f.get('/loyalty/pools')));
    expectContract('updateLoyaltyPool', ok(await f.patch(`/loyalty/pools/${created.id}`, { expectedVersion: created.version, priority: 150 })));
    expectContract('getLoyaltyPoolImpact', ok(await f.get(`/loyalty/pools/${created.id}/impact`)));
    expectContract('previewLoyaltyPool', ok(await f.post('/loyalty/pools/preview', { id: created.id, priority: 150 })));
    expectContract('listLoyaltyPrograms', ok(await f.get('/loyalty-programs')));
    expectContract('archiveLoyaltyPool', ok(await f.post(`/loyalty/pools/${created.id}/archive`, { expectedVersion: 2 })));
  });

  it('catalog, inventory and customers', async () => {
    for (const [slug, op, body] of [
      ['customers', 'Customers', { displayName: 'Ravi', email: 'ravi@example.test' }],
      ['station-types', 'StationTypes', { name: 'Xbox' }],
      ['games', 'Games', { name: 'FIFA', pricingMode: 'free' }],
      ['accessories', 'Accessories', { name: 'Wheel', totalQty: 2 }],
      ['asset-categories', 'AssetCategories', { name: 'Consoles' }],
    ] as const) {
      const c = ok(await f.post(`/${slug}`, body), 201);
      expectContract(`create${op}`, c);
      expectContract(`get${op}`, ok(await f.get(`/${slug}/${c.id}`)));
      expectContract(`list${op}`, ok(await f.get(`/${slug}`)));
    }
    expectContract('listStations', ok(await f.get('/stations')));
    expectContract('getStations', ok(await f.get(`/stations/${f.stationIds[0]}`)));
  });

  it('booking lifecycle: quote, booking, cancel preview, cancel, calendar, holds', async () => {
    const q = ok(await f.quote({ stationId: f.stationIds[0]!, startAt: slot(30) }), 201);
    expectContract('createQuote', q);
    const booked = ok(await f.book(q.quoteId, q.total.amountMinor, 'cash'), 201);
    expectContract('createBooking', booked);
    const id = booked.booking.id as string;
    expectContract('getBooking', ok(await f.get(`/bookings/${id}`)));
    expectContract('listBookings', ok(await f.get('/bookings')));
    const preview = ok(await f.post(`/bookings/${id}/cancel-preview`, { reason: 'plans changed' }));
    expect(preview).toHaveProperty('captured');
    expect(preview).toHaveProperty('expiresAt');
    expect(preview).toHaveProperty('includedImpact');
    expectContract('previewBookingCancellation', preview);
    const cancelled = ok(await f.post(`/bookings/${id}/cancel`, { expectedVersion: booked.booking.version, previewId: preview.previewId, reason: 'plans changed' }, f.admin, idem()));
    expectContract('cancelBooking', cancelled);

    const from = new Date(Date.now() - 86_400_000).toISOString();
    const to = new Date(Date.now() + 3 * 86_400_000).toISOString();
    const cal = ok(await f.get(`/calendar?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`));
    expectContract('getCalendar', cal);

    const b2 = ok(await f.bookAt({ stationId: f.stationIds[1]!, startAt: slot(32), method: 'razorpay' }), 201);
    const cal2 = ok(await f.get(`/calendar?from=${encodeURIComponent(from)}&to=${encodeURIComponent(new Date(Date.now() + 5 * 86_400_000).toISOString())}`));
    expect(cal2.events.length).toBeGreaterThan(0);
    expect(cal2.events[0].id).toBe(`booking:${cal2.events[0].entityId}`);
    expectContract('getCalendar', cal2);
    const held = ok(await f.quote({ stationId: f.stationIds[0]!, startAt: slot(33) }), 201);
    ok(await f.post(`/quotes/${held.quoteId}/hold`)); // a checkout hold shows up beside the booking holds
    const holds = ok(await f.get('/holds'));
    expectContract('listBookingHolds', holds);
    expect(holds.items.some((i: any) => i.kind === 'checkout' && i.bookingId === null)).toBe(true);
    const hold = b2.hold?.id as string | undefined;
    if (hold) expectContract('releaseBookingHold', ok(await f.post(`/holds/${hold}/release`, { expectedVersion: b2.hold.version }, f.admin, idem())));
  });

  it('payments, refunds, invoices, dues, config and reports', async () => {
    const b = ok(await f.bookAt({ stationId: f.stationIds[2]!, startAt: slot(50), method: 'cash' }), 201);
    expectContract('listPayments', ok(await f.get('/payments')));
    expectContract('listRefunds', ok(await f.get('/refunds')));
    expectContract('listInvoices', ok(await f.get('/invoices')));
    const bundle = ok(await f.get(`/bookings/${b.booking.id}/invoice`));
    expectContract('getBookingInvoice', bundle);
    expect(bundle.payments).toHaveLength(1);
    expectContract('voidManualPayment', ok(await f.post(`/payments/${bundle.payments[0].id}/void`, { reason: 'contract check' }, f.admin, idem())));
    expectContract('getBookingInvoice', ok(await f.get(`/bookings/${b.booking.id}/invoice`)));
    expectContract('listDues', ok(await f.get('/dues')));
    expectContract('listCustomerDues', ok(await f.get(`/customers/${f.customerId}/dues`)));
    expectContract('getInvoiceSettings', ok(await f.get('/invoice-settings')));
    expectContract('listAttentionCases', ok(await f.get('/attention')));
    expectContract('listSessions', ok(await f.get('/sessions')));
    expectContract('getLiveFloor', ok(await f.get('/live-floor')));
    expectContract('listMemberships', ok(await f.get('/memberships')));
    expectContract('listCustomerMemberships', ok(await f.get(`/customers/${f.customerId}/memberships`)));
    expectContract('listReportRuns', ok(await f.get('/report-runs')));
  });

  it('Round 3 reshaped responses: consent, customer dues collection, admin password reset', async () => {
    const plan = ok(await f.post('/membership-plans', { name: 'Auto', priceMinor: '1000', validityDays: 30 }), 201);
    const m = ok(await f.post(`/customers/${f.customerId}/memberships`, { planVersionId: plan.planVersionId, startAt: new Date().toISOString(), paymentMethod: 'cash' }, f.admin, idem()), 201);
    const consent = ok(await f.post(`/memberships/${m.id}/consent`, { providerMandateId: 'mandate-contract' }, f.admin, idem()), 201);
    expect(consent).toMatchObject({ consentedPrice: '1000', planVersionId: plan.planVersionId });
    expectContract('recordRenewalConsent', consent);

    const clock = h.app.get(ClockService);
    const cust = await f.createCustomer('Dues Contract');
    const quote = ok(await f.quote({ stationId: f.stationIds[0]!, startAt: slot(70), customerId: cust }), 201);
    const booked = ok(await f.post('/bookings', { quoteId: quote.quoteId, paymentMethod: 'cash', expectedQuoteTotal: quote.total, amountPaidMinor: '0' }, f.admin, idem()), 201).booking;
    const t0 = new Date(booked.current.startAt);
    clock.freeze(new Date(t0.getTime() + 60_000));
    const ci = ok(await f.post(`/bookings/${booked.id}/check-in`, { actualArrivalAt: new Date(t0.getTime() + 60_000).toISOString(), expectedVersion: booked.version }, f.admin, idem()));
    clock.freeze(new Date(t0.getTime() + 3_600_000));
    ok(await f.post(`/sessions/${ci.session.id}/complete`, { actualEndAt: new Date(t0.getTime() + 3_600_000).toISOString(), expectedVersion: ci.session.version }, f.admin, idem()));
    clock.freeze(null);
    const collected = ok(await f.post(`/customers/${cust}/dues/collect`, { amountMinor: '100' }, f.admin, idem()), 201);
    expect(collected.allocations).toHaveLength(1);
    expectContract('collectCustomerDuesCash', collected);

    const target = f.tenant.users[1]!;
    const reset = ok(await f.post(`/admins/${target.userId}/password-reset`, { reason: 'contract check' }), 201);
    expect(reset.temporaryPassword).toBeTruthy();
    expectContract('resetAdminPassword', reset);
  });

  it('covered a broad set of operations', () => {
    expect(checked.size).toBeGreaterThanOrEqual(40);
  });
});
