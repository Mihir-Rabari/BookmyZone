import PDFDocument from 'pdfkit';

type Money = { amountMinor?: string; currency?: string } | undefined;
type Content = {
  businessDate: string; timezone: string; currency: string;
  sections: Record<string, unknown>;
};

// The built-in PDF fonts have no rupee glyph, so amounts are written as "INR 1,234.50".
const fmt = (minor: unknown, currency: string): string => {
  const n = Number(minor ?? 0);
  const sign = n < 0 ? '-' : '';
  const abs = Math.abs(n);
  const whole = Math.floor(abs / 100).toLocaleString('en-IN');
  return `${sign}${currency} ${whole}.${String(abs % 100).padStart(2, '0')}`;
};
const money = (m: Money, currency: string) => fmt(m?.amountMinor ?? 0, m?.currency?.trim() || currency);
const label = (s: string) => s.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

/** Renders one daily-summary revision as a printable A4 PDF. Pure function of the stored content, so a revision always renders the same. */
export function renderDailyReportPdf(content: Content, meta: { venueName?: string; revision: number }): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 44, info: { Title: `Daily report ${content.businessDate}`, Producer: 'BookMyZone' } });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const cur = content.currency.trim();
    const left = doc.page.margins.left;
    const width = doc.page.width - left - doc.page.margins.right;

    const heading = (text: string) => {
      if (doc.y > doc.page.height - 140) doc.addPage();
      doc.moveDown(0.9).font('Helvetica-Bold').fontSize(12).fillColor('#111827').text(text, left);
      doc.moveTo(left, doc.y + 2).lineTo(left + width, doc.y + 2).strokeColor('#d1d5db').lineWidth(0.7).stroke();
      doc.moveDown(0.5);
    };
    // Simple table: first column left-aligned, the rest right-aligned.
    const table = (head: string[], rows: string[][], bold?: string[]) => {
      const colW = [width * 0.28, ...head.slice(1).map(() => (width * 0.72) / (head.length - 1))];
      const line = (cells: string[], font: string, color = '#111827') => {
        if (doc.y > doc.page.height - 80) doc.addPage();
        const y = doc.y;
        let x = left;
        doc.font(font).fontSize(9).fillColor(color);
        cells.forEach((c, i) => { doc.text(c, x, y, { width: colW[i]! - 6, align: i === 0 ? 'left' : 'right', lineBreak: false }); x += colW[i]!; });
        doc.y = y + 15;
        doc.x = left;
      };
      line(head, 'Helvetica-Bold', '#4b5563');
      rows.forEach((r) => line(r, 'Helvetica'));
      if (bold) line(bold, 'Helvetica-Bold');
    };
    const note = (text: string) => doc.font('Helvetica-Oblique').fontSize(8.5).fillColor('#6b7280').text(text, left, doc.y + 2, { width });

    // ---- header
    doc.font('Helvetica-Bold').fontSize(20).fillColor('#111827').text('Daily report', left, 44);
    doc.font('Helvetica').fontSize(11).fillColor('#374151')
      .text(`${meta.venueName ? `${meta.venueName}  -  ` : ''}${content.businessDate}  (${content.timezone})`, left, doc.y + 2);
    doc.fontSize(9).fillColor('#6b7280').text(`Revision ${meta.revision}  -  amounts in ${cur}`, left, doc.y + 2);

    // ---- sales
    const sales = content.sections['sales'] as { items?: { cash: Money; upi: Money; razorpay: Money; collected: Money; refunds: Money; expenses: Money; payments: number; netMinor: string }[]; totals?: { collected: Money; bar?: Money; refunds: Money; expenses: Money; netMinor: string } } | undefined;
    heading('Sales');
    const st = sales?.totals;
    table(['', 'Amount'], [
      ['Collected', money(st?.collected, cur)], ['  of which bar tab', money(st?.bar, cur)], ['Refunds', money(st?.refunds, cur)], ['Expenses', money(st?.expenses, cur)],
    ], ['Net', fmt(st?.netMinor, cur)]);
    const day = sales?.items?.[0];
    if (day) {
      doc.moveDown(0.6);
      table(['Collected by method', 'Amount'], [['Cash', money(day.cash, cur)], ['UPI', money(day.upi, cur)], ['Online (Razorpay)', money(day.razorpay, cur)]]);
      note(`${day.payments} payment${day.payments === 1 ? '' : 's'} captured.`);
    } else note('No payments were captured on this day.');

    // ---- bookings
    const bookings = content.sections['bookings'] as { totals?: { total?: number; states?: Record<string, number> } } | undefined;
    heading('Bookings');
    const states = Object.entries(bookings?.totals?.states ?? {});
    if (states.length) table(['Status', 'Bookings'], states.map(([k, v]) => [label(k), String(v)]), ['Total', String(bookings?.totals?.total ?? 0)]);
    else note('No bookings started on this day.');

    // ---- occupancy
    const occ = content.sections['occupancy'] as { items?: { station: string; bookings: number; bookedMinutes: number }[]; totals?: { bookings: number; bookedMinutes: number }; note?: string } | undefined;
    heading('Station occupancy');
    if (occ?.items?.length) {
      table(['Station', 'Bookings', 'Booked time'], occ.items.map((i) => [i.station, String(i.bookings), `${Math.floor(i.bookedMinutes / 60)}h ${i.bookedMinutes % 60}m`]),
        ['Total', String(occ.totals?.bookings ?? 0), `${Math.floor((occ.totals?.bookedMinutes ?? 0) / 60)}h ${(occ.totals?.bookedMinutes ?? 0) % 60}m`]);
      if (occ.note) note(occ.note);
    } else note('No station bookings on this day.');

    // ---- cash
    const cash = content.sections['cash'] as { items?: { cashCaptured: Money; cashRefunded: Money; cashExpenses: Money; onlineCaptured: Money; expectedCashSignedMinor: string; latestClosingRevision?: number | null }[] } | undefined;
    heading('Cash drawer');
    const c = cash?.items?.[0];
    if (c) {
      table(['', 'Amount'], [
        ['Cash collected', money(c.cashCaptured, cur)], ['Cash refunded', money(c.cashRefunded, cur)], ['Cash expenses', money(c.cashExpenses, cur)], ['Online (not in drawer)', money(c.onlineCaptured, cur)],
      ], ['Expected cash', fmt(c.expectedCashSignedMinor, cur)]);
      note(c.latestClosingRevision ? `Day closed (closing revision ${c.latestClosingRevision}).` : 'The day has not been closed yet.');
    } else note('No cash figures for this day.');

    // ---- loyalty
    const loy = content.sections['loyalty'] as { totals?: { minutesByKind?: Record<string, number> } } | undefined;
    const kinds = Object.entries(loy?.totals?.minutesByKind ?? {});
    heading('Loyalty and benefits');
    if (kinds.length) table(['Movement', 'Minutes'], kinds.map(([k, v]) => [label(k), String(v)]));
    else note('No benefit minutes moved on this day.');

    doc.end();
  });
}
