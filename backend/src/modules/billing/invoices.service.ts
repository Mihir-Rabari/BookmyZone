import { Injectable } from '@nestjs/common';
import { and, asc, eq, sql } from 'drizzle-orm';
import type { VenueScope } from '../../common/auth/principal';
import { ClockService } from '../../common/clock';
import type { Tx } from '../../common/db/tx';
import { localParts } from '../../common/time';
import {
  bookings, customerMemberships, customers, invoiceLines, invoices, membershipPlans, membershipVersions, quoteLines, quotes, refunds, venues,
} from '../../db/schema';
import { AuditService } from '../audit/audit.service';
import type { PaymentRow, RefundRow } from '../payments/payments-core.service';
import { businessYear, documentNumber, taxForLines, type DocumentSeries } from './invoice-math';

export type InvoiceRow = typeof invoices.$inferSelect;

interface Target {
  customerId: string;
  bookingId: string | null;
  membershipId: string | null;
  /** Human reference printed on the document (booking reference or plan name). */
  reference: string;
  amountMinor: number;
  /** False while the booking is not confirmed (pending payment, expired, cancelled before payment): no invoice yet. */
  billable: boolean;
  lines: { description: string; amountMinor: number }[];
}

interface VenueDocSettings {
  name: string;
  taxRateBps: number | null;
  taxRegistrationNumber: string | null;
  taxInclusive: boolean;
  placeOfSupply: string | null;
  hsnSac: string | null;
  hsnSacMembership: string | null;
  yearStartMonth: number;
}

/**
 * Issues invoices, receipts and credit notes inside the caller's transaction (U-8, U-9: numbering and tax are pending owner
 * confirmation; the defaults are tax-inclusive prices and per-venue, per-business-year gap-free sequences).
 *
 * Numbers come from `document_sequences`: the counter is advanced and the document inserted in ONE transaction, so a rollback
 * releases the number (no gaps) and the counter row lock serializes concurrent issuers (no duplicates). Issued rows are append-only
 * (database trigger); corrections are credit notes. Callers hold the booking, payment or refund lock that makes each issuance once-only.
 */
@Injectable()
export class InvoicesService {
  constructor(private readonly clock: ClockService, private readonly audit: AuditService) {}

  /**
   * Reads the venue's document settings and keeps the row share-locked until the issuing transaction ends. Settings changes take the
   * row `for update` and then check for issued documents, so a change either waits for this issuance (and is then refused) or commits
   * first (and this issuance reads the new value). Without the lock an issuance could number documents in the old year series while
   * the year start changes underneath it.
   */
  private async settings(tx: Tx, venueId: string): Promise<VenueDocSettings> {
    const [v] = await tx.select({ name: venues.name, taxRateBps: venues.taxRateBps, taxRegistrationNumber: venues.taxRegistrationNumber, taxInclusive: venues.taxInclusive, placeOfSupply: venues.taxPlaceOfSupply, hsnSac: venues.taxHsnSac, hsnSacMembership: venues.taxHsnSacMembership, yearStartMonth: venues.invoiceYearStartMonth }).from(venues).where(eq(venues.id, venueId)).limit(1).for('share');
    return v!;
  }

  /** Next number of a series. Must run in the same transaction as the insert of the document. */
  private async nextNumber(tx: Tx, venue: VenueScope, series: DocumentSeries, issuedAt: Date, startMonth: number) {
    const period = businessYear(localParts(issuedAt, venue.timezone).date, startMonth);
    const r = await tx.execute(sql`insert into document_sequences (venue_id, series, period, last_value) values (${venue.id}, ${series}, ${period}, 1)
      on conflict (venue_id, series, period) do update set last_value = document_sequences.last_value + 1 returning last_value`);
    const seq = Number((r.rows[0] as { last_value: number }).last_value);
    return { period, seq, number: documentNumber(series, period, seq) };
  }

