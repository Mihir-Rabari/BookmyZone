import type { Type } from '@nestjs/common';
import type { Permission } from '../modules/auth/rbac';
import { bookingInvoiceBundle, voidPaymentResult, cashDueResult, customerDues, documentDetail, collectDuesResult, documentPage, duesPage, invoiceSettings } from './invoice-schemas';
import {
  AttentionCasePageDto, BookingDto, BookingPageDto, CustomerMembershipDto, CustomerMembershipPageDto, LiveFloorDto, MembershipDetailDto,
  MembershipListPageDto, SessionPageDto,
} from './dto/response.dto';
import { MembershipAutopayDto, ReportRunDetailDto, ReportRunPageDto } from './dto/round2.dto';
import {
  anyObject, arr, entity, expectedVersion, isoInstant, localDate, minutes, money, nullable, obj, page, uuid, type Schema,
} from './schemas';

export interface PlannedRoute {
  method: 'GET' | 'POST' | 'PATCH';
  /** Relative to /api/v1/admin unless `absolute` is set. */
  path: string;
  operationId: string;
  summary: string;
  tag: string;
  permission: Permission;
  successStatus?: 200 | 201 | 202;
  request?: Schema;
  response?: Schema;
  /** Extra prose appended to the operation description. */
  description?: string;
  /** Typed response model (class with @ApiProperty). Preferred over `response` for implemented routes. */
  responseDto?: Type<unknown>;
  query?: { name: string; schema: Schema; required?: boolean; description?: string }[];
  /** Financial/booking mutations require an Idempotency-Key header. */
  idempotent?: boolean;
  /** Which later feature delivers the behaviour. */
  plannedIn: 'FEAT-002' | 'FEAT-003' | 'FEAT-004' | 'FEAT-005';
}

const V = 'venues/:venueId';
const cursorQuery = [
  { name: 'cursor', schema: { type: 'string' } },
  { name: 'limit', schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 } },
];

interface Resource {
  slug: string;
  tag: string;
  noun: string;
  read: Permission;
  write: Permission;
  fields: Record<string, Schema>;
  required: string[];
  plannedIn: PlannedRoute['plannedIn'];
  archivable?: boolean;
  /** Read-only response properties (not accepted on create or update). */
  responseOnly?: Record<string, Schema>;
  /** Response properties the service always sets (beyond the create-required ones). */
  alwaysSet?: string[];
}

const RESOURCES: Resource[] = [
  { slug: 'customers', tag: 'customers', noun: 'customer', read: 'customer:read', write: 'customer:write', plannedIn: 'FEAT-002',
    fields: { displayName: { type: 'string', minLength: 1 }, phone: { type: 'string' }, email: { type: 'string', format: 'email' }, notes: { type: 'string' } }, required: ['displayName'],
    responseOnly: {
      totalSpend: { ...money, description: 'Captured payments of the customer (bookings and memberships) less non-failed refunds' },
      bookingCount: { type: 'integer', minimum: 0, description: 'Bookings that were confirmed at some point and are not cancelled or expired (no-shows included)' },
    } },
  { slug: 'station-types', tag: 'stations', noun: 'station type', read: 'catalog:read', write: 'catalog:write', plannedIn: 'FEAT-002',
    fields: { name: { type: 'string', minLength: 1 }, description: { type: 'string' }, active: { type: 'boolean' } }, required: ['name'] },
  { slug: 'stations', tag: 'stations', noun: 'station', read: 'catalog:read', write: 'catalog:write', plannedIn: 'FEAT-002',
    fields: { typeId: uuid, extraTypeIds: arr(uuid), label: { type: 'string', minLength: 1 }, maxPlayers: { type: 'integer', minimum: 1 }, active: { type: 'boolean' }, assetId: uuid }, required: ['typeId', 'label', 'maxPlayers'] },
  { slug: 'games', tag: 'catalog', noun: 'game', read: 'catalog:read', write: 'catalog:write', plannedIn: 'FEAT-002',
    fields: { name: { type: 'string', minLength: 1 }, active: { type: 'boolean' }, pricingMode: { type: 'string', enum: ['free', 'addon', 'own'] }, compatibleStationIds: arr(uuid), compatibleAccessoryIds: arr(uuid) }, required: ['name'] },
  { slug: 'accessories', tag: 'catalog', noun: 'accessory', read: 'catalog:read', write: 'catalog:write', plannedIn: 'FEAT-002',
    fields: { name: { type: 'string', minLength: 1 }, active: { type: 'boolean' }, pricingMode: { type: 'string', enum: ['free', 'addon', 'own'] }, totalQty: { type: 'integer', minimum: 0 }, compatibleStationIds: arr(uuid) }, required: ['name', 'totalQty'] },
  { slug: 'bundles', tag: 'catalog', noun: 'bundle', read: 'catalog:read', write: 'catalog:write', plannedIn: 'FEAT-002',
    fields: { name: { type: 'string', minLength: 1 }, stationIds: arr(uuid), playerCount: { type: 'integer', minimum: 1 }, ratePerHourMinor: { type: 'string', pattern: '^\\d+$' }, halfHourPriceMinor: nullable({ type: 'string', pattern: '^\\d+$' }), allowAccessory: { type: 'boolean' }, active: { type: 'boolean' } },
    required: ['name', 'stationIds', 'playerCount', 'ratePerHourMinor'], alwaysSet: ['halfHourPriceMinor', 'allowAccessory'] },
  { slug: 'asset-categories', tag: 'inventory', noun: 'asset category', read: 'catalog:read', write: 'catalog:write', plannedIn: 'FEAT-002',
    fields: { name: { type: 'string', minLength: 1 }, active: { type: 'boolean' } }, required: ['name'] },
  { slug: 'assets', tag: 'inventory', noun: 'asset', read: 'catalog:read', write: 'catalog:write', plannedIn: 'FEAT-002',
    fields: { categoryId: uuid, name: { type: 'string' }, serial: { type: 'string' }, purchaseDate: localDate, costMinor: { type: 'string', pattern: '^\\d+$' }, warrantyEnd: localDate, condition: { type: 'string' }, status: { type: 'string', enum: ['in_service', 'maintenance', 'retired'] } }, required: ['categoryId', 'name'] },
  { slug: 'maintenance', tag: 'inventory', noun: 'maintenance window', read: 'catalog:read', write: 'catalog:write', plannedIn: 'FEAT-002', archivable: false,
    fields: { stationId: uuid, accessoryId: uuid, assetId: uuid, startAt: isoInstant, endAt: isoInstant, qty: { type: 'integer', minimum: 1 }, reason: { type: 'string' }, status: { type: 'string', enum: ['scheduled', 'active', 'completed', 'cancelled'] } }, required: ['startAt', 'endAt'] },
  { slug: 'membership-plans', tag: 'memberships', noun: 'membership plan', read: 'membership:read', write: 'membership:write', plannedIn: 'FEAT-003',
    fields: { name: { type: 'string' }, isDefault: { type: 'boolean' }, priceMinor: { type: 'string', pattern: '^\\d+$' }, validityDays: { type: 'integer', minimum: 1 }, stackable: { type: 'boolean' }, renewable: { type: 'boolean', description: 'false: the plan version cannot be renewed manually or by autopay (default true)' }, priority: { type: 'integer' }, rules: arr(anyObject('Declarative rule AST (membership-rule-engine.md); each rule may carry an optional `name` (1..120 characters), returned as `name` (null when unset)')) }, required: ['name'],
    responseOnly: {
      active: { type: 'boolean' },
      planVersionId: { ...uuid, description: 'Latest immutable plan version; pass it when selling a membership' },
      versionNo: { type: 'integer', minimum: 1 },
      effectiveAt: isoInstant,
    },
    alwaysSet: ['isDefault', 'priceMinor', 'priority', 'stackable', 'renewable', 'rules', 'planVersionId', 'versionNo', 'effectiveAt', 'active'] },
  { slug: 'loyalty-programs', tag: 'loyalty', noun: 'loyalty program', read: 'loyalty:read', write: 'loyalty:write', plannedIn: 'FEAT-003',
    fields: { name: { type: 'string' }, thresholdMinutes: minutes, rewardMinutes: minutes, periodDays: { type: 'integer', minimum: 1 }, expiryDays: { type: 'integer', minimum: 1 }, repeatable: { type: 'boolean' }, predicate: anyObject('Eligibility predicate AST'), coverage: anyObject('Per game/accessory coverage') }, required: ['name', 'thresholdMinutes', 'rewardMinutes', 'periodDays', 'expiryDays'],
    responseOnly: { active: { type: 'boolean' }, programVersionId: { ...uuid, description: 'Latest immutable program version' }, versionNo: { type: 'integer', minimum: 1 }, effectiveAt: isoInstant } },
  { slug: 'expenses', tag: 'finance', noun: 'expense', read: 'finance:read', write: 'expense:write', plannedIn: 'FEAT-003', archivable: false,
    fields: { category: { type: 'string' }, businessDate: localDate, amount: money, method: { type: 'string', enum: ['cash', 'upi', 'razorpay'] }, receiptRef: { type: 'string' } }, required: ['category', 'businessDate', 'amount', 'method'],
    responseOnly: { reversalOfId: { ...nullable(uuid), description: 'Expense this row reverses (null for ordinary expenses)' } }, alwaysSet: ['reversalOfId'] },
];

