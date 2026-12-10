import { describe, expect, it } from 'vitest';
import { renderDailyReportPdf } from '../../src/modules/reports/daily-report-pdf';

const m = (n: number) => ({ amountMinor: String(n), currency: 'INR' });

describe('daily report PDF', () => {
  const content = {
    businessDate: '2026-12-09', timezone: 'Asia/Kolkata', currency: 'INR',
    sections: {
      sales: { items: [{ date: '2026-12-09', payments: 3, cash: m(50000), upi: m(120050), razorpay: m(0), collected: m(170050), refunds: m(10000), expenses: m(5000), netMinor: '155050' }], totals: { collected: m(170050), refunds: m(10000), expenses: m(5000), netMinor: '155050' } },
      bookings: { items: [], totals: { total: 4, states: { completed: 3, no_show: 1 } } },
      occupancy: { items: [{ stationId: 's', station: 'PS5-1', bookings: 2, bookedMinutes: 150 }], totals: { bookings: 2, bookedMinutes: 150 }, note: 'Booked minutes only.' },
      loyalty: { items: [], totals: { minutesByKind: { earn: 30 } } },
      cash: { items: [{ date: '2026-12-09', cashCaptured: m(50000), cashRefunded: m(0), cashExpenses: m(5000), onlineCaptured: m(120050), expectedCashSignedMinor: '45000', latestClosingRevision: null }], totals: {} },
    },
  };

  it('renders a real PDF for a full day and for an empty day', async () => {
    const full = await renderDailyReportPdf(content, { venueName: 'Virtual Playstation', revision: 2 });
    expect(full.subarray(0, 5).toString()).toBe('%PDF-');
    expect(full.length).toBeGreaterThan(1500);
    const empty = await renderDailyReportPdf({ ...content, sections: {} }, { revision: 1 });
    expect(empty.subarray(0, 5).toString()).toBe('%PDF-');
  });
});
