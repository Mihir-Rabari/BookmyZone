import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gte, inArray, lt, ne, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { VenueScope } from '../../common/auth/principal';
import { ClockService } from '../../common/clock';
import type { Tx } from '../../common/db/tx';
import { AppException } from '../../common/errors/app-exception';
import { decodeCursor, encodeCursor, parseLimit } from '../../common/pagination';
import { addDays, localParts, zonedToUtc } from '../../common/time';
import { assertVersion } from '../../common/version';
import { parseInput } from '../../common/zod-body';
import { DB, type Database } from '../../db/db.module';
import { bookings, customers, invoices, payments, refunds, venues } from '../../db/schema';
import { AuditService } from '../audit/audit.service';
import { DuesService } from '../billing/dues.service';
import { GSTIN_RE, HSN_SAC_RE, PLACE_OF_SUPPLY_RE } from '../billing/invoice-math';
import { moneyOut } from '../bookings/money';

type InvoiceRow = typeof invoices.$inferSelect;
interface PaymentView { rows: Record<string, unknown>[]; bal: unknown; asOf: string; paidBy: PaidByView }
interface Snapshot {
  number: string; kind: string; issuedAt: string; timezone: string; currency: string; taxInclusive: boolean;
  venue: { name: string; taxRegistrationNumber: string | null; placeOfSupply?: string | null }; customer: { id: string; displayName: string };
  lines: { lineNo: number; description: string; amountMinor: string; taxMinor?: string; netMinor?: string; rateBps?: number; hsnSac?: string | null }[];
  totals: { totalMinor: string; tax: { rateBps: number; taxMinor: string; netMinor: string } | null };
  reference?: string; invoiceNumber?: string | null; reason?: string;
}

const localDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => new Date(`${d}T00:00:00Z`).toISOString().startsWith(d), 'not a real calendar date');
const listQuery = z.object({
  kind: z.enum(['invoice', 'supplementary_invoice', 'receipt', 'credit_note']).optional(), customerId: z.uuid().optional(), bookingId: z.uuid().optional(), number: z.string().trim().min(1).max(40).optional(),
  from: localDate.optional(), to: localDate.optional(),
});
const settingsBody = z.strictObject({
  expectedVersion: z.number().int().min(1),
  taxRateBps: z.number().int().min(0).max(10_000).nullable().optional(),
  taxRegistrationNumber: z.string().trim().toUpperCase().regex(GSTIN_RE, 'not a valid GSTIN format').nullable().optional(),
  taxInclusive: z.boolean().optional(),
  taxPlaceOfSupply: z.string().trim().regex(PLACE_OF_SUPPLY_RE, 'GST state code, two digits').nullable().optional(),
  taxHsnSac: z.string().trim().regex(HSN_SAC_RE, 'HSN or SAC code, 4 to 8 digits').nullable().optional(),
  taxHsnSacMembership: z.string().trim().regex(HSN_SAC_RE, 'HSN or SAC code, 4 to 8 digits').nullable().optional(),
  yearStartMonth: z.number().int().min(1).max(12).optional(),
});

/** How an invoice was paid, composed at read time (the stored snapshot never changes). Voided payments are not in `lines`. */
export interface PaidByView {
  lines: { method: string; amountMinor: string; utr: string | null }[];
  paidMinor: string; dueMinor: string; asOfText: string;
}

const METHOD_TEXT: Record<string, string> = { cash: 'Cash', upi: 'UPI', razorpay: 'Online (Razorpay)' };

const KIND_TITLE: Record<string, string> = { invoice: 'TAX INVOICE', receipt: 'RECEIPT', credit_note: 'CREDIT NOTE', supplementary_invoice: 'SUPPLEMENTARY TAX INVOICE' };