function crud(r: Resource): PlannedRoute[] {
  const base = `${V}/${r.slug}`;
  const camel = r.slug.replace(/-(\w)/g, (_m, c: string) => c.toUpperCase());
  const Pascal = camel.charAt(0).toUpperCase() + camel.slice(1);
  const item = entity({ ...r.fields, ...r.responseOnly }, [...r.required, ...(r.alwaysSet ?? [])], r.archivable !== false);
  const routes: PlannedRoute[] = [
    { method: 'GET', path: base, operationId: `list${Pascal}`, summary: `List ${r.noun}s`, tag: r.tag, permission: r.read, plannedIn: r.plannedIn, response: page(item),
      query: [{ name: 'q', schema: { type: 'string' } }, { name: 'status', schema: { type: 'string', enum: ['active', 'archived', 'all'] } }, ...cursorQuery] },
    { method: 'POST', path: base, operationId: `create${Pascal}`, summary: `Create ${r.noun}`, tag: r.tag, permission: r.write, plannedIn: r.plannedIn, successStatus: 201, request: obj(r.fields, r.required), response: item },
    { method: 'GET', path: `${base}/:id`, operationId: `get${Pascal}`, summary: `Get ${r.noun}`, tag: r.tag, permission: r.read, plannedIn: r.plannedIn, response: item },
    { method: 'PATCH', path: `${base}/:id`, operationId: `update${Pascal}`, summary: `Update ${r.noun} (allowlisted fields, optimistic concurrency)`, tag: r.tag, permission: r.write, plannedIn: r.plannedIn,
      request: obj({ expectedVersion, ...r.fields }, ['expectedVersion']), response: item },
  ];
  if (r.archivable !== false) {
    routes.push(
      { method: 'POST', path: `${base}/:id/archive`, operationId: `archive${Pascal}`, summary: `Archive ${r.noun} after conflict preview`, tag: r.tag, permission: r.write, plannedIn: r.plannedIn,
        request: obj({ expectedVersion, reason: { type: 'string' } }, ['expectedVersion']), response: item },
      { method: 'POST', path: `${base}/:id/restore`, operationId: `restore${Pascal}`, summary: `Restore ${r.noun} (revalidates uniqueness and compatibility)`, tag: r.tag, permission: r.write, plannedIn: r.plannedIn,
        request: obj({ expectedVersion }, ['expectedVersion']), response: item },
    );
  }
  return routes;
}

const slot = obj({ stationId: uuid, startAt: isoInstant, endAt: isoInstant, status: { type: 'string', enum: ['full', 'partial', 'unavailable'] }, availableMinutes: { type: 'integer' }, reasons: arr({ type: 'string' }) });
/** Reference to the BookingDto component (registered by every route that returns a booking model). */
const bookingRef: Schema = { $ref: '#/components/schemas/BookingDto' };
const lineItem = obj({ kind: { type: 'string' }, description: { type: 'string' }, paidMinutes: { type: 'integer' }, rewardMinutes: { type: 'integer' }, includedMinutes: { type: 'integer', description: 'Minutes covered by the included membership allowance' }, amount: money, discount: money });
const quote = obj({ quoteId: uuid, expiresAt: isoInstant, lines: arr(lineItem), total: money, eligibleBenefits: arr(anyObject('Benefit preview')), policyVersions: anyObject('Policy version ids used') });

const poolFields = { name: { type: 'string', minLength: 1 }, thresholdHours: { type: 'number', exclusiveMinimum: 0 }, rewardHours: { type: 'number', exclusiveMinimum: 0 }, repeatsPerMonth: nullable({ type: 'integer', minimum: 1 }), expiryDays: { type: 'integer', minimum: 1 }, excludedStationTypeIds: arr(uuid), excludedAccessoryIds: arr(uuid), includedStationTypeIds: arr(uuid), includedGameIds: arr(uuid), excludedGameIds: arr(uuid), includedAccessoryIds: arr(uuid), minPlayers: { type: 'integer', minimum: 1 }, maxPlayers: nullable({ type: 'integer', minimum: 1 }), priority: { type: 'integer', minimum: 1, maximum: 1000, description: 'Where several pools match one booking the highest priority earns; equal priorities may not overlap' }, active: { type: 'boolean' } } as Record<string, Schema>;
const poolItem = entity(poolFields, ['name', 'thresholdHours', 'rewardHours', 'repeatsPerMonth', 'expiryDays', 'excludedStationTypeIds', 'excludedAccessoryIds', 'includedStationTypeIds', 'includedGameIds', 'excludedGameIds', 'includedAccessoryIds', 'minPlayers', 'maxPlayers', 'priority', 'active'], false);
const poolRoutes: PlannedRoute[] = [
  { method: 'GET', path: `${V}/loyalty/pools`, operationId: 'listLoyaltyPools', summary: 'List loyalty pools', tag: 'loyalty', permission: 'loyalty:read', plannedIn: 'FEAT-002', response: obj({ items: arr(poolItem) }) },
  { method: 'POST', path: `${V}/loyalty/pools`, operationId: 'createLoyaltyPool', summary: 'Create a loyalty pool (hours count only in the pool; free hours are usable only in it)', tag: 'loyalty', permission: 'loyalty:write', plannedIn: 'FEAT-002', successStatus: 201,
    request: obj(poolFields, ['name', 'thresholdHours', 'rewardHours']), response: poolItem },
  { method: 'PATCH', path: `${V}/loyalty/pools/:id`, operationId: 'updateLoyaltyPool', summary: 'Update a loyalty pool (optimistic concurrency)', tag: 'loyalty', permission: 'loyalty:write', plannedIn: 'FEAT-002',
    request: obj({ expectedVersion, ...poolFields }, ['expectedVersion']), response: poolItem },
  { method: 'POST', path: `${V}/loyalty/pools/preview`, operationId: 'previewLoyaltyPool', summary: 'Preview a loyalty draft: which other loyalties it overlaps and who earns where they meet (writes nothing)', tag: 'loyalty', permission: 'loyalty:read', plannedIn: 'FEAT-002', successStatus: 200,
    request: obj({ id: uuid, ...poolFields }), response: anyObject('Overlaps with the resolution of each and whether saving is blocked') },
  { method: 'GET', path: `${V}/loyalty/pools/:id/impact`, operationId: 'getLoyaltyPoolImpact', summary: 'What archiving or changing a loyalty touches: progress this month and free hours already earned', tag: 'loyalty', permission: 'loyalty:read', plannedIn: 'FEAT-002', response: anyObject('Customers with progress, free hours held and bookings holding them') },
  { method: 'POST', path: `${V}/loyalty/pools/:id/archive`, operationId: 'archiveLoyaltyPool', summary: 'Archive a loyalty pool (stops earning; free hours already earned stay redeemable until they expire)', tag: 'loyalty', permission: 'loyalty:write', plannedIn: 'FEAT-002', successStatus: 200,
    request: obj({ expectedVersion, reason: { type: 'string' } }, ['expectedVersion']), response: poolItem },
];

