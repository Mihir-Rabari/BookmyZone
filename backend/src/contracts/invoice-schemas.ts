import { arr, isoInstant, money, obj, uuid, type Schema } from './schemas';

const nullable = (s: Schema): Schema => ({ ...s, type: [s['type'] as string, 'null'] });
const nullableUuid: Schema = nullable(uuid);

const taxBlock: Schema = obj({ rateBps: { type: 'integer', minimum: 0, maximum: 10000 }, tax: money, net: money, registrationNumber: nullable({ type: 'string' }), gstin: nullable({ type: 'string' }), placeOfSupply: nullable({ type: 'string', description: 'GST state code from venue configuration' }) }, ['rateBps', 'tax', 'net']);

export const documentLine: Schema = obj({
  lineNo: { type: 'integer', minimum: 1 }, description: { type: 'string' }, amount: money, tax: nullable(money), net: nullable(money),
  taxRateBps: { type: ['integer', 'null'], description: 'Rate in force when the document was issued (venue configuration)' }, hsnSac: { type: ['string', 'null'], description: 'HSN/SAC code in force when the document was issued' },
}, ['lineNo', 'description', 'amount']);

export const documentSummary: Schema = obj({
  id: uuid, number: { type: 'string', example: 'INV-2026-000001' }, kind: { type: 'string', enum: ['invoice', 'supplementary_invoice', 'receipt', 'credit_note'] }, issuedAt: isoInstant,
  customerId: uuid, bookingId: nullableUuid, membershipId: nullableUuid, paymentId: nullableUuid, refundId: nullableUuid, correctsInvoiceId: nullableUuid, amount: money,
}, ['id', 'number', 'kind', 'issuedAt', 'customerId', 'bookingId', 'membershipId', 'paymentId', 'refundId', 'correctsInvoiceId', 'amount']);

/** One payment recorded against a booking, voided ones included (a void keeps the row; its receipt stays issued and immutable). */
export const bookingPayment: Schema = obj({
  id: uuid, method: { type: 'string', enum: ['cash', 'upi', 'razorpay'] }, state: { type: 'string', enum: ['created', 'pending', 'captured', 'failed', 'voided'] }, amount: money,
  utr: nullable({ type: 'string' }), note: nullable({ type: 'string' }), capturedAt: nullable(isoInstant), voidedAt: nullable(isoInstant), voidReason: nullable({ type: 'string' }),
  version: { type: 'integer' }, receiptId: nullableUuid, receiptNumber: nullable({ type: 'string' }),
  voidable: { type: 'boolean', description: 'True for a captured cash or UPI payment with no refund: it can be marked unpaid' },
}, ['id', 'method', 'state', 'amount', 'utr', 'note', 'capturedAt', 'voidedAt', 'voidReason', 'version', 'receiptId', 'receiptNumber', 'voidable']);

/** Immutable document as issued (from the stored snapshot) plus a printable plain-text rendering. */
export const documentDetail: Schema = obj({
  id: uuid, number: { type: 'string' }, kind: { type: 'string', enum: ['invoice', 'supplementary_invoice', 'receipt', 'credit_note'] }, issuedAt: isoInstant,
  customerId: uuid, bookingId: nullableUuid, membershipId: nullableUuid, paymentId: nullableUuid, refundId: nullableUuid, correctsInvoiceId: nullableUuid, amount: money,
  taxInclusive: { type: 'boolean' },
  venue: obj({ name: { type: 'string' }, taxRegistrationNumber: nullable({ type: 'string' }), placeOfSupply: nullable({ type: 'string' }) }, ['name', 'taxRegistrationNumber']),
  customer: obj({ id: uuid, displayName: { type: 'string' } }, ['id', 'displayName']),
  reference: nullable({ type: 'string', description: 'Booking reference or membership plan name' }),
  relatedInvoiceNumber: nullable({ type: 'string' }),
  reason: nullable({ type: 'string', description: 'Credit notes only' }),
  lines: arr(documentLine),
  total: money,
  tax: nullable(taxBlock),
  payments: nullable({ ...arr(bookingPayment), description: 'Invoices only: how the booking was paid, composed when read (the issued snapshot never changes). Voided payments are listed with their reason and are not part of paid. Null on receipts and credit notes' }),
  paid: nullable({ ...money, description: 'Invoices only: money kept against the booking (captured less refunds) as of paymentsAsOf; voided payments are excluded' }),
  balanceDue: nullable({ ...money, description: 'Invoices only: billed less credit notes less paid, never negative' }),
  paymentsAsOf: nullable({ ...isoInstant, description: 'Invoices only: when payments, paid and balanceDue were read' }),
  printable: obj({ contentType: { type: 'string', enum: ['text/plain'] }, text: { type: 'string', description: 'Invoices end with a Paid by block (method, amount, UTR, balance due, as-of time) composed at read time' } }, ['contentType', 'text']),
}, ['id', 'number', 'kind', 'issuedAt', 'customerId', 'bookingId', 'membershipId', 'paymentId', 'refundId', 'correctsInvoiceId', 'amount', 'taxInclusive', 'venue', 'customer', 'reference', 'relatedInvoiceNumber', 'reason', 'lines', 'total', 'tax', 'payments', 'paid', 'balanceDue', 'paymentsAsOf', 'printable']);

export const balance: Schema = obj({ billed: money, credited: money, paid: money, due: money }, ['billed', 'credited', 'paid', 'due']);

