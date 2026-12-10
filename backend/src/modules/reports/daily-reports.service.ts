import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { and, desc, eq, gte, inArray, isNull, lt, lte, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { VenueScope } from '../../common/auth/principal';
import { ClockService } from '../../common/clock';
import { canonicalJson } from '../../common/db/idempotency.service';
import { TxService } from '../../common/db/tx';
import { AppException } from '../../common/errors/app-exception';
import { decodeCursor, encodeCursor, parseLimit } from '../../common/pagination';
import { addDays, localParts } from '../../common/time';
import { parseInput } from '../../common/zod-body';
import { APP_CONFIG, type AppConfig } from '../../config/configuration';
import { DB, type Database } from '../../db/db.module';
import { adminAccess, authUser, organizations, reportRuns, venues } from '../../db/schema';
import { MAIL_SENDER, type MailSender } from '../../integrations/mail/mail-sender';
import { EXPORT_STORAGE, StorageError, type ObjectStorage } from '../../integrations/storage/object-storage';
import { renderDailyReportPdf } from './daily-report-pdf';
import { JOB_KINDS } from '../jobs/job-handlers.service';
import { JobsService } from '../jobs/jobs.service';
import { localDate, ReportsService } from './reports.service';

export const DAILY_REPORT_TYPE = 'daily_summary';
/** Closed business days are re-checked this many days back; a changed day gets a new revision (late payments, corrections, closings). */
export const REVISION_LOOKBACK_DAYS = 7;
/** The PDF of a revision sits next to its JSON under the same key stem. */
export const pdfKeyFor = (jsonKey: string): string => jsonKey.replace(/\.json$/, '.pdf');
const SECTIONS = ['sales', 'bookings', 'occupancy', 'loyalty', 'cash'] as const;

type Run = typeof reportRuns.$inferSelect;

const listQuery = z.object({ from: localDate.optional(), to: localDate.optional(), reportType: z.enum([DAILY_REPORT_TYPE]).optional() });

export const runOut = (r: Run) => ({
  id: r.id, venueId: r.venueId, reportType: r.reportType, businessDate: r.businessDate, revision: r.revision, status: r.status,
  checksum: r.checksum, rowCount: r.rowCount, createdAt: r.createdAt.toISOString(),
});

/**
 * Scheduled daily reports (AMD "Operations": idempotent per business day, retryable, restart-safe). One `report_runs` row per
 * (venue, report type, venue-local business date, revision); the content is stored as one immutable private object per revision.
 * The job generates the report for the previous local day and re-checks recent days: unchanged content is a no-op (idempotent),
 * changed content after the day closed becomes the next revision. Delivery is in-app by default (U-10 recommendation); email is
 * optional and sent only when DAILY_REPORT_EMAIL_ENABLED and SMTP are configured.
 */
@Injectable()
export class DailyReportsService implements OnApplicationBootstrap {
  private readonly logger = new Logger('DailyReports');

  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(EXPORT_STORAGE) private readonly storage: ObjectStorage,
    @Inject(MAIL_SENDER) private readonly mail: MailSender,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly reports: ReportsService,
    private readonly jobs: JobsService,
    private readonly txs: TxService,
    private readonly clock: ClockService,
  ) {}

  onApplicationBootstrap(): void {
    this.jobs.register(JOB_KINDS.reportDaily, async () => ({ ...(await this.runAll()) }));
  }

  /** Job entry point: every active venue. A failing venue is logged and counted, the others still run; the job fails (and retries) if any failed. */
  async runAll(): Promise<{ venues: number; created: number; revised: number; unchanged: number; failed: number }> {
    const rows = await this.db.select({ id: venues.id, orgId: venues.orgId, timezone: venues.timezone, currency: venues.currency }).from(venues)
      .innerJoin(organizations, eq(organizations.id, venues.orgId)).where(and(eq(venues.active, true), isNull(venues.deletedAt), eq(organizations.active, true)));
    const tally = { venues: rows.length, created: 0, revised: 0, unchanged: 0, failed: 0 };
    for (const v of rows) {
      try {
        const r = await this.runVenue({ id: v.id, orgId: v.orgId, timezone: v.timezone, currency: v.currency.trim() });
        tally.created += r.created;
        tally.revised += r.revised;
        tally.unchanged += r.unchanged;
      } catch (err) {
        tally.failed++;
        this.logger.warn(`daily report failed for venue ${v.id}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (tally.failed > 0) throw new Error(`daily reports failed for ${tally.failed} venue(s)`);
    return tally;
  }

  /** Previous local day (created when missing) plus recent days that already have a run (revised when the data changed). */
  async runVenue(venue: VenueScope): Promise<{ created: number; revised: number; unchanged: number }> {
    const today = localParts(this.clock.now(), venue.timezone).date;
    const yesterday = addDays(today, -1);
    const existing = await this.db.select({ d: reportRuns.businessDate }).from(reportRuns)
      .where(and(eq(reportRuns.venueId, venue.id), eq(reportRuns.reportType, DAILY_REPORT_TYPE), gte(reportRuns.businessDate, addDays(today, -REVISION_LOOKBACK_DAYS)), lt(reportRuns.businessDate, today)));
    const dates = new Set<string>([yesterday, ...existing.map((e) => e.d)]);
    const tally = { created: 0, revised: 0, unchanged: 0 };
    for (const d of [...dates].sort()) {
      const r = await this.generate(venue, d);
      if (r.outcome === 'created') tally.created++;
      else if (r.outcome === 'revised') tally.revised++;
      else tally.unchanged++;
    }
    return tally;
  }

  private async build(venue: VenueScope, businessDate: string) {
    const sections: Record<string, unknown> = {};
    for (const type of SECTIONS) {
      const full = (await this.reports.report(venue, { from: businessDate, to: businessDate, type })) as Record<string, unknown>;
      const { from: _f, to: _t, generatedFrom: _g, ...rest } = full; // the run itself carries date, timezone and provenance
      sections[type] = rest;
    }
    return { reportType: DAILY_REPORT_TYPE, businessDate, timezone: venue.timezone, currency: venue.currency, sections };
  }

  /** Idempotent per (venue, business date): same content again does nothing, changed content becomes the next revision. */
  async generate(venue: VenueScope, businessDate: string): Promise<{ outcome: 'created' | 'revised' | 'unchanged'; run: Run }> {
    const today = localParts(this.clock.now(), venue.timezone).date;
    if (businessDate >= today) throw new AppException('INVALID_INTERVAL', 'A daily report is only generated for a business day that has ended');
    const content = await this.build(venue, businessDate);
    const body = Buffer.from(JSON.stringify(content), 'utf8');
    const checksum = createHash('sha256').update(canonicalJson(content)).digest('hex');
    const sha256 = createHash('sha256').update(body).digest('hex');
    const rowCount = Number((content.sections['sales'] as { items?: { payments?: number }[] }).items?.reduce((n, i) => n + Number(i.payments ?? 0), 0) ?? 0)
      + Number((content.sections['bookings'] as { totals?: { total?: number } }).totals?.total ?? 0);

    const result = await this.txs.run(async (tx) => {
      // One generator per (venue, date) at a time, so concurrent workers can never produce a duplicate revision.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`report_daily:${venue.id}:${businessDate}`}, 0))`);
      const [latest] = await tx.select().from(reportRuns).where(and(eq(reportRuns.venueId, venue.id), eq(reportRuns.reportType, DAILY_REPORT_TYPE), eq(reportRuns.businessDate, businessDate), eq(reportRuns.status, 'succeeded')))
        .orderBy(desc(reportRuns.revision)).limit(1);
      if (latest && latest.checksum === checksum) return { outcome: 'unchanged' as const, run: latest };
      const revision = (latest?.revision ?? 0) + 1;
      const key = `reports/${venue.id}/${DAILY_REPORT_TYPE}/${businessDate}/r${revision}.json`;
      await this.storage.put(key, { data: body }, { sha256, contentType: 'application/json' });
      const pdf = await renderDailyReportPdf(content, { venueName: await this.venueName(venue.id), revision });
      await this.storage.put(pdfKeyFor(key), { data: pdf }, { sha256: createHash('sha256').update(pdf).digest('hex'), contentType: 'application/pdf' });
      const [run] = await tx.insert(reportRuns).values({ orgId: venue.orgId, venueId: venue.id, reportType: DAILY_REPORT_TYPE, businessDate, revision, status: 'succeeded', objectKey: key, checksum, rowCount }).returning();
      return { outcome: (latest ? 'revised' : 'created') as 'created' | 'revised', run: run! };
    });
    if (result.outcome !== 'unchanged') await this.notify(venue, result.run, content).catch((err) => this.logger.warn(`daily report email failed: ${err instanceof Error ? err.message : String(err)}`));
    return result;
  }

  /** Optional delivery by email to the venue's admins; never part of the stored run, so a mail outage cannot fail or duplicate a report. */
  private async notify(venue: VenueScope, run: Run, content: Awaited<ReturnType<DailyReportsService['build']>>): Promise<void> {
    if (!this.config.mail.dailyReportEmailEnabled || this.mail.kind === 'disabled') return;
    const recipients = await this.db.select({ email: authUser.email }).from(adminAccess).innerJoin(authUser, eq(authUser.id, adminAccess.userId))
      .where(and(eq(adminAccess.orgId, venue.orgId), eq(adminAccess.active, true), inArray(adminAccess.role, ['org_admin', 'venue_admin']), or(isNull(adminAccess.venueId), eq(adminAccess.venueId, venue.id))));
    const to = [...new Set(recipients.map((r) => r.email))];
    if (to.length === 0) return;
    const sales = content.sections['sales'] as { totals?: { collected?: { amountMinor: string }; refunds?: { amountMinor: string }; netMinor?: string } };
    const bookings = content.sections['bookings'] as { totals?: { total?: number } };
    const pdf = await renderDailyReportPdf(content, { venueName: await this.venueName(venue.id), revision: run.revision });
    const text = [
      `Daily report for ${run.businessDate} (${venue.timezone}), revision ${run.revision}`,
      `Collected: ${sales.totals?.collected?.amountMinor ?? '0'} minor units ${venue.currency}`,
      `Refunds: ${sales.totals?.refunds?.amountMinor ?? '0'}`,
      `Net: ${sales.totals?.netMinor ?? '0'}`,
      `Bookings: ${bookings.totals?.total ?? 0}`,
      'The full report is attached as a PDF.',
    ].join('\n');
    // One message per recipient so admins do not see each other's addresses; a failure for one does not stop the rest.
    for (const addr of to) await this.mail.send({ to: addr, subject: `Daily report ${run.businessDate} (revision ${run.revision})`, text, attachments: [{ filename: `daily-report-${run.businessDate}-r${run.revision}.pdf`, content: pdf, contentType: 'application/pdf' }] }).catch((err) => this.logger.warn(`daily report email to a recipient failed: ${err instanceof Error ? err.message : String(err)}`));
  }

  private async venueName(venueId: string): Promise<string | undefined> {
    const [v] = await this.db.select({ name: venues.name }).from(venues).where(eq(venues.id, venueId)).limit(1);
    return v?.name;
  }

  // ---------------------------------------------------------------- read API

  /** The report as a PDF. Revisions stored before PDFs existed are rendered from their stored content on first request and kept. */
  async pdf(venue: VenueScope, id: string): Promise<{ filename: string; data: Buffer }> {
    const [r] = await this.db.select().from(reportRuns).where(and(eq(reportRuns.venueId, venue.id), eq(reportRuns.id, id))).limit(1);
    if (!r || !r.objectKey) throw new AppException('NOT_FOUND', 'Report run not found');
    const key = pdfKeyFor(r.objectKey);
    const filename = `daily-report-${r.businessDate}-r${r.revision}.pdf`;
    try {
      if (await this.storage.head(key)) return { filename, data: await this.storage.getBuffer(key) };
      const content = JSON.parse((await this.storage.getBuffer(r.objectKey)).toString('utf8'));
      const data = await renderDailyReportPdf(content, { venueName: await this.venueName(venue.id), revision: r.revision });
      await this.storage.put(key, { data }, { sha256: createHash('sha256').update(data).digest('hex'), contentType: 'application/pdf' });
      return { filename, data };
    } catch (err) {
      if (err instanceof StorageError) throw new AppException('INTERNAL_ERROR', 'The stored report failed its integrity check');
      throw err;
    }
  }


  async list(venue: VenueScope, q: { from?: unknown; to?: unknown; reportType?: unknown; cursor?: string; limit?: unknown }) {
    const f = parseInput(listQuery, { from: q.from, to: q.to, reportType: q.reportType });
    const limit = parseLimit(q.limit);
    const cursor = decodeCursor(q.cursor);
    const rows = await this.db.select().from(reportRuns).where(and(
      eq(reportRuns.venueId, venue.id), f.reportType ? eq(reportRuns.reportType, f.reportType) : undefined,
      f.from ? gte(reportRuns.businessDate, f.from) : undefined, f.to ? lte(reportRuns.businessDate, f.to) : undefined,
      cursor ? or(lt(reportRuns.createdAt, new Date(cursor.t)), and(eq(reportRuns.createdAt, new Date(cursor.t)), lt(reportRuns.id, cursor.id))) : undefined,
    )).orderBy(desc(reportRuns.createdAt), desc(reportRuns.id)).limit(limit + 1);
    const items = rows.slice(0, limit);
    const last = items[items.length - 1];
    return { items: items.map(runOut), nextCursor: rows.length > limit && last ? encodeCursor({ t: last.createdAt.toISOString(), id: last.id }) : null };
  }

  async get(venue: VenueScope, id: string) {
    const [r] = await this.db.select().from(reportRuns).where(and(eq(reportRuns.venueId, venue.id), eq(reportRuns.id, id))).limit(1);
    if (!r) throw new AppException('NOT_FOUND', 'Report run not found');
    let content: unknown = null;
    if (r.objectKey) {
      try {
        content = JSON.parse((await this.storage.getBuffer(r.objectKey)).toString('utf8'));
      } catch (err) {
        if (err instanceof StorageError) throw new AppException('INTERNAL_ERROR', 'The stored report failed its integrity check');
        throw err;
      }
    }
    const latest = await this.db.select({ n: sql<number>`max(${reportRuns.revision})::int` }).from(reportRuns)
      .where(and(eq(reportRuns.venueId, venue.id), eq(reportRuns.reportType, r.reportType), eq(reportRuns.businessDate, r.businessDate)));
    return { ...runOut(r), latestRevision: latest[0]?.n ?? r.revision, content };
  }
}