const bookingRoutes: PlannedRoute[] = [
  ...poolRoutes,
  { method: 'POST', path: `${V}/availability/search`, operationId: 'searchAvailability', summary: 'Availability search (display only, never an allocation)', tag: 'bookings', permission: 'booking:read', plannedIn: 'FEAT-002', successStatus: 200,
    request: obj({ stationId: uuid, bundleId: uuid, stationTypeId: uuid, players: { type: 'integer', minimum: 1 }, gameId: uuid, accessoryId: uuid, from: isoInstant, to: isoInstant, durationMinutes: minutes }, ['from', 'to', 'durationMinutes']),
    response: obj({ slots: arr(slot) }) },
  { method: 'POST', path: `${V}/stations/free-search`, operationId: 'searchFreeStations', summary: 'Stations free for the whole interval (one call; use it to hide booked stations in a station dropdown)', tag: 'bookings', permission: 'booking:read', plannedIn: 'FEAT-002', successStatus: 200,
    description: 'Display only, never an allocation. A station is listed only when no booking, hold or maintenance overlaps [startAt, startAt+durationMinutes), the interval is inside opening hours and any requested accessory has stock.',
    request: obj({ startAt: isoInstant, durationMinutes: minutes, stationTypeId: uuid, players: { type: 'integer', minimum: 1 }, gameId: uuid, accessoryId: uuid }, ['startAt', 'durationMinutes']),
    response: obj({ startAt: isoInstant, endAt: isoInstant, reason: nullable({ type: 'string', description: 'outside_hours or accessory_unavailable when the list is empty for that reason' }), stations: arr(obj({ stationId: uuid, label: { type: 'string' }, extraTypeIds: arr(uuid), typeId: uuid, maxPlayers: { type: 'integer' } })), bundles: arr(obj({ kind: { type: 'string', enum: ['bundle'] }, id: uuid, name: { type: 'string' }, stationIds: arr(uuid), playerCount: { type: 'integer' }, ratePerHourMinor: { type: 'string' }, halfHourPriceMinor: nullable({ type: 'string' }) })) }) },
  { method: 'POST', path: `${V}/quotes`, operationId: 'createQuote', summary: 'Create an immutable itemized quote', tag: 'bookings', permission: 'booking:write', plannedIn: 'FEAT-002', successStatus: 201,
    request: obj({ customerId: uuid, stationId: uuid, bundleId: uuid, players: { type: 'integer', minimum: 1 }, gameId: uuid, gameChoice: { type: 'string', enum: ['other'], description: "'Other / switch during session': satisfies the venue's require-game setting with no gameId, priced at the plain station rate. Not together with gameId." }, accessoryId: uuid, accessoryIds: arr(uuid), startAt: isoInstant, durationMinutes: minutes, walkIn: { type: 'boolean', description: 'Staff walk-in: skips online lead time and slot alignment' }, rewardSelection: anyObject('Optional reward reservation selection (FEAT-003)') }, ['customerId', 'players', 'startAt', 'durationMinutes']),
    description: 'Exactly one of stationId or bundleId. accessoryIds (at most the venue maxAccessoriesPerBooking) takes precedence over accessoryId.',
    response: quote },
  { method: 'POST', path: `${V}/quotes/:id/hold`, operationId: 'holdQuote', summary: 'Hold the quote\'s station and slot while the person is on the checkout screen', tag: 'bookings', permission: 'booking:write', plannedIn: 'FEAT-002', successStatus: 200,
    description: 'A quote on its own holds nothing. The hold lasts the hold policy window (default 7 minutes), blocks other customers from the slot, and replaces the customer\'s previous hold. 409 STATION_CONFLICT when the slot is booked or held by someone else.',
    response: obj({ quoteId: uuid, holdId: uuid, expiresAt: isoInstant }) },
  { method: 'POST', path: `${V}/quotes/:id/release-hold`, operationId: 'releaseQuoteHold', summary: 'Release the checkout hold of a quote (idempotent)', tag: 'bookings', permission: 'booking:write', plannedIn: 'FEAT-002', successStatus: 200,
    request: obj({ holdId: uuid }),
    response: obj({ quoteId: uuid, released: { type: 'boolean' } }) },
  { method: 'POST', path: `${V}/bookings`, operationId: 'createBooking', summary: 'Create booking from a quote (atomic revalidation and allocation)', tag: 'bookings', permission: 'booking:write', plannedIn: 'FEAT-002', successStatus: 201, idempotent: true,
    request: obj({ quoteId: uuid, paymentMethod: { type: 'string', enum: ['cash', 'upi', 'razorpay'] }, expectedQuoteTotal: money, walkIn: { type: 'boolean' }, amountPaidMinor: { type: 'string', pattern: '^\\d+$', description: 'Cash only: amount taken now, at most the total; the rest becomes a due. Omitted = full total.' }, utr: { type: 'string', pattern: '^[A-Za-z0-9]{6,30}$', description: 'UPI desk bookings only: the bank reference. The payment is confirmed at create and no confirmation case is opened.' }, note: { type: 'string' } }, ['quoteId', 'paymentMethod', 'expectedQuoteTotal']),
    response: obj({ booking: bookingRef, hold: nullable(anyObject('Present when payment is pending, otherwise null')), paymentOrder: nullable(anyObject('Present for gateway payments, otherwise null')) }) },
  { method: 'POST', path: `${V}/bookings/:id/confirm-payment`, operationId: 'confirmBookingPayment', summary: 'Confirm a manual UPI payment (UTR mandatory) and confirm the booking', tag: 'payments', permission: 'payment:record', plannedIn: 'FEAT-003', successStatus: 200, idempotent: true,
    description: 'Only for pending_payment bookings. Records a captured UPI payment for the quote total, confirms the booking, issues invoice and receipt, and resolves the payment_confirmation attention case. For method upi a missing or malformed utr answers 400 INVALID_INPUT; a UTR already used in the venue answers 409 DUPLICATE_UTR. Replaying the same UTR on an already confirmed booking returns the booking with replayed=true.',
    request: obj({ expectedVersion, utr: { type: 'string', minLength: 6, maxLength: 30, pattern: '^[A-Za-z0-9]{6,30}$', description: 'Bank reference (UTR) of the UPI transfer; trimmed and stored upper case' }, note: { type: 'string', maxLength: 500 }, method: { type: 'string', enum: ['upi', 'cash'], description: 'upi (default) needs the utr. cash approves a customer pay-at-venue booking; no utr.' }, amountPaidMinor: { type: 'string', pattern: '^\\d+$', description: 'Cash only: amount collected now (default 0, the rest stays due)' } }, ['expectedVersion']),
    response: obj({ booking: bookingRef, paymentId: nullable(uuid), replayed: { type: 'boolean' }, outcome: { type: 'string', enum: ['confirmed', 'recorded_released'], description: 'recorded_released: a late UTR for an expired or cancelled booking whose stations are gone; the payment is recorded and a payment_for_released_booking attention case asks staff to rebook or refund' } }) },
  { method: 'GET', path: `${V}/bookings`, operationId: 'listBookings', summary: 'List bookings', tag: 'bookings', permission: 'booking:read', plannedIn: 'FEAT-002', responseDto: BookingPageDto,
    query: [{ name: 'from', schema: isoInstant }, { name: 'to', schema: isoInstant }, { name: 'state', schema: { type: 'string' } }, { name: 'customerId', schema: uuid }, { name: 'stationId', schema: uuid }, ...cursorQuery] },
  { method: 'GET', path: `${V}/bookings/:id`, operationId: 'getBooking', summary: 'Booking detail with permitted actions', tag: 'bookings', permission: 'booking:read', plannedIn: 'FEAT-002', responseDto: BookingDto },
  { method: 'POST', path: `${V}/bookings/:id/check-in`, operationId: 'checkInBooking', summary: 'Check in (idempotent; serialized with show-up expiry)', tag: 'sessions', permission: 'session:write', plannedIn: 'FEAT-002', idempotent: true,
    request: obj({ actualArrivalAt: isoInstant, expectedVersion, reason: { type: 'string' }, code: { type: 'string', pattern: '^\\d{6}$', description: 'The six digit code the customer sees in their BookMyZone app (booking.requiresCheckinCode; every booking except walk-ins has one). Five wrong codes lock the check-in.' } }, ['actualArrivalAt', 'expectedVersion']), response: anyObject('Booking and session, or attention conflict') },
  { method: 'POST', path: `${V}/bookings/:id/shift-search`, operationId: 'searchBookingShift', summary: 'Search later full-duration slots (no state change)', tag: 'bookings', permission: 'booking:read', plannedIn: 'FEAT-002', successStatus: 200,
    request: obj({ from: isoInstant, to: isoInstant }, ['from', 'to']), response: obj({ originalDurationMinutes: minutes, slots: arr(slot) }) },
  { method: 'POST', path: `${V}/bookings/:id/shift`, operationId: 'shiftBooking', summary: 'Confirm the single allowed manual shift', tag: 'bookings', permission: 'booking:write', plannedIn: 'FEAT-002', idempotent: true,
    request: obj({ startAt: isoInstant, expectedVersion, reason: { type: 'string', maxLength: 500 } }, ['startAt', 'expectedVersion']), response: obj({ booking: bookingRef, shiftUid: uuid }) },
  { method: 'POST', path: `${V}/bookings/:id/adjust-arrival`, operationId: 'adjustBookingArrival', summary: 'Grant full original duration from actual late arrival (does not consume shift allowance)', tag: 'bookings', permission: 'booking:write', plannedIn: 'FEAT-002', idempotent: true,
    request: obj({ actualArrivalAt: isoInstant, expectedVersion, reason: { type: 'string', maxLength: 500 } }, ['actualArrivalAt', 'expectedVersion']), response: bookingRef },
  { method: 'POST', path: `${V}/bookings/:id/cancel-preview`, operationId: 'previewBookingCancellation', summary: 'Preview refund, fee and reward impact', tag: 'bookings', permission: 'booking:read', plannedIn: 'FEAT-002', successStatus: 200,
    request: obj({ reason: { type: 'string' } }), response: obj({ previewId: uuid, fee: money, refund: money, captured: { ...money, description: 'Amount captured for the booking before this cancellation' }, expiresAt: isoInstant, rewardImpact: anyObject('Reward release/forfeiture'), includedImpact: obj({ restoredOnCancel: arr(anyObject('Reserved included-allowance usage restored on cancellation')) }) }, ['previewId', 'fee', 'refund', 'captured', 'expiresAt', 'rewardImpact', 'includedImpact']) },
  { method: 'POST', path: `${V}/bookings/:id/cancel`, operationId: 'cancelBooking', summary: 'Cancel booking using a preview', tag: 'bookings', permission: 'booking:write', plannedIn: 'FEAT-002', idempotent: true,
    request: obj({ expectedVersion, previewId: uuid, reason: { type: 'string', maxLength: 500 } }, ['expectedVersion', 'previewId']), response: anyObject('Booking and refund state') },
  { method: 'POST', path: `${V}/bookings/:id/no-show`, operationId: 'confirmBookingNoShow', summary: 'Admin-confirmed no-show (payment forfeited, reserved reward forfeited)', tag: 'bookings', permission: 'booking:write', plannedIn: 'FEAT-002', idempotent: true,
    request: obj({ expectedVersion, reason: { type: 'string', maxLength: 500 } }, ['expectedVersion']), response: anyObject('Booking and forfeiture') },
  { method: 'POST', path: `${V}/sessions/:id/complete`, operationId: 'completeSession', summary: 'Complete session (idempotent; the booked amount is kept unless an early-end settlement is chosen; no overtime charge)', tag: 'sessions', permission: 'session:write', plannedIn: 'FEAT-002', idempotent: true,
    description: 'settlement: keep_full (default, the full amount stays), credit_unused (the unused minutes are credited: a negative booking charge and a credit note, the amount owed shrinks) or refund_unused (the credit plus a refund of what was paid, through the normal refund path; needs the refund permission and a recent two-factor check). The unused minutes are the whole minutes left in the booked window when the session ends; the credit is the proportional share of what was billed for the booked time, rounded down to the paisa. Reward and included-membership minutes stay consumed (gap).',
    request: obj({ actualEndAt: isoInstant, expectedVersion, settlement: { type: 'string', enum: ['keep_full', 'credit_unused', 'refund_unused'], default: 'keep_full' }, reason: { type: 'string', maxLength: 500 } }, ['actualEndAt', 'expectedVersion']), response: anyObject('Session, booking, ledger outcome and the settlement (null for keep_full)') },
  { method: 'POST', path: `${V}/sessions/:id/end-preview`, operationId: 'previewSessionEnd', summary: 'Preview ending a running session at a time: played and unused minutes and the credit and refund of each settlement option (no state change)', tag: 'sessions', permission: 'booking:read', plannedIn: 'FEAT-002', successStatus: 200,
    request: obj({ actualEndAt: isoInstant }, ['actualEndAt']),
    response: obj({ sessionId: uuid, bookingId: uuid, actualEndAt: isoInstant, reservedMinutes: minutes, playedMinutes: { type: 'integer' }, unusedMinutes: { type: 'integer' }, billed: money, paid: money, options: arr(obj({ settlement: { type: 'string', enum: ['keep_full', 'credit_unused', 'refund_unused'] }, credit: money, refund: money, billedAfter: money }, ['settlement', 'credit', 'refund', 'billedAfter'])) }, ['sessionId', 'bookingId', 'actualEndAt', 'reservedMinutes', 'playedMinutes', 'unusedMinutes', 'billed', 'paid', 'options']) },
  { method: 'POST', path: `${V}/sessions/:id/extend-preview`, operationId: 'previewSessionExtension', summary: 'Preview extending a running session: price, the time the station is free until and the longest possible extension (no state change)', tag: 'sessions', permission: 'booking:read', plannedIn: 'FEAT-002', successStatus: 200,
    request: obj({ minutes: { type: 'integer', minimum: 1, maximum: 720 } }),
    response: obj({ sessionId: uuid, bookingId: uuid, currentEndAt: isoInstant, newEndAt: nullable(isoInstant), minutes: nullable({ type: 'integer' }), stepMinutes: { type: 'integer' }, minMinutes: { type: 'integer' }, maxMinutes: { type: 'integer' }, limitedBy: { type: 'string' }, allowedMinutes: arr({ type: 'integer' }), freeUntil: nullable(isoInstant), price: nullable(money), lines: arr(anyObject('Priced line, after the membership benefits')), benefits: nullable(anyObject('Membership benefits applied to the extra time: listPrice (tariff), membershipDiscount, includedMinutes covered by the membership; price is what is charged')), available: { type: 'boolean' }, conflict: nullable(anyObject('Why the requested minutes cannot be extended (code, message, details)')) }, ['sessionId', 'bookingId', 'currentEndAt', 'stepMinutes', 'minMinutes', 'maxMinutes', 'allowedMinutes', 'freeUntil', 'price', 'available', 'conflict']) },
  { method: 'POST', path: `${V}/sessions/:id/extend`, operationId: 'extendSession', summary: 'Extend a running session (idempotent): the extra minutes (at least 30, in steps of 30) are priced at the current tariff, less the membership benefits, and added to the booking as a charge with a supplementary invoice', tag: 'sessions', permission: 'session:write', plannedIn: 'FEAT-002', idempotent: true,
    description: 'Live sessions only. An extension is at least 30 minutes and a whole number of 30-minute steps (400 INVALID_INPUT otherwise, details.allowedMinutes lists what is possible now). Every station of a bundle, accessory stock, other customers\' checkout holds, opening hours and the venue maximum duration are checked from the current end; a blocked extension answers 409 STATION_CONFLICT (details.freeUntil, details.maxMinutes) and changes nothing. If the session is already past its end, minutes must cover the time up to now. The extra time gets the membership benefits of the customer the way a booking does: the discount rules of the memberships covering the extension window, then included membership minutes or sessions (a session allowance that covers the booking covers its extension at no further cost); the charge is the net amount (it may be zero) and the included minutes join the reservation of the booking, consumed once when the session completes. Loyalty reward minutes are not applied to extensions.',
    request: obj({ minutes: { type: 'integer', minimum: 30, maximum: 720, multipleOf: 30 }, expectedVersion, reason: { type: 'string', maxLength: 500 } }, ['minutes', 'expectedVersion']), response: anyObject('Booking, session and the charge (minutes, amount, new end, supplementary invoice)') },
  { method: 'POST', path: `${V}/sessions/:id/change-game-preview`, operationId: 'previewSessionGameChange', summary: 'Preview changing the game of a running session: old and new game and the rate difference for the time still ahead (no state change)', tag: 'sessions', permission: 'booking:read', plannedIn: 'FEAT-002', successStatus: 200,
    request: obj({ gameId: uuid, gameChoice: { type: 'string', enum: ['other'] }, otherGameName: { type: 'string', maxLength: 80 } }),
    response: obj({ sessionId: uuid, bookingId: uuid, from: anyObject('Current game: kind game|other|none, id, name'), to: anyObject('New game: kind game|other, id, name'), remainingMinutes: { type: 'integer' }, pricedMinutes: { type: 'integer' }, fromPrice: money, toPrice: money, difference: money, documentKind: nullable({ type: 'string', enum: ['supplementary_invoice', 'credit_note'] }) }, ['sessionId', 'bookingId', 'from', 'to', 'remainingMinutes', 'pricedMinutes', 'fromPrice', 'toPrice', 'difference', 'documentKind']) },
  { method: 'POST', path: `${V}/sessions/:id/change-game`, operationId: 'changeSessionGame', summary: 'Change the game of a running session (idempotent): the rate difference for the time still ahead is billed through the booking charges ledger', tag: 'sessions', permission: 'session:write', plannedIn: 'FEAT-002', idempotent: true,
    description: 'Live sessions only (422 INVALID_TRANSITION otherwise). Send gameId, or gameChoice "other" (optionally with otherGameName): "Other" is priced at the plain station rate. The game must be playable on the station (422 INCOMPATIBLE_GAME) and different from the current one (400 INVALID_INPUT). Minutes already played keep the old game rate; the booked time still ahead (rounded up to 30 minute steps) is priced for the new and the old game at the current tariff and the difference is written as a game_change charge: positive gets a supplementary invoice, negative a credit note, zero changes the game only (charge null). The reason is optional. The previous game is kept in the charge provenance and the audit event.',
    request: obj({ gameId: uuid, gameChoice: { type: 'string', enum: ['other'] }, otherGameName: { type: 'string', maxLength: 80 }, expectedVersion, reason: { type: 'string', maxLength: 500 } }, ['expectedVersion']), response: anyObject('Booking, session, the change (from, to) and the charge (null when the rate is the same)') },
  { method: 'GET', path: `${V}/holds`, operationId: 'listBookingHolds', summary: 'List active holds: checkout holds (a customer who reached checkout, no booking yet; kind=checkout, bookingId null, id is the quote) and the held slots of pending-payment bookings (kind=booking)', tag: 'bookings', permission: 'booking:read', plannedIn: 'FEAT-002', response: obj({ items: arr(anyObject('Hold')), nextCursor: { type: ['string', 'null'] }, serverNow: { ...isoInstant, description: 'Server time of the read; hold countdowns are measured against it' } }, ['items', 'nextCursor', 'serverNow']),
    query: [...cursorQuery, { name: 'kind', schema: { type: 'string', enum: ['booking', 'checkout'] }, description: 'Only one kind. Without it the first page lists the checkout holds first, then the booking holds' }] },
  { method: 'POST', path: `${V}/holds/:id/release`, operationId: 'releaseBookingHold', summary: 'Release an active hold', tag: 'bookings', permission: 'booking:write', plannedIn: 'FEAT-002', idempotent: true,
    request: obj({ expectedVersion }, ['expectedVersion']), response: anyObject('Hold') },
  { method: 'GET', path: `${V}/attention`, operationId: 'listAttentionCases', summary: 'List attention cases', tag: 'attention', permission: 'attention:read', plannedIn: 'FEAT-002', responseDto: AttentionCasePageDto,
    query: [{ name: 'state', schema: { type: 'string', enum: ['open', 'resolved'] } }, { name: 'kind', schema: { type: 'string' } }, ...cursorQuery] },
  { method: 'POST', path: `${V}/attention/:id/resolve`, operationId: 'resolveAttentionCase', summary: 'Resolve an attention case with an explicit action', tag: 'attention', permission: 'attention:write', plannedIn: 'FEAT-002', idempotent: true,
    request: obj({ action: { type: 'string', enum: ['correct_checkin', 'shift', 'wait', 'cancel_refund', 'confirm_no_show', 'dismiss'] }, reason: { type: 'string', maxLength: 500 }, expectedVersion, actionPayload: anyObject('Action specific payload') }, ['action', 'expectedVersion']),
    response: anyObject('Case and resulting entity') },
  { method: 'GET', path: `${V}/sessions`, operationId: 'listSessions', summary: 'List sessions (venue scoped, newest first)', tag: 'sessions', permission: 'booking:read', plannedIn: 'FEAT-005', responseDto: SessionPageDto,
    description: 'Filters combine with AND. `date` is the venue-local business date of the session start (arrival when not started).',
    query: [
      { name: 'status', schema: { type: 'string', enum: ['live', 'completed'] }, description: 'Session state' },
      { name: 'stationId', schema: uuid, description: 'Station of the booking' },
      { name: 'bookingId', schema: uuid },
      { name: 'date', schema: localDate },
      ...cursorQuery,
    ] },
  { method: 'GET', path: `${V}/live-floor`, operationId: 'getLiveFloor', summary: 'Live floor: allocation status, sessions and attention shown separately', tag: 'operations', permission: 'booking:read', plannedIn: 'FEAT-002', responseDto: LiveFloorDto,
    query: [{ name: 'at', schema: isoInstant }] },
  { method: 'GET', path: `${V}/calendar`, operationId: 'getCalendar', summary: 'Unified calendar events (range bounded to 366 days)', tag: 'operations', permission: 'booking:read', plannedIn: 'FEAT-003',
    response: obj({ events: arr(obj({ id: { type: 'string', pattern: '^(booking|maintenance):[0-9a-f-]{36}$', description: 'Calendar event id: `<type>:<entityId>`' }, type: { type: 'string', enum: ['booking', 'maintenance'] }, start: isoInstant, end: isoInstant, resourceId: { ...nullable(uuid), description: 'Station id; null for maintenance not tied to a station' }, status: { type: 'string' }, entityId: { ...uuid, description: 'Id of the booking or maintenance window' } }, ['id', 'type', 'start', 'end', 'resourceId', 'status', 'entityId'])) }, ['events']),
    query: [{ name: 'from', schema: isoInstant, required: true }, { name: 'to', schema: isoInstant, required: true }, { name: 'types', schema: { type: 'string' } }, { name: 'stationIds', schema: { type: 'string' } }] },
];

