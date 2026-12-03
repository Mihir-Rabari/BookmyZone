import { arr, isoInstant, money, obj, uuid, type Schema } from './schemas';

const nullable = (s: Schema): Schema => ({ ...s, type: [s['type'] as string, 'null'] });
const nullableUuid: Schema = nullable(uuid);

const taxBlock: Schema = obj({ rateBps: { type: 'integer', minimum: 0, maximum: 10000 }, tax: money, net: money, registrationNumber: nullable({ type: 'string' }) }, ['rateBps', 'tax', 'net']);

export const documentLine: Schema = obj({
  lineNo: { type: 'integer', minimum: 1 }, description: { type: 'string' }, amount: money, tax: nullable(money), net: nullable(money),
}, ['lineNo', 'description', 'amount']);

export const documentSummary: Schema = obj({
  id: uuid, number: { type: 'string', example: 'INV-2026-000001' }, kind: { type: 'string', enum: ['invoice', 'receipt', 'credit_note'] }, issuedAt: isoInstant,
  customerId: uuid, bookingId: nullableUuid, membershipId: nullableUuid, paymentId: nullableUuid, refundId: nullableUuid, correctsInvoiceId: nullableUuid, amount: money,
}, ['id', 'number', 'kind', 'issuedAt', 'customerId', 'bookingId', 'membershipId', 'paymentId', 'refundId', 'correctsInvoiceId', 'amount']);

/** Immutable document as issued (from the stored snapshot) plus a printable plain-text rendering. */
export const documentDetail: Schema = obj({
  id: uuid, number: { type: 'string' }, kind: { type: 'string', enum: ['invoice', 'receipt', 'credit_note'] }, issuedAt: isoInstant,
  customerId: uuid, bookingId: nullableUuid, membershipId: nullableUuid, paymentId: nullableUuid, refundId: nullableUuid, correctsInvoiceId: nullableUuid, amount: money,
  taxInclusive: { type: 'boolean' },
  venue: obj({ name: { type: 'string' }, taxRegistrationNumber: nullable({ type: 'string' }) }, ['name', 'taxRegistrationNumber']),
  customer: obj({ id: uuid, displayName: { type: 'string' } }, ['id', 'displayName']),
  reference: nullable({ type: 'string', description: 'Booking reference or membership plan name' }),
  relatedInvoiceNumber: nullable({ type: 'string' }),
  reason: nullable({ type: 'string', description: 'Credit notes only' }),
  lines: arr(documentLine),
  total: money,
  tax: nullable(taxBlock),
  printable: obj({ contentType: { type: 'string', enum: ['text/plain'] }, text: { type: 'string' } }, ['contentType', 'text']),
}, ['id', 'number', 'kind', 'issuedAt', 'customerId', 'bookingId', 'membershipId', 'paymentId', 'refundId', 'correctsInvoiceId', 'amount', 'taxInclusive', 'venue', 'customer', 'reference', 'relatedInvoiceNumber', 'reason', 'lines', 'total', 'tax', 'printable']);

export const balance: Schema = obj({ billed: money, credited: money, paid: money, due: money }, ['billed', 'credited', 'paid', 'due']);

export const bookingInvoiceBundle: Schema = obj({
  bookingId: uuid, invoice: nullable(documentDetail), receipts: arr(documentDetail), creditNotes: arr(documentDetail), balance,
}, ['bookingId', 'invoice', 'receipts', 'creditNotes', 'balance']);

export const dueItem: Schema = obj({
  bookingId: uuid, bookingReference: { type: 'string' }, customerId: uuid, customerName: { type: 'string' }, state: { type: 'string' }, scheduledStartAt: isoInstant,
  billed: money, credited: money, paid: money, due: money,
}, ['bookingId', 'bookingReference', 'customerId', 'customerName', 'state', 'scheduledStartAt', 'billed', 'credited', 'paid', 'due']);

export const duesPage: Schema = obj({
  totalDue: money, count: { type: 'integer', minimum: 0 }, items: arr(dueItem), nextCursor: { type: ['string', 'null'] },
}, ['totalDue', 'count', 'items', 'nextCursor']);

export const customerDues: Schema = obj({
  customerId: uuid, totalDue: money, count: { type: 'integer', minimum: 0 }, items: arr(dueItem), nextCursor: { type: ['string', 'null'] },
}, ['customerId', 'totalDue', 'count', 'items', 'nextCursor']);

export const documentPage: Schema = obj({ items: arr(documentSummary), nextCursor: { type: ['string', 'null'] } }, ['items', 'nextCursor']);

export const invoiceSettings: Schema = obj({
  taxRateBps: { type: ['integer', 'null'], minimum: 0, maximum: 10000, description: 'Tax rate in basis points contained in tax-inclusive prices; null prints no tax (U-8, pending owner confirmation)' },
  taxRegistrationNumber: { type: ['string', 'null'], description: 'Printed only when a tax rate is set' },
  yearStartMonth: { type: 'integer', minimum: 1, maximum: 12, description: 'First month of the business year used in document numbers; 1 = calendar year' },
  version: { type: 'integer', minimum: 1 },
}, ['taxRateBps', 'taxRegistrationNumber', 'yearStartMonth', 'version']);

export const cashDueResult: Schema = obj({
  payment: obj({
    id: uuid, orderId: nullableUuid, bookingId: nullableUuid, membershipId: nullableUuid, amount: money, method: { type: 'string', enum: ['cash', 'upi', 'razorpay'] }, state: { type: 'string' },
    providerPaymentId: { type: ['string', 'null'] }, capturedAt: { type: ['string', 'null'], format: 'date-time' }, version: { type: 'integer' }, createdAt: isoInstant,
  }, ['id', 'amount', 'method', 'state', 'version', 'createdAt']),
  receiptId: nullableUuid, receiptNumber: { type: ['string', 'null'] }, balance: obj({ due: money }, ['due']),
}, ['payment', 'receiptId', 'receiptNumber', 'balance']);