  private taxBlock(s: VenueDocSettings, t: ReturnType<typeof taxForLines>) {
    return s.taxRateBps === null ? null : { rateBps: s.taxRateBps, taxMinor: t.taxMinor, netMinor: t.netMinor, registrationNumber: s.taxRegistrationNumber };
  }

  /** HSN/SAC printed for a document: memberships may carry their own code, everything else uses the venue default. */
  private hsnSacFor(s: VenueDocSettings, membershipId: string | null): string | null {
    return s.taxRateBps === null ? null : ((membershipId ? s.hsnSacMembership : null) ?? s.hsnSac);
  }

  private async customerBlock(tx: Tx, venueId: string, customerId: string) {
    const [c] = await tx.select({ id: customers.id, displayName: customers.displayName }).from(customers).where(and(eq(customers.venueId, venueId), eq(customers.id, customerId))).limit(1);
    return c!;
  }

  private async bookingTarget(tx: Tx, venueId: string, bookingId: string): Promise<Target | null> {
    const [b] = await tx.select().from(bookings).where(and(eq(bookings.venueId, venueId), eq(bookings.id, bookingId))).limit(1);
    if (!b) return null;
    const [q] = await tx.select().from(quotes).where(eq(quotes.id, b.quoteId)).limit(1);
    const ql = await tx.select().from(quoteLines).where(eq(quoteLines.quoteId, b.quoteId)).orderBy(asc(quoteLines.lineNo));
    const snap = (q?.resourceSnapshot ?? {}) as { station?: { label?: string }; game?: { name?: string }; accessory?: { name?: string } };
    const name = (kind: string) => (kind === 'station' || kind === 'station_type' ? `Station ${snap.station?.label ?? ''}`.trim() : kind === 'game' ? `Game ${snap.game?.name ?? ''}`.trim() : kind === 'accessory' ? `Accessory ${snap.accessory?.name ?? ''}`.trim() : kind);
    const lines = ql.map((l) => ({ description: `${name(l.kind)} (${b.reservedMinutes} min)`, amountMinor: Number(l.amountMinor) - Number(l.discountMinor) }));
    const total = Number(q?.totalMinor ?? 0);
    // Quote lines always add up to the quote total; fall back to one line if a legacy quote has none.
    return { customerId: b.customerId, bookingId: b.id, membershipId: null, reference: b.reference, amountMinor: total, billable: !['pending_payment', 'expired', 'cancelled'].includes(b.state), lines: lines.length && lines.reduce((s, l) => s + l.amountMinor, 0) === total ? lines : [{ description: `Booking ${b.reference} (${b.reservedMinutes} min)`, amountMinor: total }] };
  }

  private async membershipTarget(tx: Tx, venueId: string, membershipId: string): Promise<Target | null> {
    const [m] = await tx.select({ customerId: customerMemberships.customerId, price: membershipVersions.priceMinor, plan: membershipPlans.name }).from(customerMemberships)
      .innerJoin(membershipVersions, eq(membershipVersions.id, customerMemberships.versionId))
      .innerJoin(membershipPlans, eq(membershipPlans.id, membershipVersions.planId))
      .where(and(eq(customerMemberships.venueId, venueId), eq(customerMemberships.id, membershipId))).limit(1);
    if (!m) return null;
    const amountMinor = Number(m.price);
    return { customerId: m.customerId, bookingId: null, membershipId, reference: m.plan, amountMinor, billable: true, lines: [{ description: `Membership ${m.plan}`, amountMinor }] };
  }

  private async lockTarget(tx: Tx, venueId: string, t: { bookingId?: string | null; membershipId?: string | null }): Promise<void> {
    if (t.bookingId) await tx.select({ id: bookings.id }).from(bookings).where(and(eq(bookings.venueId, venueId), eq(bookings.id, t.bookingId))).limit(1).for('no key update');
    else if (t.membershipId) await tx.select({ id: customerMemberships.id }).from(customerMemberships).where(and(eq(customerMemberships.venueId, venueId), eq(customerMemberships.id, t.membershipId))).limit(1).for('no key update');
  }