const configVersion: Schema = { type: 'integer', minimum: 0, description: 'Latest published versionNo (0 when nothing is published yet)' };

const configRoutes: PlannedRoute[] = ['policies', 'pricing', 'schedule'].flatMap((slug): PlannedRoute[] => {
  const P = slug.charAt(0).toUpperCase() + slug.slice(1);
  return [
    { method: 'GET', path: `${V}/${slug}`, operationId: `get${P}`, summary: `Current and historical ${slug} versions`, tag: 'configuration', permission: 'config:read', plannedIn: 'FEAT-002', response: anyObject('Versions') },
    { method: 'POST', path: `${V}/${slug}/preview`, operationId: `preview${P}Change`, summary: `Preview a ${slug} change: affected booking ids and validation errors`, tag: 'configuration', permission: 'config:read', plannedIn: 'FEAT-002', successStatus: 200,
      request: anyObject('Candidate configuration'), response: obj({ affectedBookingIds: arr(uuid), validationErrors: arr(anyObject('Field error')) }) },
    { method: 'POST', path: `${V}/${slug}/versions`, operationId: `publish${P}Version`, summary: `Publish a new immutable ${slug} version (step-up required)`, tag: 'configuration', permission: 'config:write', plannedIn: 'FEAT-002', successStatus: 201, idempotent: true,
      request: obj({ expectedVersion: configVersion, payload: anyObject('Validated configuration'), effectiveAt: isoInstant, resolution: anyObject('Explicit resolution of conflicting bookings') }, ['expectedVersion', 'payload']), response: anyObject('Published version') },
  ];
});