/** Plain-text amount for printing (two decimals, as the venue currency is a 2-decimal currency in v1). */
export function formatMinor(minor: string | number, currency: string): string {
  const n = BigInt(minor);
  const abs = n < 0n ? -n : n;
  return `${currency} ${n < 0n ? '-' : ''}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
}

/** Printable text from the stored snapshot only, so a reprint always matches what was issued. */
export function renderText(x: Snapshot, issuedLocalDate: string, paidBy?: PaidByView | null): string {
  const L: string[] = [x.venue.name];
  if (x.venue.taxRegistrationNumber) L.push(`GSTIN: ${x.venue.taxRegistrationNumber}`);
  if (x.venue.placeOfSupply) L.push(`Place of supply: ${x.venue.placeOfSupply}`);
  L.push('', `${KIND_TITLE[x.kind] ?? x.kind.toUpperCase()} ${x.number}`, `Date: ${issuedLocalDate} (${x.timezone})`, `Customer: ${x.customer.displayName}`);
  if (x.reference) L.push(`Reference: ${x.reference}`);
  if (x.invoiceNumber) L.push(`Invoice: ${x.invoiceNumber}`);
  if (x.reason) L.push(`Reason: ${x.reason}`);
  L.push('-'.repeat(48));
  for (const l of x.lines) L.push(`${l.description}${l.hsnSac ? ` [HSN/SAC ${l.hsnSac}]` : ''}  ${formatMinor(l.amountMinor, x.currency)}`);
  L.push('-'.repeat(48), `Total: ${formatMinor(x.totals.totalMinor, x.currency)}`);
  if (x.totals.tax) L.push(`Includes tax at ${(x.totals.tax.rateBps / 100).toFixed(2)}%: ${formatMinor(x.totals.tax.taxMinor, x.currency)} (net ${formatMinor(x.totals.tax.netMinor, x.currency)})`);
  if (paidBy) {
    L.push('', 'Paid by');
    if (paidBy.lines.length === 0) L.push('No payment recorded');
    for (const p of paidBy.lines) L.push(`${METHOD_TEXT[p.method] ?? p.method} ${formatMinor(p.amountMinor, x.currency)}${p.utr ? ` (UTR ${p.utr})` : ''}`);
    L.push(`Paid: ${formatMinor(paidBy.paidMinor, x.currency)}`, `Balance due ${formatMinor(paidBy.dueMinor, x.currency)}, as of ${paidBy.asOfText}`);
  }
  return L.join('\n');
}

/** Read side of invoices, receipts and credit notes, plus the venue's invoice settings. Issued documents are never changed. */
@Injectable()
export class DocumentsService {
  constructor(@Inject(DB) private readonly db: Database, private readonly dues: DuesService, private readonly audit: AuditService, private readonly clock: ClockService) {}

  private summary(r: InvoiceRow) {
    return {
      id: r.id, number: r.number, kind: r.kind, issuedAt: r.issuedAt.toISOString(), customerId: r.customerId, bookingId: r.bookingId, membershipId: r.membershipId, paymentId: r.paymentId, refundId: r.refundId,
      correctsInvoiceId: r.correctsInvoiceId, amount: moneyOut(Number(r.amountMinor), r.currency.trim()),
    };
  }

  detail(r: InvoiceRow, view?: PaymentView) {
    const x = r.issuedSnapshot as Snapshot;
    const cur = r.currency.trim();
    const t = x.totals.tax;
    return {
      ...this.summary(r), taxInclusive: x.taxInclusive, venue: x.venue, customer: x.customer, reference: x.reference ?? null, relatedInvoiceNumber: x.invoiceNumber ?? null, reason: x.reason ?? null,
      lines: x.lines.map((l) => ({
        lineNo: l.lineNo, description: l.description, amount: moneyOut(Number(l.amountMinor), cur),
        tax: l.taxMinor === undefined ? null : moneyOut(Number(l.taxMinor), cur), net: l.netMinor === undefined ? null : moneyOut(Number(l.netMinor), cur),
        taxRateBps: l.rateBps ?? null, hsnSac: l.hsnSac ?? null,
      })),
      total: moneyOut(Number(x.totals.totalMinor), cur),
      tax: t ? { rateBps: t.rateBps, tax: moneyOut(Number(t.taxMinor), cur), net: moneyOut(Number(t.netMinor), cur), registrationNumber: x.venue.taxRegistrationNumber, gstin: x.venue.taxRegistrationNumber, placeOfSupply: x.venue.placeOfSupply ?? null } : null,
      // Only the invoice shows how it was paid; receipts and credit notes are about one payment or refund.
      payments: view?.rows ?? null, paid: view ? moneyOut(Number(view.paidBy.paidMinor), cur) : null, balanceDue: view ? moneyOut(Number(view.paidBy.dueMinor), cur) : null, paymentsAsOf: view?.asOf ?? null,
      printable: { contentType: 'text/plain' as const, text: renderText(x, localParts(r.issuedAt, x.timezone).date, view?.paidBy) },
    };
  }

  /** Every payment of the booking (captured and voided, oldest first), the money facts and the plain-text 'Paid by' data. */
  private async paymentView(venue: VenueScope, bookingId: string, receipts?: InvoiceRow[]): Promise<PaymentView> {
    const cur = (n: number) => moneyOut(n, venue.currency);
    const bal = await this.dues.balanceOf(this.db, venue.id, bookingId);
    const pays = await this.db.select().from(payments).where(and(eq(payments.venueId, venue.id), eq(payments.bookingId, bookingId))).orderBy(asc(payments.createdAt), asc(payments.id));
    const refunded = pays.length ? (await this.db.select({ paymentId: refunds.paymentId, n: sql<string>`sum(${refunds.amountMinor})::text` }).from(refunds).where(and(eq(refunds.venueId, venue.id), inArray(refunds.paymentId, pays.map((p) => p.id)), ne(refunds.state, 'failed'))).groupBy(refunds.paymentId)) : [];
    const refundedIds = new Set(refunded.filter((r) => Number(r.n) > 0).map((r) => r.paymentId));
    const recs = receipts ?? await this.db.select().from(invoices).where(and(eq(invoices.venueId, venue.id), eq(invoices.bookingId, bookingId), eq(invoices.kind, 'receipt')));
    const receiptOf = new Map(recs.filter((d) => d.paymentId).map((d) => [d.paymentId!, d]));
    const asOf = this.clock.now();
    const rows = pays.map((p) => ({
      id: p.id, method: p.method, state: p.state, amount: cur(Number(p.amountMinor)), utr: p.utr, note: p.note, capturedAt: p.capturedAt?.toISOString() ?? null,
      voidedAt: p.voidedAt?.toISOString() ?? null, voidReason: p.voidReason, version: Number(p.version), receiptId: receiptOf.get(p.id)?.id ?? null, receiptNumber: receiptOf.get(p.id)?.number ?? null,
      voidable: p.state === 'captured' && p.method !== 'razorpay' && !p.providerPaymentId && !refundedIds.has(p.id),
    }));
    const local = localParts(asOf, venue.timezone);
    const asOfText = `${local.date} ${String(Math.floor(local.minutes / 60)).padStart(2, '0')}:${String(local.minutes % 60).padStart(2, '0')} (${venue.timezone})`;
    return {
      rows, bal, asOf: asOf.toISOString(),
      paidBy: {
        lines: pays.filter((p) => p.state === 'captured').map((p) => ({ method: p.method, amountMinor: String(p.amountMinor), utr: p.utr })),
        paidMinor: String(bal.capturedMinor - bal.refundedMinor), dueMinor: String(bal.dueMinor), asOfText,
      },
    };
  }

  async get(venue: VenueScope, id: string) {
    const [r] = await this.db.select().from(invoices).where(and(eq(invoices.venueId, venue.id), eq(invoices.id, id))).limit(1);
    if (!r) throw new AppException('NOT_FOUND', 'Document not found');
    return this.detail(r, r.kind === 'invoice' && r.bookingId ? await this.paymentView(venue, r.bookingId) : undefined);
  }

  async receiptOfPayment(venue: VenueScope, paymentId: string) {
    const [p] = await this.db.select({ id: payments.id, state: payments.state }).from(payments).where(and(eq(payments.venueId, venue.id), eq(payments.id, paymentId))).limit(1);
    if (!p) throw new AppException('NOT_FOUND', 'Payment not found');
    const [r] = await this.db.select().from(invoices).where(and(eq(invoices.venueId, venue.id), eq(invoices.paymentId, paymentId))).limit(1);
    if (!r) throw new AppException('NOT_FOUND', p.state === 'captured' ? 'No receipt was issued for this payment' : `Payment is ${p.state}; receipts exist only for captured payments`);
    return this.detail(r);
  }

  async forBooking(venue: VenueScope, bookingId: string) {
    const [b] = await this.db.select({ id: bookings.id }).from(bookings).where(and(eq(bookings.venueId, venue.id), eq(bookings.id, bookingId))).limit(1);
    if (!b) throw new AppException('NOT_FOUND', 'Booking not found');
    const docs = await this.db.select().from(invoices).where(and(eq(invoices.venueId, venue.id), eq(invoices.bookingId, bookingId))).orderBy(asc(invoices.issuedAt), asc(invoices.id));
    const cur = (n: number) => moneyOut(n, venue.currency);
    // Every payment of the booking, voided ones too, oldest first; `voidable` tells the UI whether Mark unpaid is offered.
    const view = await this.paymentView(venue, bookingId, docs.filter((d) => d.kind === 'receipt'));
    const bal = view.bal as Awaited<ReturnType<DuesService['balanceOf']>>;
    return {
      bookingId,
      payments: view.rows,
      invoice: docs.filter((d) => d.kind === 'invoice').map((d) => this.detail(d, view))[0] ?? null,
      supplementaryInvoices: docs.filter((d) => d.kind === 'supplementary_invoice').map((d) => this.detail(d)),
      receipts: docs.filter((d) => d.kind === 'receipt').map((d) => this.detail(d)),
      creditNotes: docs.filter((d) => d.kind === 'credit_note').map((d) => this.detail(d)),
      balance: { billed: cur(bal.billedMinor), credited: cur(bal.creditedMinor), paid: cur(bal.capturedMinor - bal.refundedMinor), due: cur(bal.dueMinor) },
    };
  }

  async list(venue: VenueScope, raw: Record<string, unknown>) {
    const q = parseInput(listQuery, { kind: raw['kind'], customerId: raw['customerId'], bookingId: raw['bookingId'], number: raw['number'], from: raw['from'], to: raw['to'] });
    const limit = parseLimit(raw['limit']);
    const cursor = decodeCursor(raw['cursor'] as string | undefined);
    if (q.from && q.to && q.to < q.from) throw new AppException('INVALID_INTERVAL', 'to must not be before from', { fieldErrors: [{ path: 'to', message: 'before from' }] });
    const rows = await this.db.select().from(invoices).where(and(
      eq(invoices.venueId, venue.id),
      q.kind ? eq(invoices.kind, q.kind) : undefined,
      q.customerId ? eq(invoices.customerId, q.customerId) : undefined,
      q.bookingId ? eq(invoices.bookingId, q.bookingId) : undefined,
      q.number ? eq(invoices.number, q.number) : undefined,
      q.from ? gte(invoices.issuedAt, zonedToUtc(q.from, 0, venue.timezone)) : undefined,
      q.to ? lt(invoices.issuedAt, zonedToUtc(addDays(q.to, 1), 0, venue.timezone)) : undefined,
      cursor ? or(lt(invoices.issuedAt, new Date(cursor.t)), and(eq(invoices.issuedAt, new Date(cursor.t)), lt(invoices.id, cursor.id))) : undefined,
    )).orderBy(desc(invoices.issuedAt), desc(invoices.id)).limit(limit + 1);
    const items = rows.slice(0, limit);
    const last = items[items.length - 1];
    return { items: items.map((r) => this.summary(r)), nextCursor: rows.length > limit && last ? encodeCursor({ t: last.issuedAt.toISOString(), id: last.id }) : null };
  }

  async customerDues(venue: VenueScope, customerId: string, q: { cursor?: string; limit?: unknown }) {
    const [c] = await this.db.select({ id: customers.id }).from(customers).where(and(eq(customers.venueId, venue.id), eq(customers.id, customerId))).limit(1);
    if (!c) throw new AppException('NOT_FOUND', 'Customer not found');
    return { customerId, ...(await this.dues.list(venue, { customerId, cursor: q.cursor, limit: q.limit })) };
  }

  // ------------------------------------------------------------ settings (U-8)

  private settingsOut(v: { taxRateBps: number | null; taxRegistrationNumber: string | null; taxInclusive: boolean; taxPlaceOfSupply: string | null; taxHsnSac: string | null; taxHsnSacMembership: string | null; invoiceYearStartMonth: number; version: number | string | bigint }) {
    return {
      taxRateBps: v.taxRateBps, taxRegistrationNumber: v.taxRegistrationNumber, taxInclusive: v.taxInclusive, taxPlaceOfSupply: v.taxPlaceOfSupply, taxHsnSac: v.taxHsnSac, taxHsnSacMembership: v.taxHsnSacMembership,
      yearStartMonth: v.invoiceYearStartMonth, version: Number(v.version),
      taxWarnings: v.taxRateBps === null ? [] : ([['taxRegistrationNumber', v.taxRegistrationNumber], ['taxPlaceOfSupply', v.taxPlaceOfSupply], ['taxHsnSac', v.taxHsnSac]] as const).filter(([, x]) => !x).map(([k]) => `${k} is not set; tax invoices are issued without it`),
    };
  }

  async getSettings(venue: VenueScope) {
    const [v] = await this.db.select().from(venues).where(eq(venues.id, venue.id)).limit(1);
    return this.settingsOut(v!);
  }

  async updateSettings(tx: Tx, venue: VenueScope, actor: string, raw: unknown) {
    const b = parseInput(settingsBody, raw);
    const [v] = await tx.select().from(venues).where(eq(venues.id, venue.id)).limit(1).for('update');
    assertVersion(Number(v!.version), b.expectedVersion, 'venue');
    if (b.yearStartMonth !== undefined && b.yearStartMonth !== v!.invoiceYearStartMonth) {
      // A change would start a second number series at 1 inside the same tax year, so it is only allowed before the first document.
      const [any] = await tx.select({ id: invoices.id }).from(invoices).where(eq(invoices.venueId, venue.id)).limit(1);
      if (any) throw new AppException('INVALID_INPUT', 'The business year start cannot change after documents were issued', { fieldErrors: [{ path: 'yearStartMonth', message: 'documents already exist for this venue', code: 'documents_issued' }] });
    }
    const taxRateBps = b.taxRateBps === undefined ? v!.taxRateBps : b.taxRateBps;
    const reg = b.taxRegistrationNumber === undefined ? v!.taxRegistrationNumber : b.taxRegistrationNumber;
    if (b.taxInclusive === false) {
      throw new AppException('INVALID_INPUT', 'Tax-exclusive pricing is not supported yet: quotes and payments carry the tax-inclusive total only', { fieldErrors: [{ path: 'taxInclusive', message: 'only tax-inclusive pricing is supported', code: 'exclusive_unsupported' }] });
    }
    const place = b.taxPlaceOfSupply === undefined ? v!.taxPlaceOfSupply : b.taxPlaceOfSupply;
    const hsn = b.taxHsnSac === undefined ? v!.taxHsnSac : b.taxHsnSac;
    const hsnMembership = b.taxHsnSacMembership === undefined ? v!.taxHsnSacMembership : b.taxHsnSacMembership;
    for (const path of ['taxRegistrationNumber', 'taxPlaceOfSupply', 'taxHsnSac', 'taxHsnSacMembership'] as const) {
      if (taxRateBps === null && b[path]) throw new AppException('INVALID_INPUT', `${path} needs a tax rate`, { fieldErrors: [{ path, message: 'set taxRateBps first', code: 'requires_tax_rate' }] });
    }
    const [u] = await tx.update(venues).set({
      taxRateBps, taxRegistrationNumber: taxRateBps === null ? null : reg, taxPlaceOfSupply: taxRateBps === null ? null : place, taxHsnSac: taxRateBps === null ? null : hsn,
      taxHsnSacMembership: taxRateBps === null ? null : hsnMembership, invoiceYearStartMonth: b.yearStartMonth ?? v!.invoiceYearStartMonth,
      version: sql`${venues.version} + 1`, updatedAt: this.clock.now(),
    }).where(eq(venues.id, venue.id)).returning();
    await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, action: 'venue.invoice_settings_updated', entityType: 'venue', entityId: venue.id, before: this.settingsOut(v!), after: this.settingsOut(u!) }, tx);
    return this.settingsOut(u!);
  }
}