  private async insertDocument(tx: Tx, venue: VenueScope, actor: string | null, d: {
    series: DocumentSeries; kind: 'invoice' | 'supplementary_invoice' | 'receipt' | 'credit_note'; s: VenueDocSettings; customerId: string; bookingId: string | null; membershipId: string | null;
    correctsInvoiceId?: string | null; paymentId?: string | null; refundId?: string | null; chargeId?: string | null; lines: { description: string; amountMinor: number }[]; extra: Record<string, unknown>;
  }): Promise<InvoiceRow> {
    const issuedAt = this.clock.now();
    const n = await this.nextNumber(tx, venue, d.series, issuedAt, d.s.yearStartMonth);
    const t = taxForLines(d.lines.map((l) => l.amountMinor), d.s.taxRateBps);
    const customer = await this.customerBlock(tx, venue.id, d.customerId);
    const taxed = d.s.taxRateBps !== null;
    const hsnSac = this.hsnSacFor(d.s, d.membershipId);
    const snapshot = {
      schemaVersion: 1, number: n.number, kind: d.kind, issuedAt: issuedAt.toISOString(), timezone: venue.timezone, currency: venue.currency, taxInclusive: true,
      venue: { name: d.s.name, taxRegistrationNumber: taxed ? d.s.taxRegistrationNumber : null, placeOfSupply: taxed ? d.s.placeOfSupply : null }, customer,
      lines: d.lines.map((l, i) => ({ lineNo: i + 1, description: l.description, amountMinor: String(l.amountMinor), ...(taxed ? { taxMinor: String(t.lines[i]!.taxMinor), netMinor: String(t.lines[i]!.netMinor), rateBps: d.s.taxRateBps, hsnSac } : {}) })),
      totals: { totalMinor: String(t.totalMinor), tax: this.taxBlock(d.s, t) ? { rateBps: d.s.taxRateBps, taxMinor: String(t.taxMinor), netMinor: String(t.netMinor) } : null },
      ...d.extra,
    };
    const [row] = await tx.insert(invoices).values({
      venueId: venue.id, customerId: d.customerId, bookingId: d.bookingId, membershipId: d.membershipId, number: n.number, series: d.series, period: n.period, seq: n.seq, kind: d.kind,
      correctsInvoiceId: d.correctsInvoiceId ?? null, paymentId: d.paymentId ?? null, refundId: d.refundId ?? null, chargeId: d.chargeId ?? null, amountMinor: t.totalMinor, currency: venue.currency, issuedSnapshot: snapshot, issuedAt,
    }).returning();
    await tx.insert(invoiceLines).values(d.lines.map((l, i) => ({ venueId: venue.id, invoiceId: row!.id, lineNo: i + 1, description: l.description, amountMinor: l.amountMinor })));
    await this.audit.record({ orgId: venue.orgId, venueId: venue.id, actorUserId: actor, actorLabel: actor ? null : 'system:billing', action: `${d.kind}.issued`, entityType: 'invoice', entityId: row!.id, after: { number: n.number, amountMinor: t.totalMinor, bookingId: d.bookingId, membershipId: d.membershipId, paymentId: d.paymentId ?? null, refundId: d.refundId ?? null } }, tx);
    return row!;
  }

  private async existing(tx: Tx, venueId: string, t: { bookingId?: string | null; membershipId?: string | null }): Promise<InvoiceRow | null> {
    const key = t.bookingId ? eq(invoices.bookingId, t.bookingId) : eq(invoices.membershipId, t.membershipId!);
    const [i] = await tx.select().from(invoices).where(and(eq(invoices.venueId, venueId), eq(invoices.kind, 'invoice'), key)).limit(1);
    return i ?? null;
  }