const memberRoutes: PlannedRoute[] = [
  { method: 'GET', path: `${V}/customers/:id/memberships`, operationId: 'listCustomerMemberships', summary: 'Customer memberships', tag: 'memberships', permission: 'membership:read', plannedIn: 'FEAT-003', responseDto: CustomerMembershipPageDto, query: cursorQuery },
  { method: 'GET', path: `${V}/memberships`, operationId: 'listMemberships', summary: 'List customer memberships for the venue', tag: 'memberships', permission: 'membership:read', plannedIn: 'FEAT-005', responseDto: MembershipListPageDto,
    description: 'Filters combine with AND. `status` is the derived state (upcoming, active, expired, cancelled, pending_payment). `expiringWithinDays` lists active terms ending within that many days.',
    query: [
      { name: 'status', schema: { type: 'string', enum: ['upcoming', 'active', 'expired', 'cancelled', 'pending_payment'] } },
      { name: 'planId', schema: uuid },
      { name: 'customerId', schema: uuid },
      { name: 'expiringWithinDays', schema: { type: 'integer', minimum: 1, maximum: 366 } },
      ...cursorQuery,
    ] },
  { method: 'GET', path: `${V}/memberships/:id`, operationId: 'getMembership', summary: 'Membership detail with plan snapshot, benefit usage and autopay consent', tag: 'memberships', permission: 'membership:read', plannedIn: 'FEAT-005', responseDto: MembershipDetailDto },
  { method: 'POST', path: `${V}/customers/:id/memberships`, operationId: 'createCustomerMembership', summary: 'Sell/assign a membership', tag: 'memberships', permission: 'membership:write', plannedIn: 'FEAT-003', successStatus: 201, idempotent: true,
    request: obj({ planVersionId: uuid, startAt: isoInstant, paymentMethod: { type: 'string', enum: ['cash', 'upi', 'razorpay'] } }, ['planVersionId', 'startAt', 'paymentMethod']), responseDto: CustomerMembershipDto },
  { method: 'GET', path: `${V}/customers/:id/rewards`, operationId: 'listCustomerRewards', summary: 'Reward grants and balances', tag: 'loyalty', permission: 'loyalty:read', plannedIn: 'FEAT-003', response: anyObject('Grants and balances') },
  { method: 'POST', path: `${V}/customers/:id/rewards/adjust`, operationId: 'adjustCustomerRewards', summary: 'Manual reward adjustment (append-only ledger entry, never below zero)', tag: 'loyalty', permission: 'loyalty:write', plannedIn: 'FEAT-003', idempotent: true, successStatus: 201,
    request: obj({ grantId: uuid, minutesDelta: { type: 'integer', description: 'Non-zero signed minutes' }, reason: { type: 'string', maxLength: 500 } }, ['grantId', 'minutesDelta']), response: anyObject('Applied flag and resulting grant balance') },
  { method: 'GET', path: `${V}/customers/:id/ledger`, operationId: 'listCustomerLedger', summary: 'Benefit ledger (append-only)', tag: 'loyalty', permission: 'loyalty:read', plannedIn: 'FEAT-003', response: page(anyObject('Ledger entry')), query: cursorQuery },
  { method: 'POST', path: `${V}/memberships/:id/renew`, operationId: 'renewMembership', summary: 'Renew membership (new term on the latest plan version; cash by default)', tag: 'memberships', permission: 'membership:write', plannedIn: 'FEAT-003', idempotent: true, successStatus: 201, request: obj({ expectedVersion, paymentMethod: { type: 'string', enum: ['cash', 'upi', 'razorpay'] } }, ['expectedVersion']), responseDto: CustomerMembershipDto },
  { method: 'POST', path: `${V}/memberships/:id/cancel-renewal`, operationId: 'cancelMembershipRenewal', summary: 'Cancel future renewal (paid term continues)', tag: 'memberships', permission: 'membership:write', plannedIn: 'FEAT-003', request: obj({ expectedVersion }, ['expectedVersion']), responseDto: CustomerMembershipDto },
  { method: 'GET', path: `${V}/memberships/:id/autopay`, operationId: 'listMembershipAutopayCharges', summary: 'Autopay status and renewal charge attempts of a membership (U-3 default pending owner confirmation)', tag: 'memberships', permission: 'membership:read', plannedIn: 'FEAT-003',
    responseDto: MembershipAutopayDto },
  { method: 'POST', path: `${V}/memberships/:id/consent`, operationId: 'recordRenewalConsent', summary: 'Record or revoke renewal consent (provider mandate required)', tag: 'memberships', permission: 'membership:write', plannedIn: 'FEAT-003', successStatus: 201, idempotent: true,
    request: obj({ providerMandateId: { type: 'string' }, scope: { type: 'string', description: 'Default membership_renewal' }, evidenceRef: { type: 'string', description: 'Optional; defaults to the recording admin' }, acknowledgedPriceMinor: { type: 'string', description: 'Renewal price the customer saw; rejected if it differs from the current plan price' }, revoke: { type: 'boolean' } }, ['providerMandateId']), response: anyObject('Consent') },
  { method: 'POST', path: `${V}/memberships/:id/confirm-upi`, operationId: 'confirmMembershipUpi', summary: 'Confirm a manual UPI payment for a pending membership (UTR mandatory)', tag: 'memberships', permission: 'payment:record', plannedIn: 'FEAT-003', successStatus: 200, idempotent: true,
    description: 'Only for pending_payment memberships sold with paymentMethod upi. Records a captured UPI payment, activates the term and resolves the membership_upi_unconfirmed attention case. A UTR already used in the venue (bookings or memberships) answers 409 DUPLICATE_UTR.',
    request: obj({ utr: { type: 'string', minLength: 6, maxLength: 30, pattern: '^[A-Za-z0-9]{6,30}$' }, notes: { type: 'string', maxLength: 500 } }, ['utr']), response: anyObject('Membership') },
  { method: 'POST', path: `${V}/memberships/:id/cancel-pending`, operationId: 'cancelPendingMembership', summary: 'Cancel an unpaid (pending_payment) membership term, for example a UPI sale that was never paid', tag: 'memberships', permission: 'membership:write', plannedIn: 'FEAT-003', successStatus: 200, idempotent: true,
    description: 'Only for pending_payment memberships without a captured payment. Frees the plan for a new sale and resolves the membership_upi_unconfirmed attention case. Cancelling a cancelled membership is a no-op. confirm-upi moves a term whose start already passed to the confirmation time, keeping its length.',
    request: obj({ reason: { type: 'string', maxLength: 500 } }), response: anyObject('Membership') },
  { method: 'POST', path: `${V}/membership-plans/:id/preview`, operationId: 'previewMembershipPlan', summary: 'Explain plan effect on a booking context', tag: 'memberships', permission: 'membership:read', plannedIn: 'FEAT-003', successStatus: 200,
    request: obj({ bookingContext: anyObject('Booking context') }, ['bookingContext']), response: anyObject('Applied/rejected rules, line allocations, progress, expiry') },
];