export const bookingInvoiceBundle: Schema = obj({
  bookingId: uuid, invoice: nullable(documentDetail), supplementaryInvoices: arr(documentDetail), receipts: arr(documentDetail), creditNotes: arr(documentDetail), payments: arr(bookingPayment), balance,
}, ['bookingId', 'invoice', 'supplementaryInvoices', 'receipts', 'creditNotes', 'payments', 'balance']);

export const voidPaymentResult: Schema = obj({
  payment: obj({
    id: uuid, orderId: nullableUuid, bookingId: nullableUuid, membershipId: nullableUuid, amount: money, method: { type: 'string', enum: ['cash', 'upi', 'razorpay'] }, state: { type: 'string' },
    providerPaymentId: { type: ['string', 'null'] }, utr: { type: ['string', 'null'] }, note: { type: ['string', 'null'] }, capturedAt: { type: ['string', 'null'], format: 'date-time' },
    voidedAt: nullable(isoInstant), voidReason: nullable({ type: 'string' }), version: { type: 'integer' }, createdAt: isoInstant,
  }, ['id', 'amount', 'method', 'state', 'voidedAt', 'voidReason', 'version', 'createdAt']),
  replayed: { type: 'boolean', description: 'True when the payment had already been marked unpaid' }, balance: obj({ due: money }, ['due']),
}, ['payment', 'replayed', 'balance']);

export const dueItem: Schema = obj({
  bookingId: uuid, bookingReference: { type: 'string' }, customerId: uuid, customerName: { type: 'string' }, state: { type: 'string' }, scheduledStartAt: isoInstant,
  billed: money, credited: money, paid: money, due: money,
  paymentStatus: { type: 'string', enum: ['unpaid', 'partially_paid'], description: 'partially_paid when some money was already kept against the booking (part-payment, U-9)' },
}, ['bookingId', 'bookingReference', 'customerId', 'customerName', 'state', 'scheduledStartAt', 'billed', 'credited', 'paid', 'due', 'paymentStatus']);

export const duesPage: Schema = obj({
  totalDue: money, count: { type: 'integer', minimum: 0 }, items: arr(dueItem), nextCursor: { type: ['string', 'null'] },
}, ['totalDue', 'count', 'items', 'nextCursor']);

export const customerDues: Schema = obj({
  customerId: uuid, totalDue: money, count: { type: 'integer', minimum: 0 }, items: arr(dueItem), nextCursor: { type: ['string', 'null'] },
}, ['customerId', 'totalDue', 'count', 'items', 'nextCursor']);

export const documentPage: Schema = obj({ items: arr(documentSummary), nextCursor: { type: ['string', 'null'] } }, ['items', 'nextCursor']);

export const invoiceSettings: Schema = obj({
  taxRateBps: { type: ['integer', 'null'], minimum: 0, maximum: 10000, description: 'Tax rate in basis points contained in tax-inclusive prices; null prints no tax (U-8, pending owner confirmation)' },
  taxRegistrationNumber: { type: ['string', 'null'], description: 'GSTIN (format checked, check character not verified); printed only when a tax rate is set' },
  taxInclusive: { type: 'boolean', description: 'Always true today; tax-exclusive pricing is refused until quotes carry tax' },
  taxPlaceOfSupply: { type: ['string', 'null'], description: 'GST state code (two digits) printed as place of supply; configuration only' },
  taxHsnSac: { type: ['string', 'null'], description: 'HSN/SAC code printed on lines (4 to 8 digits)' },
  taxHsnSacMembership: { type: ['string', 'null'], description: 'Optional separate HSN/SAC code for membership lines' },
  yearStartMonth: { type: 'integer', minimum: 1, maximum: 12, description: 'First month of the business year used in document numbers; 1 = calendar year' },
  version: { type: 'integer', minimum: 1 },
  taxWarnings: { type: 'array', items: { type: 'string' }, description: 'Fields still missing while a tax rate is set (GSTIN, place of supply, HSN/SAC). Informational: documents are still issued, without the missing fields' },
}, ['taxRateBps', 'taxRegistrationNumber', 'taxInclusive', 'taxPlaceOfSupply', 'taxHsnSac', 'taxHsnSacMembership', 'yearStartMonth', 'version', 'taxWarnings']);

export const cashDueResult: Schema = obj({
  payment: obj({
    id: uuid, orderId: nullableUuid, bookingId: nullableUuid, membershipId: nullableUuid, amount: money, method: { type: 'string', enum: ['cash', 'upi', 'razorpay'] }, state: { type: 'string' },
    providerPaymentId: { type: ['string', 'null'] }, utr: { type: ['string', 'null'] }, note: { type: ['string', 'null'] }, capturedAt: { type: ['string', 'null'], format: 'date-time' },
    voidedAt: { type: ['string', 'null'], format: 'date-time' }, voidReason: { type: ['string', 'null'] }, version: { type: 'integer' }, createdAt: isoInstant,
  }, ['id', 'amount', 'method', 'state', 'version', 'createdAt']),
  receiptId: nullableUuid, receiptNumber: { type: ['string', 'null'] }, balance: obj({ due: money }, ['due']),
}, ['payment', 'receiptId', 'receiptNumber', 'balance']);


export const collectDuesResult: Schema = obj({
  customerId: uuid, collected: money, remainingDue: money,
  allocations: arr(obj({ bookingId: uuid, bookingReference: { type: 'string' }, paymentId: uuid, amount: money, receiptId: nullableUuid, receiptNumber: { type: ['string', 'null'] }, dueAfter: money }, ['bookingId', 'bookingReference', 'paymentId', 'amount', 'dueAfter'])),
}, ['customerId', 'collected', 'remainingDue', 'allocations']);