  /** The invoice of a booking or membership sale; issued once, on first need. Returns null when nothing is billable (zero amount). */
  async ensureInvoice(tx: Tx, venue: VenueScope, actor: string | null, t: { bookingId?: string | null; membershipId?: string | null }): Promise<InvoiceRow | null> {
    await this.lockTarget(tx, venue.id, t);
    const found = await this.existing(tx, venue.id, t);
    if (found) return found;
    const target = t.bookingId ? await this.bookingTarget(tx, venue.id, t.bookingId) : t.membershipId ? await this.membershipTarget(tx, venue.id, t.membershipId) : null;
    if (!target || !target.billable || target.amountMinor <= 0) return null;
    const s = await this.settings(tx, venue.id);
    return this.insertDocument(tx, venue, actor, {
      series: 'INV', kind: 'invoice', s, customerId: target.customerId, bookingId: target.bookingId, membershipId: target.membershipId, lines: target.lines,
      extra: { reference: target.reference },
    });
  }

  /** Invoice (first time) plus the receipt of one captured payment. Idempotent per payment. */
  async issueForPayment(tx: Tx, venue: VenueScope, actor: string | null, p: PaymentRow): Promise<{ invoice: InvoiceRow | null; receipt: InvoiceRow | null }> {
    if (p.state !== 'captured') return { invoice: null, receipt: null };
    const target = { bookingId: p.bookingId, membershipId: p.membershipId };
    const [done] = await tx.select().from(invoices).where(and(eq(invoices.venueId, venue.id), eq(invoices.paymentId, p.id))).limit(1);
    if (done) return { invoice: await this.existing(tx, venue.id, target), receipt: done };
    const invoice = await this.ensureInvoice(tx, venue, actor, target);
    const customerId = invoice?.customerId ?? (await this.customerOf(tx, venue.id, target));
    if (!customerId) return { invoice, receipt: null };
    const s = await this.settings(tx, venue.id);
    const reference = (invoice?.issuedSnapshot as { reference?: string } | undefined)?.reference ?? (await this.referenceOf(tx, venue.id, target));
    const amountMinor = Number(p.amountMinor);
    const receipt = await this.insertDocument(tx, venue, actor, {
      series: 'RCP', kind: 'receipt', s, customerId, bookingId: p.bookingId, membershipId: p.membershipId, paymentId: p.id,
      lines: [{ description: `Payment received by ${p.method}${reference ? ` for ${reference}` : ''}`, amountMinor }],
      extra: { reference, invoiceNumber: invoice?.number ?? null, payment: { id: p.id, method: p.method, providerPaymentId: p.providerPaymentId, capturedAt: p.capturedAt?.toISOString() ?? null } },
    });
    return { invoice, receipt };
  }

  /** Credit note for a processed refund (the only way to correct an issued invoice). Idempotent per refund. */
  async issueCreditNoteForRefund(tx: Tx, venue: VenueScope, actor: string | null, refund: Pick<RefundRow, 'id' | 'paymentId' | 'amountMinor' | 'reason' | 'state'>, p: PaymentRow): Promise<InvoiceRow | null> {
    if (refund.state !== 'processed') return null;
    const [done] = await tx.select().from(invoices).where(and(eq(invoices.venueId, venue.id), eq(invoices.refundId, refund.id))).limit(1);
    if (done) return done;
    // The money handed back for an early end is documented by the credit note of the credit itself (see issueChargeDocument), not a second one.
    const [rf] = await tx.select({ fee: refunds.feeSnapshot }).from(refunds).where(eq(refunds.id, refund.id)).limit(1);
    if ((rf?.fee as { source?: string } | null)?.source === 'early_end') return null;
    const target = { bookingId: p.bookingId, membershipId: p.membershipId };
    const invoice = await this.existing(tx, venue.id, target);
    const customerId = invoice?.customerId ?? (await this.customerOf(tx, venue.id, target));
    if (!customerId) return null;
    const s = await this.settings(tx, venue.id);
    const reference = (invoice?.issuedSnapshot as { reference?: string } | undefined)?.reference ?? (await this.referenceOf(tx, venue.id, target));
    return this.insertDocument(tx, venue, actor, {
      series: 'CN', kind: 'credit_note', s, customerId, bookingId: p.bookingId, membershipId: p.membershipId, refundId: refund.id, correctsInvoiceId: invoice?.id ?? null,
      lines: [{ description: `Refund${reference ? ` for ${reference}` : ''}`, amountMinor: Number(refund.amountMinor) }],
      extra: { reference, invoiceNumber: invoice?.number ?? null, reason: refund.reason, refund: { id: refund.id, paymentId: refund.paymentId } },
    });
  }