const moneyRoutes: PlannedRoute[] = [
  { method: 'POST', path: `${V}/payments/orders`, operationId: 'createPaymentOrder', summary: 'Create payment order from authoritative quote', tag: 'payments', permission: 'payment:record', plannedIn: 'FEAT-003', successStatus: 201, idempotent: true,
    request: obj({ bookingId: uuid, membershipId: uuid }), response: anyObject('Payment order') },
  { method: 'POST', path: `${V}/payments/:id/verify`, operationId: 'verifyPayment', summary: 'Verify provider signature and captured state', tag: 'payments', permission: 'payment:record', plannedIn: 'FEAT-003', idempotent: true,
    request: obj({ providerOrderId: { type: 'string' }, providerPaymentId: { type: 'string' }, signature: { type: 'string' } }, ['providerOrderId', 'providerPaymentId', 'signature']), response: anyObject('Payment') },
  { method: 'POST', path: `${V}/payments/:id/refunds`, operationId: 'createRefund', summary: 'Refund (step-up required, locks payment, caps at refundable amount)', tag: 'payments', permission: 'refund:create', plannedIn: 'FEAT-003', successStatus: 201, idempotent: true,
    request: obj({ amountMinor: { type: 'string', pattern: '^\\d+$' }, reason: { type: 'string', maxLength: 500 }, expectedVersion }, ['amountMinor', 'expectedVersion']), response: anyObject('Refund') },
  { method: 'GET', path: `${V}/payments`, operationId: 'listPayments', summary: 'Payments ledger: who paid, for what, mode (UPI or cash), UTR and status', tag: 'payments', permission: 'payment:read', plannedIn: 'FEAT-003', response: page(anyObject('Payment')), query: [...cursorQuery, { name: 'method', schema: { type: 'string', enum: ['cash', 'upi', 'razorpay'] } }, { name: 'status', schema: { type: 'string' } }, { name: 'from', schema: { type: 'string', format: 'date-time' } }, { name: 'to', schema: { type: 'string', format: 'date-time' } }] },
  { method: 'POST', path: `${V}/payments/:id/void`, operationId: 'voidManualPayment', summary: 'Mark a manual (cash or UPI) payment unpaid: it is kept as voided, the due returns (step-up required; gateway or refunded payments are refused)', tag: 'payments', permission: 'refund:create', plannedIn: 'FEAT-003', idempotent: true,
    request: obj({ reason: { type: 'string', maxLength: 500 } }), response: voidPaymentResult },
  { method: 'GET', path: `${V}/refunds`, operationId: 'listRefunds', summary: 'List refunds', tag: 'payments', permission: 'payment:read', plannedIn: 'FEAT-003', response: page(anyObject('Refund')), query: cursorQuery },
  { method: 'GET', path: `${V}/invoices`, operationId: 'listInvoices', summary: 'List invoices, receipts and credit notes (newest first)', tag: 'finance', permission: 'payment:read', plannedIn: 'FEAT-003', response: documentPage,
    query: [{ name: 'kind', schema: { type: 'string', enum: ['invoice', 'supplementary_invoice', 'receipt', 'credit_note'] } }, { name: 'customerId', schema: uuid }, { name: 'bookingId', schema: uuid }, { name: 'number', schema: { type: 'string' }, description: 'Exact document number' },
      { name: 'from', schema: localDate, description: 'Venue-local issue date, inclusive' }, { name: 'to', schema: localDate, description: 'Venue-local issue date, inclusive' }, ...cursorQuery] },
  { method: 'GET', path: `${V}/invoices/:id`, operationId: 'getInvoice', summary: 'One issued document with lines, tax and printable text (immutable)', tag: 'finance', permission: 'payment:read', plannedIn: 'FEAT-003', response: documentDetail },
  { method: 'GET', path: `${V}/bookings/:id/invoice`, operationId: 'getBookingInvoice', summary: 'Invoice, receipts, credit notes and balance of a booking', tag: 'finance', permission: 'payment:read', plannedIn: 'FEAT-003', response: bookingInvoiceBundle },
  { method: 'GET', path: `${V}/payments/:id/receipt`, operationId: 'getPaymentReceipt', summary: 'Receipt of a captured payment', tag: 'payments', permission: 'payment:read', plannedIn: 'FEAT-003', response: documentDetail },
  { method: 'GET', path: `${V}/dues`, operationId: 'listDues', summary: 'Outstanding dues of the venue (live or completed bookings with an unpaid balance)', tag: 'finance', permission: 'payment:read', plannedIn: 'FEAT-003', response: duesPage,
    query: [{ name: 'customerId', schema: uuid }, ...cursorQuery] },
  { method: 'GET', path: `${V}/customers/:id/dues`, operationId: 'listCustomerDues', summary: 'Outstanding dues of one customer', tag: 'customers', permission: 'payment:read', plannedIn: 'FEAT-003', response: customerDues, query: cursorQuery },
  { method: 'POST', path: `${V}/bookings/:id/payments/cash`, operationId: 'collectBookingDueCash', summary: 'Collect an outstanding due in cash (defaults to the full balance; issues a receipt)', tag: 'payments', permission: 'payment:record', plannedIn: 'FEAT-003', successStatus: 201, idempotent: true,
    request: obj({ amountMinor: { type: 'string', pattern: '^\\d+$', description: 'At most the outstanding balance' }, method: { type: 'string', enum: ['cash', 'upi'], description: 'How the money arrived; defaults to cash' }, utr: { type: 'string', description: 'UPI reference, unique per venue' }, note: { type: 'string' } }), response: cashDueResult },
  { method: 'POST', path: `${V}/customers/:id/dues/collect`, operationId: 'collectCustomerDuesCash', summary: 'Part-payment of a customer\'s dues in cash: allocates the amount to the oldest dues first, one receipt per booking', tag: 'customers', permission: 'payment:record', plannedIn: 'FEAT-003', successStatus: 201, idempotent: true,
    request: obj({ amountMinor: { type: 'string', pattern: '^\\d+$', description: 'At most the customer\'s total outstanding dues' } }, ['amountMinor']), response: collectDuesResult },
  { method: 'GET', path: `${V}/invoice-settings`, operationId: 'getInvoiceSettings', summary: 'Tax and numbering settings used on new documents', tag: 'finance', permission: 'finance:read', plannedIn: 'FEAT-003', response: invoiceSettings },
  { method: 'PATCH', path: `${V}/invoice-settings`, operationId: 'updateInvoiceSettings', summary: 'Change tax and numbering settings (affects documents issued afterwards only; step-up required)', tag: 'finance', permission: 'config:write', plannedIn: 'FEAT-003',
    request: obj({ expectedVersion, taxRateBps: { type: ['integer', 'null'], minimum: 0, maximum: 10000 }, taxRegistrationNumber: { type: ['string', 'null'], maxLength: 15, description: 'GSTIN' }, taxInclusive: { type: 'boolean', description: 'Only true is accepted today' }, taxPlaceOfSupply: { type: ['string', 'null'], pattern: '^\\d{2}$' }, taxHsnSac: { type: ['string', 'null'], pattern: '^\\d{4,8}$' }, taxHsnSacMembership: { type: ['string', 'null'], pattern: '^\\d{4,8}$' }, yearStartMonth: { type: 'integer', minimum: 1, maximum: 12 } }, ['expectedVersion']), response: invoiceSettings },
  { method: 'GET', path: `${V}/daily-closing/:date/preview`, operationId: 'previewDailyClosing', summary: 'Expected cash for a business date', tag: 'finance', permission: 'finance:read', plannedIn: 'FEAT-003', response: anyObject('Expected totals and unresolved sessions') },
  { method: 'POST', path: `${V}/daily-closing/:date`, operationId: 'closeBusinessDay', summary: 'Close a business day (append-only revision)', tag: 'finance', permission: 'finance:close', plannedIn: 'FEAT-003', successStatus: 201, idempotent: true,
    request: obj({ actualCash: money, reason: { type: 'string' }, expectedVersion }, ['actualCash', 'expectedVersion']), response: anyObject('Daily closing revision') },
  { method: 'GET', path: `${V}/reports`, operationId: 'getReports', summary: 'Daily/period reports', tag: 'reporting', permission: 'report:read', plannedIn: 'FEAT-003', response: anyObject('Report'),
    query: [{ name: 'from', schema: localDate, required: true }, { name: 'to', schema: localDate, required: true }, { name: 'type', schema: { type: 'string', enum: ['sales', 'bookings', 'occupancy', 'loyalty', 'cash'] }, required: true }] },
  { method: 'GET', path: `${V}/report-runs`, operationId: 'listReportRuns', summary: 'Persisted scheduled daily report runs and revisions', tag: 'reporting', permission: 'report:read', plannedIn: 'FEAT-003',
    responseDto: ReportRunPageDto,
    query: [{ name: 'from', schema: localDate }, { name: 'to', schema: localDate }, { name: 'reportType', schema: { type: 'string', enum: ['daily_summary'] } }, ...cursorQuery] },
  { method: 'GET', path: `${V}/report-runs/:id`, operationId: 'getReportRun', summary: 'One persisted report run with its stored content', tag: 'reporting', permission: 'report:read', plannedIn: 'FEAT-003',
    responseDto: ReportRunDetailDto },
  { method: 'GET', path: `${V}/report-runs/:id/pdf`, operationId: 'downloadReportRunPdf', summary: 'The report run as a PDF file (application/pdf)', tag: 'reporting', permission: 'report:read', plannedIn: 'FEAT-003', response: anyObject('Binary PDF (Content-Type: application/pdf)') },
  { method: 'POST', path: `${V}/exports`, operationId: 'createExport', summary: 'Create CSV/XLSX export job (step-up required, formula-injection safe)', tag: 'reporting', permission: 'export:create', plannedIn: 'FEAT-003', successStatus: 202, idempotent: true,
    request: obj({ type: { type: 'string', enum: ['bookings', 'sessions', 'customers', 'memberships', 'loyalty', 'payments', 'expenses', 'occupancy', 'closings'] }, format: { type: 'string', enum: ['csv', 'xlsx'] }, filters: anyObject('Date and status filters') }, ['type', 'format']), response: anyObject('Export job') },
  { method: 'GET', path: `${V}/exports/:id`, operationId: 'getExport', summary: 'Export status', tag: 'reporting', permission: 'report:read', plannedIn: 'FEAT-003', response: anyObject('Export job') },
  { method: 'GET', path: `${V}/exports/:id/download`, operationId: 'downloadExport', summary: 'Authorized short-lived download', tag: 'reporting', permission: 'export:create', plannedIn: 'FEAT-003', response: anyObject('Download descriptor: filename, contentType, sizeBytes, checksumSha256, expiresAt, contentBase64') },
  { method: 'GET', path: `${V}/jobs/status`, operationId: 'getJobStatus', summary: 'Background job health (redacted)', tag: 'operations', permission: 'jobs:read', plannedIn: 'FEAT-003', response: anyObject('Job status') },
  { method: 'GET', path: `${V}/backups/status`, operationId: 'getBackupStatus', summary: 'Last backup status (redacted)', tag: 'operations', permission: 'jobs:read', plannedIn: 'FEAT-003', response: anyObject('Backup status') },
];

const barLine = obj({ itemId: uuid, qty: { type: 'integer', minimum: 1, maximum: 50 } }, ['itemId', 'qty']);
const barItem = obj({ id: uuid, version: expectedVersion, name: { type: 'string' }, price: money, stockQty: { type: 'integer', minimum: 0 }, active: { type: 'boolean' }, archivedAt: nullable({ type: 'string' }), createdAt: isoInstant, updatedAt: isoInstant });
const barOrder = anyObject('Bar order with its lines, state placed, served or cancelled, and total');
const barTab = anyObject('Bar tab of a booking: ordered, paid and due totals, its orders and the payments staff recorded');
const minorStr = { type: 'string', pattern: '^\\d+$' } as const;
const barRoutes: PlannedRoute[] = [
  { method: 'GET', path: `${V}/bar/items`, operationId: 'listBarItems', summary: 'List bar menu items with stock', tag: 'bar', permission: 'catalog:read', plannedIn: 'FEAT-005', query: [{ name: 'status', schema: { type: 'string', enum: ['active', 'archived', 'all'] } }], response: obj({ items: arr(barItem) }) },
  { method: 'POST', path: `${V}/bar/items`, operationId: 'createBarItem', summary: 'Add a bar menu item', tag: 'bar', permission: 'catalog:write', plannedIn: 'FEAT-005', successStatus: 201,
    request: obj({ name: { type: 'string', minLength: 1 }, priceMinor: minorStr, stockQty: { type: 'integer', minimum: 0 } }, ['name', 'priceMinor']), response: barItem },
  { method: 'PATCH', path: `${V}/bar/items/:id`, operationId: 'updateBarItem', summary: 'Rename, reprice or switch a bar item on or off (optimistic concurrency)', tag: 'bar', permission: 'catalog:write', plannedIn: 'FEAT-005',
    request: obj({ expectedVersion, name: { type: 'string' }, priceMinor: minorStr, active: { type: 'boolean' } }, ['expectedVersion']), response: barItem },
  { method: 'POST', path: `${V}/bar/items/:id/stock`, operationId: 'changeBarStock', summary: 'Add stock to a bar item, or correct it with an adjustment (never below zero)', tag: 'bar', permission: 'catalog:write', plannedIn: 'FEAT-005', successStatus: 200,
    request: obj({ delta: { type: 'integer' }, reason: { type: 'string', enum: ['restock', 'adjust'] } }, ['delta']), response: barItem },
  { method: 'POST', path: `${V}/bar/items/:id/archive`, operationId: 'archiveBarItem', summary: 'Delete (archive) a bar item from the menu while keeping past order history intact', tag: 'bar', permission: 'catalog:write', plannedIn: 'FEAT-005', successStatus: 200,
    request: obj({ expectedVersion }), response: barItem },
  { method: 'GET', path: `${V}/bar/orders`, operationId: 'listBarOrders', summary: 'List bar orders (open by default) with the count still to serve', tag: 'bar', permission: 'booking:read', plannedIn: 'FEAT-005',
    query: [{ name: 'state', schema: { type: 'string', enum: ['open', 'placed', 'served', 'cancelled', 'all'] } }, { name: 'bookingId', schema: uuid }], response: obj({ items: arr(barOrder), openCount: { type: 'integer' } }) },
  { method: 'POST', path: `${V}/bar/orders`, operationId: 'createBarOrder', summary: 'Staff place a bar order for a live session', tag: 'bar', permission: 'booking:write', plannedIn: 'FEAT-005', successStatus: 201,
    description: 'The booking must be live. Stock is taken off in the same transaction; an item without enough stock answers 400 out_of_stock.', request: obj({ bookingId: uuid, lines: arr(barLine) }, ['bookingId', 'lines']), response: barOrder },
  { method: 'POST', path: `${V}/bar/orders/:id/serve`, operationId: 'serveBarOrder', summary: 'Mark a bar order served', tag: 'bar', permission: 'booking:write', plannedIn: 'FEAT-005', successStatus: 200, request: obj({ expectedVersion }), response: barOrder },
  { method: 'POST', path: `${V}/bar/orders/:id/cancel`, operationId: 'cancelBarOrder', summary: 'Cancel an unserved bar order and return its stock', tag: 'bar', permission: 'booking:write', plannedIn: 'FEAT-005', successStatus: 200,
    request: obj({ expectedVersion, reason: { type: 'string' } }, ['expectedVersion']), response: barOrder },
  { method: 'GET', path: `${V}/bookings/:id/bar`, operationId: 'getBookingBarTab', summary: 'Bar tab of a booking', tag: 'bar', permission: 'booking:read', plannedIn: 'FEAT-005', response: barTab },
  { method: 'POST', path: `${V}/bookings/:id/bar/settle`, operationId: 'settleBookingBarTab', summary: 'Mark the bar tab paid (cash or UPI, UTR optional)', tag: 'bar', permission: 'payment:record', plannedIn: 'FEAT-005', successStatus: 200,
    description: 'Defaults to the full amount due. A session cannot be completed while its bar tab has an amount due (409 PAYMENT_STATE_CONFLICT, details.reason bar_tab_unpaid).',
    request: obj({ method: { type: 'string', enum: ['cash', 'upi'] }, utr: { type: 'string', pattern: '^[A-Za-z0-9]{6,30}$' }, amountMinor: minorStr, note: { type: 'string', maxLength: 300 } }, ['method']), response: barTab },
];