  /**
   * The document of a booking charge, issued in the transaction that wrote the charge (idempotent per charge): a positive charge gets a
   * supplementary invoice (it continues the INV series and names the booking invoice it adds to), a negative one a credit note. GST is extracted
   * from the tax-inclusive amount exactly as for every other document (taxForLines, half-up). Zero amounts issue nothing.
   */
  async issueChargeDocument(tx: Tx, venue: VenueScope, actor: string | null, charge: { id: string; bookingId: string; kind: string; minutes: number; amountMinor: number | string; reason: string | null }): Promise<InvoiceRow | null> {
    const amount = Number(charge.amountMinor);
    if (amount === 0) return null;
    const [done] = await tx.select().from(invoices).where(and(eq(invoices.venueId, venue.id), eq(invoices.chargeId, charge.id))).limit(1);
    if (done) return done;
    const target = { bookingId: charge.bookingId, membershipId: null };
    await this.lockTarget(tx, venue.id, target);
    const invoice = await this.ensureInvoice(tx, venue, actor, target);
    const customerId = invoice?.customerId ?? (await this.customerOf(tx, venue.id, target));
    if (!customerId) return null;
    const s = await this.settings(tx, venue.id);
    const reference = (invoice?.issuedSnapshot as { reference?: string } | undefined)?.reference ?? (await this.referenceOf(tx, venue.id, target));
    const mins = Math.abs(charge.minutes);
    const extra = { reference, invoiceNumber: invoice?.number ?? null, reason: charge.reason, charge: { id: charge.id, kind: charge.kind, minutes: charge.minutes } };
    if (amount > 0) {
      return this.insertDocument(tx, venue, actor, { series: 'INV', kind: 'supplementary_invoice', s, customerId, bookingId: charge.bookingId, membershipId: null, chargeId: charge.id, correctsInvoiceId: invoice?.id ?? null,
        lines: [{ description: `${charge.kind === 'overtime' ? 'Overtime' : charge.kind === 'game_change' ? 'Game change, rate difference for' : 'Extra time'} ${mins} min${reference ? ` for ${reference}` : ''}`, amountMinor: amount }], extra });
    }
    return this.insertDocument(tx, venue, actor, { series: 'CN', kind: 'credit_note', s, customerId, bookingId: charge.bookingId, membershipId: null, chargeId: charge.id, correctsInvoiceId: invoice?.id ?? null,
      lines: [{ description: `${charge.kind === 'game_change' ? 'Game change, rate difference for' : 'Unused time'} ${mins} min${reference ? ` for ${reference}` : ''}`, amountMinor: -amount }], extra });
  }

  private async customerOf(tx: Tx, venueId: string, t: { bookingId?: string | null; membershipId?: string | null }): Promise<string | null> {
    if (t.bookingId) return (await this.bookingTarget(tx, venueId, t.bookingId))?.customerId ?? null;
    if (t.membershipId) return (await this.membershipTarget(tx, venueId, t.membershipId))?.customerId ?? null;
    return null;
  }

  private async referenceOf(tx: Tx, venueId: string, t: { bookingId?: string | null; membershipId?: string | null }): Promise<string> {
    if (t.bookingId) return (await this.bookingTarget(tx, venueId, t.bookingId))?.reference ?? '';
    if (t.membershipId) return (await this.membershipTarget(tx, venueId, t.membershipId))?.reference ?? '';
    return '';
  }
}