const adminRoutes: PlannedRoute[] = [
  { method: 'POST', path: `${V}/admins/:userId/password-reset`, operationId: 'resetAdminPassword', summary: 'Admin-initiated password reset (U-13): sets a one-time temporary password, signs the account out everywhere, audited; step-up required', tag: 'admins', permission: 'admin:reset_password', plannedIn: 'FEAT-003', successStatus: 201,
    request: obj({ reason: { type: 'string', maxLength: 500 } }), response: obj({ userId: uuid, temporaryPassword: { type: 'string', description: 'Shown once, never stored or logged; hand it over out of band' }, sessionsRevoked: { type: 'integer' }, expiresAt: { type: 'string', format: 'date-time', description: 'After this instant the temporary password no longer works (TEMP_PASSWORD_TTL_HOURS)' } }) },
];

/** Complete contract manifest. Routes whose behaviour has shipped are documented from here (see common/http/doc.ts). */
export const ALL_ROUTES: PlannedRoute[] = [
  ...RESOURCES.flatMap(crud),
  ...configRoutes,
  ...bookingRoutes,
  ...memberRoutes,
  ...moneyRoutes,
  ...adminRoutes,
  ...barRoutes,
];

/** Routes still answering 501: everything not delivered by FEAT-002 or FEAT-003. */
export const PLANNED_ROUTES: PlannedRoute[] = ALL_ROUTES.filter((r) => r.plannedIn === 'FEAT-004');

/** Signed provider callback; outside admin auth, raw-body signature mandatory (FEAT-004). */
export const RAZORPAY_WEBHOOK_PATH = 'api/v1/webhooks/razorpay';
